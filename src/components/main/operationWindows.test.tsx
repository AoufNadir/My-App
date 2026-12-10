import { FIXED_NOW } from '../../testing/fixedClock';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageProvider, useLanguage } from '../../contexts/LanguageContext';
import type { ClientDzd, ClientTransactionDzd, TreasuryTx, Tx } from '../../types';
import { distinctScreenNumbers, screenText, showSpaces } from '../../testing/screenNumbers';
import { computePamLedger } from '../../utils/pamLedger';
import { buildPricingContext } from '../../services/smartPricingEngine';
import { computeDigitalServicePreview, computeProjectExpensePreview, type DigitalServiceSaleWallet, type FinancialWallet } from '../../utils/digitalServiceAccounting';
import { clientTxEditAmountInput, normalizeClientTxType, paymentStatusForExistingClientTx } from '../../utils/clientTxEdit';
import { selectableClients } from '../../utils/clientRegistry';
import { parseAndEvaluate } from '../../utils';
import { MainTransactionDialog } from './MainTransactionDialog';
import { MainClientOperationsDialogs } from './MainClientOperationsDialogs';
import { ClientTransferDialog, WalletTransferDialog } from './MainDialogs';
import { DeliveryExpenseModal } from '../modals/DeliveryExpenseModal';
import { CurrencyVisibilityProvider, withoutHiddenEur } from '../../contexts/CurrencyVisibilityContext';
import { DigitalServiceSaleModal } from '../modals/DigitalServiceSaleModal';
import { PersonalWithdrawalModal } from '../modals/PersonalWithdrawalModal';
import { PersonalAdvanceReconcileModal } from '../modals/PersonalAdvanceReconcileModal';
import { translations } from '../../translations';
import { KNOWN_FORM_MESSAGES, translateFormMessage } from '../../utils/formMessages';

// V2-8 redrew the operation windows: buy and sell, the two transfers, the treasury adjustment,
// the client operation, delivery costs, the digital service sale, the personal withdrawal and
// the advance settlement. Same fake data and inputs, French and Arabic, clock fixed on
// 30/09/2026 15:00: every number the previous windows (V2-7) showed is still shown, written
// the same way. The only new numbers are the totals now kept at the bottom of the window, and
// each one is the amount typed in its field or the preview's own figure.
// (What the windows save is checked against V2-7 by a separate browser run, scenario by scenario.)

const storage = new Map<string, string>();
(globalThis as { window?: unknown }).window = {
    localStorage: {
        getItem: (key: string) => (storage.has(key) ? storage.get(key)! : null),
        setItem: (key: string, value: string) => { storage.set(key, String(value)); },
        removeItem: (key: string) => { storage.delete(key); },
    },
    matchMedia: () => ({ matches: false }),
};
type Lang = 'fr' | 'ar';
type T = (key: string) => string;
function render(node: React.ReactElement, lang: Lang) {
    storage.set('app_lang', lang);
    return renderToStaticMarkup(<LanguageProvider>{node}</LanguageProvider>);
}
/** The windows that take `t` from MainApp get it here, in the reader's language. */
function WithT({ children }: { children: (t: T) => React.ReactElement }) {
    const { t } = useLanguage();
    return children(t as T);
}
const noop = () => undefined;
const fieldBase = 'bg-surface-muted border-border text-neutral-900 focus:ring-primary';
const two = (value: number) => String(value).padStart(2, '0');
const at = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime();
const dayOf = (ts: number) => { const d = new Date(ts); return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}`; };
const timeOf = (ts: number) => { const d = new Date(ts); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

// ---- Stock: USDT and EUR bought and sold this summer ----
const trade = (id: string, type: 'buy' | 'sell', currency: 'USDT' | 'EUR', quantity: number, price: number, ts: number, extra: Partial<Tx> = {}): Tx => ({
    id, type, currency, quantity, ...(type === 'buy' ? { price } : { sell: price }), total: Math.round(quantity * price),
    date: dayOf(ts), time: timeOf(ts), timestamp: ts, ...extra,
} as Tx);
const transactions: Tx[] = [
    trade('b1', 'buy', 'USDT', 6_000, 243.5, at(2026, 8, 20, 10)),
    trade('e1', 'buy', 'EUR', 1_500, 251, at(2026, 8, 22, 11)),
    trade('s1', 'sell', 'USDT', 900, 249, at(2026, 9, 5, 14), { linkedClientId: 'c1', clientPaymentStatus: 'credit' } as Partial<Tx>),
    trade('b2', 'buy', 'USDT', 2_000, 245, at(2026, 9, 18, 9)),
    trade('s2', 'sell', 'USDT', 1_200, 250, at(2026, 9, 25, 16), { linkedClientId: 'c2', clientPaymentStatus: 'cash' } as Partial<Tx>),
    trade('s3', 'sell', 'EUR', 300, 262, at(2026, 9, 26, 12)),
];
const portfolioStats = computePamLedger(transactions, { nowMs: FIXED_NOW }).portfolioStats;
const pam = (value: number) => value.toFixed(2);

// ---- Clients: one owing money, one with an advance, one at zero, a supplier, and a deleted one ----
const clientsDzd: ClientDzd[] = [
    { id: 'c1', fullName: 'Karim Belkacem', phone: '0555 10 20 30', creditLimit: 150_000 },
    { id: 'c2', fullName: 'Nadia Ferhat', phone: '0661 40 50 60' },
    { id: 'c3', fullName: 'Amine Bouzid' },
    { id: 'c4', fullName: 'Salima Hadj', isFournisseur: true },
    { id: 'c5', fullName: 'Rachid Ouali', archived: true, isActive: false },
];
const ctx = (id: string, clientId: string, montant: number, type: ClientTransactionDzd['type'], ts: number, extra: Partial<ClientTransactionDzd> = {}): ClientTransactionDzd => ({
    id, clientId, montant, type, date: dayOf(ts), time: timeOf(ts), timestamp: ts, affectsBalance: true, ...extra,
});
const clientTransactionsDzd: ClientTransactionDzd[] = [
    ctx('k1', 'c1', -224_100, 'Vente USDT', at(2026, 9, 5, 14), { linkedTxId: 's1', linkRole: 'primary', paymentMethod: 'Crédit' }),
    ctx('k2', 'c1', 139_100, 'Règlement Reçu', at(2026, 9, 12, 10), { paymentMethod: 'Espèces' }),
    ctx('k3', 'c2', -300_000, 'Vente USDT', at(2026, 9, 25, 16), { linkedTxId: 's2', linkRole: 'primary', paymentMethod: 'Espèces', affectsBalance: false }),
    ctx('k4', 'c2', 40_000, 'Règlement Reçu', at(2026, 9, 20, 11), { paymentMethod: 'BaridiMob' }),
    ctx('k5', 'c3', 5_000, 'Ajustement Solde', at(2026, 9, 15, 9), { notes: 'Correction' }),
    ctx('k6', 'c4', -12_500, 'Solde Initial', at(2026, 6, 1, 9)),
];
const clientBalances = new Map<string, number>();
clientsDzd.forEach((client) => clientBalances.set(client.id, 0));
clientTransactionsDzd.forEach((tx) => { if (tx.affectsBalance !== false) clientBalances.set(tx.clientId, (clientBalances.get(tx.clientId) || 0) + tx.montant); });
const getClientFullName = (client: ClientDzd) => client.fullName || client.nom || '';
const treasuryStats = { caisse: 1_250_000, baridi: 480_000 };
const treasuryCards = [{ id: 'card-1', name: 'Carte Visa prépayée', value: 375_000 }];

// ---- Smart pricing, as MainApp builds it ----
const plan = { schemaVersion: 1 as const, monthKey: '2026-09', revision: 1, monthlyGoal: 120_000, minimumGoal: 80_000, expectedMonthlyVolume: { USDT: 60_000 } };
const smartPricingByCurrency = {
    USDT: buildPricingContext({ transactions, clients: clientsDzd, clientTransactions: clientTransactionsDzd, currency: 'USDT', pam: portfolioStats.usdt.avgBuy, available: portfolioStats.usdt.available, plan, mtdProfit: 112_000 }),
    EUR: buildPricingContext({ transactions, clients: clientsDzd, clientTransactions: clientTransactionsDzd, currency: 'EUR', pam: portfolioStats.eur.avgBuy, available: portfolioStats.eur.available, plan: { ...plan, monthlyGoal: 0, minimumGoal: 0 }, mtdProfit: 3_300 }),
};
const rates = { usdtPma: Number(portfolioStats.usdt.avgBuy || 0), eurPma: Number(portfolioStats.eur.avgBuy || 0) };

// ---- Buy / sell window: the hook's state for each case, and its save check ----
type Validation = { isValid: boolean; errors: Record<string, string> };
const valid: Validation = { isValid: true, errors: {} };
const invalid = (errors: Record<string, string>): Validation => ({ isValid: false, errors });
function transactionWindow(lang: Lang, state: Record<string, unknown>) {
    return render(<WithT>{(t) => <MainTransactionDialog {...{
        mode: null, editingTx: null, closeForm: noop, openForm: noop, t, fieldBase, buyUsdtMode: null, setBuyUsdtMode: noop, setEurDzdPrice: noop, portfolioStats,
        buyUsdtAmount: '', setBuyUsdtAmount: noop, isTotalManual: false, buyUsdtPrice: '', setBuyUsdtPrice: noop, buyUsdtTotal: '', setBuyUsdtTotal: noop, setIsTotalManual: noop,
        formValidation: valid, linkedClientId: 'none', setLinkedClientId: noop, linkedClientDzdId: 'none', setLinkedClientDzdId: noop, openClientModal: noop, clientsDzd,
        clientPaymentStatus: 'cash', setClientPaymentStatus: noop, creditDueDate: '', setCreditDueDate: noop, pendingCreditRisk: null, confirmCreditRisk: noop, cancelCreditRisk: noop,
        notes: '', setNotes: noop, txTags: [], setTxTags: noop, buyEurForUsdtAmount: '', setBuyEurForUsdtAmount: noop, eurDzdPrice: '', eurUsdtRate: '', setEurUsdtRate: noop,
        sellAmount: '', setSellAmount: noop, sellPrice: '', setSellPrice: noop, sellTotal: '', setSellTotal: noop, sellSettlementCurrency: 'DZD', setSellSettlementCurrency: noop,
        sellEurToDzdRate: '', setSellEurToDzdRate: noop, profitPercent: '', setProfitPercent: noop, buyEurAmount: '', setBuyEurAmount: noop, buyEurPrice: '', setBuyEurPrice: noop,
        buyEurTotal: '', setBuyEurTotal: noop, clientBalances, handleBuy: noop, handleSell: noop, isSaving: false, buyRestriction: 'free', setBuyRestriction: noop,
        realPurchaseTime: '', setRealPurchaseTime: noop, smartPricingByCurrency, smartQuoteRef: { current: null },
        ...state,
    }}/>}</WithT>, lang);
}
const buyWithDzd = { mode: 'buy_usdt', buyUsdtMode: 'with_dzd', buyUsdtAmount: '1000.00', buyUsdtPrice: '246.5', buyUsdtTotal: '246500', linkedClientId: 'c2' };
const buyEur = { mode: 'buy_eur', buyEurAmount: '500', buyEurPrice: '252', buyEurTotal: '126000', linkedClientId: 'c1' };
const eurSale: Tx = { ...trade('s4', 'sell', 'USDT', 800, 0, at(2026, 9, 27, 11)), settlementCurrency: 'EUR', sellPriceEur: 1.15, saleValueEur: 920, eurToDzdRateAtSale: 251, total: 0, sell: 0 } as Tx;

// ---- Client operation and treasury adjustment, wired like MainAppDialogs ----
function clientOperations(lang: Lang, state: Record<string, unknown>) {
    return render(<WithT>{(t) => <MainClientOperationsDialogs {...{
        isClientTxModalOpen: false, setIsClientTxModalOpen: noop, editingClientTx: null, t, clientTxType: 'Règlement Reçu', setClientTxType: noop, fieldBase,
        clientTxUsdtAmount: '', setClientTxUsdtAmount: noop, clientTxSellPrice: '', setClientTxSellPrice: noop, clientTxEurAmount: '', setClientTxEurAmount: noop,
        clientTxEurPrice: '', setClientTxEurPrice: noop, clientTxAmount: '', setClientTxAmount: noop, clientTxNotes: '', setClientTxNotes: noop,
        clientTxPaymentStatus: 'cash', setClientTxPaymentStatus: noop, clientTxLinkedClientId: 'none', clientTxReceiverClientId: 'none', setClientTxReceiverClientId: noop,
        handleSaveClientTx: noop, selectedClientId: 'c1', isAdjustmentModalOpen: false, setIsAdjustmentModalOpen: noop, editingTreasuryTx: null,
        adjustmentTab: 'add', setAdjustmentTab: noop, adjustmentTabChosen: true, adjustmentAssetChosen: true, adjustmentAsset: 'DZD-Caisse', setAdjustmentAsset: noop, adjustmentAmount: '', setAdjustmentAmount: noop,
        adjustmentClientId: 'none', clientBalances, portfolioStats, treasuryStats, clientsDzd, getClientFullName, setAdjustmentClientId: noop, adjustmentPrice: '',
        setAdjustmentPrice: noop, adjustmentNote: '', setAdjustmentNote: noop, treasuryCards, handleGlobalAdjustment: noop, isSaving: false,
        ...state,
    }}/>}</WithT>, lang);
}
const editedBalanceRow = clientTransactionsDzd[4];

// ---- The two transfers, with MainApp's labels ----
function walletTransfer(lang: Lang, state: Record<string, unknown>) {
    return render(<WithT>{(t) => <WalletTransferDialog {...({
        isOpen: true, onClose: noop, amount: '', setAmount: noop, source: 'Caisse', setSource: noop, destination: 'BaridiMob', setDestination: noop,
        notes: '', setNotes: noop, onMax: noop, onSwap: noop, onConfirm: noop, isInvalid: true, isSaving: false,
        caisseBalance: treasuryStats.caisse, baridiBalance: treasuryStats.baridi,
        amountLabel: t('transactions.amount'), fromLabel: t('transactions.from'), toLabel: t('transactions.to'), sourceLabel: t('common.source'),
        destinationLabel: t('common.destination'), notesOptionalLabel: t('common.notesOptional'), processingText: t('common.processing'), confirmText: t('transactions.confirmTransfer'),
        title: t('transactions.internalTransferShort'), subtitle: `${t('transactions.cash')} ↔ ${t('transactions.baridi')}`, sameAccountErrorText: t('formErrors.sameWallet'),
        ...state,
    } as Parameters<typeof WalletTransferDialog>[0])}/>}</WithT>, lang);
}
function clientTransfer(lang: Lang, fromClientId: string, toClientId: string, amount: string, notes = '') {
    return render(<WithT>{(t) => <ClientTransferDialog {...({
        isOpen: true, onClose: noop, fromClientId, setFromClientId: noop, toClientId, setToClientId: noop, amount, setAmount: noop, notes, setNotes: noop,
        onSave: noop, isSaving: false, clients: selectableClients(clientsDzd, [fromClientId, toClientId]).map((client) => ({ id: client.id, label: getClientFullName(client) })),
        fromBalance: clientBalances.get(fromClientId) || 0, toBalance: clientBalances.get(toClientId) || 0, onMaxFrom: noop, maxDisabled: false,
        date: '2026-09-30', setDate: noop, time: '15:00', setTime: noop, dateLabel: t('common.date'), timeLabel: t('common.time'),
        title: t('transactions.clientTransfer'), infoText: t('transactions.transferDebtCredit'), fromLabel: t('transactions.from'), toLabel: t('transactions.to'),
        amountLabel: t('transactions.amount'), notesLabel: t('common.notesOptional'), filterClientsLabel: t('transactions.filterClients'), balanceLabel: t('common.balance'),
        dinarLabel: t('common.dinar'), confirmLabel: t('transactions.confirmTransfer'),
    } as Parameters<typeof ClientTransferDialog>[0])}/>}</WithT>, lang);
}

// ---- Delivery cost, digital service sale, personal withdrawal and advance settlement ----
function expensePreview(wallet: FinancialWallet, amount: string) {
    const value = parseAndEvaluate(amount);
    return Number.isFinite(value) ? computeProjectExpensePreview({ wallet, amount: value, rates }) : null;
}
function delivery(lang: Lang, method: FinancialWallet, amount: string, note: string) {
    return render(<DeliveryExpenseModal isOpen onClose={noop} isSaving={false} amount={amount} setAmount={noop} method={method} setMethod={noop} date="2026-09-30" setDate={noop} note={note} setNote={noop} treasuryStats={treasuryStats} portfolioStats={portfolioStats} preview={expensePreview(method, amount)} onSave={noop}/>, lang);
}
function service(lang: Lang, fields: { clientId: string; name: string; purchaseWallet: FinancialWallet; purchaseAmount: string; saleWallet: DigitalServiceSaleWallet; saleAmount: string; note: string }) {
    const purchase = parseAndEvaluate(fields.purchaseAmount);
    const sale = parseAndEvaluate(fields.saleAmount);
    const preview = Number.isFinite(purchase) && Number.isFinite(sale)
        ? computeDigitalServicePreview({ purchaseWallet: fields.purchaseWallet, purchaseAmount: purchase, saleWallet: fields.saleWallet, saleAmount: sale, rates })
        : null;
    return render(<DigitalServiceSaleModal isOpen onClose={noop} isSaving={false} clientId={fields.clientId} setClientId={noop} serviceName={fields.name} setServiceName={noop} purchaseWallet={fields.purchaseWallet} setPurchaseWallet={noop} purchaseAmount={fields.purchaseAmount} setPurchaseAmount={noop} saleWallet={fields.saleWallet} setSaleWallet={noop} saleAmount={fields.saleAmount} setSaleAmount={noop} date="2026-09-30" setDate={noop} note={fields.note} setNote={noop} clientsDzd={clientsDzd} treasuryStats={treasuryStats} portfolioStats={portfolioStats} preview={preview} onOpenClientModal={noop} onSave={noop}/>, lang);
}
function withdrawal(lang: Lang, mode: 'expense' | 'advance', method: FinancialWallet, amount: string, note: string) {
    return render(<PersonalWithdrawalModal isOpen onClose={noop} isSaving={false} amount={amount} setAmount={noop} method={method} setMethod={noop} date="" setDate={noop} note={note} setNote={noop} mode={mode} setMode={noop} treasuryStats={treasuryStats} portfolioStats={portfolioStats} preview={expensePreview(method, amount)} managerAvailableProfit={122_420} managerCapitalInvested={1_200_000} managerExists onSave={noop}/>, lang);
}
const pendingAdvance: TreasuryTx = {
    id: 'p1', type: 'Retrait', source: 'Caisse', amount: 10_000, notes: 'Avance voyage Oran', origin: 'personal_expense', advanceState: 'pending',
    date: dayOf(at(2026, 9, 29, 9)), time: '09:00', timestamp: at(2026, 9, 29, 9),
} as TreasuryTx;
function reconcile(lang: Lang, actualAmount: string) {
    return render(<PersonalAdvanceReconcileModal isOpen onClose={noop} isSaving={false} advanceTx={pendingAdvance} actualAmount={actualAmount} setActualAmount={noop} spentDescription="" setSpentDescription={noop} onSave={noop}/>, lang);
}

const SCREENS = {
    buySource: (lang: Lang) => transactionWindow(lang, { mode: 'buy_usdt' }),
    buyDzdEmpty: (lang: Lang) => transactionWindow(lang, { mode: 'buy_usdt', buyUsdtMode: 'with_dzd', formValidation: invalid({ buyUsdtAmount: 'Veuillez entrer la quantité', buyUsdtPrice: 'Veuillez entrer le prix', buyUsdtTotal: 'Montant total invalide', linkedClientId: 'Veuillez sélectionner un client' }) }),
    buyDzd: (lang: Lang) => transactionWindow(lang, buyWithDzd),
    buyDzdLocked: (lang: Lang) => transactionWindow(lang, { ...buyWithDzd, buyRestriction: 'locked_24h', realPurchaseTime: '14:30', notes: 'Achat Binance P2P' }),
    buyWithEur: (lang: Lang) => transactionWindow(lang, { mode: 'buy_usdt', buyUsdtMode: 'with_eur', eurDzdPrice: pam(portfolioStats.eur.avgBuy), buyEurForUsdtAmount: '540', eurUsdtRate: '0.92' }),
    buyEur: (lang: Lang) => transactionWindow(lang, buyEur),
    buyEurCredit: (lang: Lang) => transactionWindow(lang, { ...buyEur, clientPaymentStatus: 'credit', formValidation: invalid({ creditDueDate: "Date d'échéance requise" }) }),
    sellSource: (lang: Lang) => transactionWindow(lang, { mode: 'sell_usdt' }),
    sellEur: (lang: Lang) => transactionWindow(lang, { mode: 'sell_eur', sellAmount: '300', sellPrice: '262', sellTotal: '78600', profitPercent: (262 - portfolioStats.eur.avgBuy).toFixed(2), linkedClientId: 'c3' }),
    sellEurOver: (lang: Lang) => transactionWindow(lang, { mode: 'sell_eur', sellAmount: '1500', sellPrice: '262', sellTotal: '393000', linkedClientId: 'c3', formValidation: invalid({ sellAmount: 'Solde insuffisant' }) }),
    editSell: (lang: Lang) => transactionWindow(lang, { mode: 'sell_usdt', editingTx: transactions[2], sellAmount: '900.00', sellPrice: '249', sellTotal: '224100', profitPercent: (249 - portfolioStats.usdt.avgBuy).toFixed(2), linkedClientId: 'c1', clientPaymentStatus: 'credit' }),
    editSellForEur: (lang: Lang) => transactionWindow(lang, { mode: 'sell_usdt', editingTx: eurSale, sellAmount: '800.00', sellPrice: '1.15', sellTotal: '920', sellSettlementCurrency: 'EUR', sellEurToDzdRate: pam(portfolioStats.eur.avgBuy), linkedClientId: 'c3' }),
    walletTransfer: (lang: Lang) => walletTransfer(lang, { amount: '150000', isInvalid: false }),
    walletTransferOver: (lang: Lang) => walletTransfer(lang, { amount: '600000', source: 'BaridiMob', destination: 'Caisse' }),
    clientTransfer: (lang: Lang) => clientTransfer(lang, 'c1', 'c2', '20000'),
    clientTransferSame: (lang: Lang) => clientTransfer(lang, 'c1', 'c1', '20000'),
    clientPayment: (lang: Lang) => clientOperations(lang, { isClientTxModalOpen: true, clientTxAmount: '25000', clientTxLinkedClientId: 'c1', selectedClientId: 'c1' }),
    clientPayout: (lang: Lang) => clientOperations(lang, { isClientTxModalOpen: true, clientTxType: 'Paiement Effectué', clientTxPaymentStatus: 'baridi', clientTxAmount: '10000', clientTxLinkedClientId: 'c2', selectedClientId: 'c2' }),
    clientEditBalance: (lang: Lang) => clientOperations(lang, {
        isClientTxModalOpen: true, editingClientTx: editedBalanceRow, clientTxType: normalizeClientTxType(editedBalanceRow.type), clientTxAmount: clientTxEditAmountInput(editedBalanceRow),
        clientTxNotes: editedBalanceRow.notes, clientTxPaymentStatus: paymentStatusForExistingClientTx(editedBalanceRow.paymentMethod), selectedClientId: 'c3',
    }),
    adjustDzd: (lang: Lang) => clientOperations(lang, { isAdjustmentModalOpen: true, adjustmentAmount: '30000', adjustmentClientId: 'c4', adjustmentReason: 'client' }),
    adjustUsdt: (lang: Lang) => clientOperations(lang, { isAdjustmentModalOpen: true, adjustmentTab: 'subtract', adjustmentAsset: 'USDT', adjustmentAmount: '120', adjustmentPrice: pam(portfolioStats.usdt.avgBuy), adjustmentReason: 'other', adjustmentNote: 'erreur de saisie' }),
    deliveryDzd: (lang: Lang) => delivery(lang, 'Caisse', '2500', 'Livraison Bab Ezzouar'),
    deliveryUsdt: (lang: Lang) => delivery(lang, 'USDT', '15', 'Frais réseau TRC20'),
    serviceEmpty: (lang: Lang) => service(lang, { clientId: '', name: '', purchaseWallet: 'Caisse', purchaseAmount: '', saleWallet: 'Caisse', saleAmount: '', note: '' }),
    serviceSale: (lang: Lang) => service(lang, { clientId: 'c3', name: 'Abonnement Netflix 12 mois', purchaseWallet: 'USDT', purchaseAmount: '12', saleWallet: 'Caisse', saleAmount: '3900', note: 'Compte famille' }),
    withdrawalExpense: (lang: Lang) => withdrawal(lang, 'expense', 'Caisse', '150000', 'Loyer octobre'),
    withdrawalAdvance: (lang: Lang) => withdrawal(lang, 'advance', 'BaridiMob', '10000', 'Voyage Constantine'),
    withdrawalUsdt: (lang: Lang) => withdrawal(lang, 'expense', 'USDT', '50', ''),
    withdrawalOver: (lang: Lang) => withdrawal(lang, 'expense', 'BaridiMob', '500000', ''),
    reconcileEmpty: (lang: Lang) => reconcile(lang, ''),
    reconcile: (lang: Lang) => reconcile(lang, '3800'),
};

// Recording mode, run on the previous version: prints the numbers of each window.
if (process.env.SCREEN_CAPTURE) {
    const captured: Record<string, string[]> = {};
    for (const [name, renderScreen] of Object.entries(SCREENS))
        for (const lang of ['fr', 'ar'] as const)
            captured[`${name}.${lang}`] = showSpaces(distinctScreenNumbers(renderScreen(lang)));
    console.log(JSON.stringify(captured));
    process.exit(0);
}

const BEFORE: Record<keyof typeof SCREENS, string[]> = {
    buySource: ['243.92', '5⍽900,00'],
    buyDzdEmpty: ['24', '243.92', '5⍽900,00'],
    buyDzd: ['1⍽000', '24', '243.92', '5⍽900,00'],
    buyDzdLocked: ['14:30', '1⍽000', '2', '24', '243.92', '5⍽900,00'],
    buyWithEur: ['1⍽200,00', '24', '242,75', '243.92', '251', '586,96', '5⍽900,00', '6⍽486,96'],
    buyEur: ['1⍽200,00', '251.00'],
    buyEurCredit: ['1⍽200,00', '251.00'],
    sellSource: ['243.92', '5⍽900,00'],
    // V11-8: the corridor (opening, target, floor) shows again as three buttons under the quantity; the expected profit and the coverage stay gone.
    sellEur: ['+11.00', '+3⍽300', '1⍽200,00', '251.00', '253', '253,50', '254'],
    sellEurOver: ['+16⍽500', '1⍽200,00', '251.00', '252,50', '253', '253,50'],
    editSell: ['+4⍽572', '+5.08', '243.92', '5⍽900,00', '900', '248', '249,50', '250'],
    editSellForEur: ['+35⍽784', '243.92', '251.00', '5⍽900,00', '800'],
    walletTransfer: ['1⍽100⍽000,00', '1⍽250⍽000,00', '480⍽000,00', '630⍽000,00'],
    walletTransferOver: ['-120⍽000,00', '1⍽250⍽000,00', '1⍽850⍽000,00', '480⍽000,00'],
    clientTransfer: ['-65⍽000,00', '-85⍽000,00', '20⍽000,00', '40⍽000,00'],
    clientTransferSame: ['-85⍽000,00'],
    clientPayment: ['25⍽000,00'],
    clientPayout: ['10⍽000,00'],
    clientEditBalance: ['5⍽000,00'],
    // V7-2 adds one line under the chosen client: his balance before and after (-12 500 + 30 000 = 17 500).
    adjustDzd: ['12⍽500', '1⍽280⍽000,00', '30⍽000,00', '-12⍽500,00', '17⍽500,00'],
    adjustUsdt: ['120,00', '243,92', '29⍽270,40', '5⍽780,00', '5⍽900'],
    deliveryDzd: ['1⍽250⍽000'],
    deliveryUsdt: ['20', '243.92', '3⍽659', '5⍽900,00'],
    serviceEmpty: ['0', '1⍽250⍽000'],
    serviceSale: ['+973', '2⍽927', '3⍽900', '5⍽900,00'],
    withdrawalExpense: ['122⍽420', '1⍽250⍽000', '27⍽580'],
    withdrawalAdvance: ['480⍽000'],
    withdrawalUsdt: ['122⍽420', '12⍽196', '243.92', '5⍽900,00'],
    withdrawalOver: ['377⍽580', '480⍽000'],
    reconcileEmpty: ['09:00', '10⍽000', '29/09/2026'],
    reconcile: ['+3⍽800', '09:00', '10⍽000', '29/09/2026', '6⍽200'],
};
// The totals now kept at the bottom of the window, the only numbers V2-7 did not show: each one
// is the amount typed in its field (the hint of an empty advance settlement says "0 if all was spent").
const NEW_AT_BOTTOM: Partial<Record<keyof typeof SCREENS, string[]>> = {
    buyDzd: ['246⍽500'], buyDzdLocked: ['246⍽500'], buyEur: ['126⍽000'], buyEurCredit: ['126⍽000'],
    sellEur: ['78⍽600'], sellEurOver: ['393⍽000'], editSell: ['224⍽100'], editSellForEur: ['920,00'],
    walletTransfer: ['150⍽000,00'], walletTransferOver: ['600⍽000,00'], clientTransferSame: ['20⍽000,00'],
    deliveryDzd: ['2⍽500'], deliveryUsdt: ['15,00'],
    withdrawalExpense: ['150⍽000'], withdrawalAdvance: ['10⍽000'], withdrawalUsdt: ['50,00'], withdrawalOver: ['500⍽000'],
    reconcileEmpty: ['0'], reconcile: ['3⍽800'],
};
// The sale's estimated profit was already shown just above the buttons: it stays there, in the bar.
const KEPT_AT_BOTTOM: Partial<Record<keyof typeof SCREENS, string[]>> = {
    sellEur: ['+3⍽300'], sellEurOver: ['+16⍽500'], editSell: ['+4⍽572'], editSellForEur: ['+35⍽784'],
};
/** The window above its bottom bar, and the bar itself (its totals, why Confirm is off, its buttons). */
function splitAtBar(html: string): [string, string] {
    const at = html.indexOf('sticky bottom-0');
    if (at < 0)
        return [html, ''];
    assert.equal(html.indexOf('sticky bottom-0', at + 1), -1, 'one bar at the bottom');
    const tag = html.lastIndexOf('<', at);
    return [html.slice(0, tag), html.slice(tag)];
}
const WALLET_BALANCES = ['1⍽250⍽000', '480⍽000', '5⍽900,00', '1⍽200,00', '0,00'];
const changed: string[] = [];
for (const [name, renderScreen] of Object.entries(SCREENS) as Array<[keyof typeof SCREENS, (lang: Lang) => string]>)
    for (const lang of ['fr', 'ar'] as const) {
        const [fullBody, bar] = splitAtBar(renderScreen(lang));
        // P4: the two price-guide lines (segment, suggested price, gain, share of the goal) are new on purpose;
        // they are checked on their own below and left out of the « same numbers » comparison.
        // V28-8: several warnings fold into one line that counts them (« 4 alertes »): the count is not an amount.
        const body = fullBody.replace(/<div[^>]*data-testid="price-guide"[\s\S]*?<\/div>/, '').replace(/<summary data-testid="price-alerts"[\s\S]*?<\/summary>/, '');
        // V23-1: the readable echo of a typed number (« 246 500 · 246,5 mille ») only repeats the field; it is left aside.
        const bodyWithoutEcho = body.replace(/<span data-readable-amount=""[^>]*>(?:[^<]|<!--[^>]*-->)*<\/span>/g, '');
        const inBody = showSpaces(distinctScreenNumbers(bodyWithoutEcho));
        const inBar = showSpaces(distinctScreenNumbers(bar));
        const newAtBottom = NEW_AT_BOTTOM[name] ?? [];
        const keptAtBottom = KEPT_AT_BOTTOM[name] ?? [];
        // The window itself shows exactly the numbers it showed before; the bar repeats some of
        // them and adds only the typed totals listed above.
        const lost = BEFORE[name].filter((token) => !(keptAtBottom.includes(token) ? inBar : inBody).includes(token));
        // V13-5: the windows with the wallet list show each wallet's balance (cash box, BaridiMob, USDT, EUR, RMB).
        const pickerBalances = /^(delivery|service|withdrawal|adjust)/.test(name) ? WALLET_BALANCES : [];
        const added = [
            ...inBody.filter((token) => !BEFORE[name].includes(token) && !pickerBalances.includes(token)),
            ...inBar.filter((token) => !BEFORE[name].includes(token) && !newAtBottom.includes(token)),
        ];
        const missingTotals = newAtBottom.filter((token) => !inBar.includes(token));
        if (lost.length || added.length || missingTotals.length)
            changed.push(`${name}.${lang}: no longer shown [${lost.join(' ')}], new [${added.join(' ')}], total missing at the bottom [${missingTotals.join(' ')}]`);
    }
assert.deepEqual(changed, [], 'every window shows the same numbers, written the same way');
for (const lang of ['fr', 'ar'] as const) {
    const guide = /data-testid="price-guide"[\s\S]*?<\/div>/.exec(SCREENS.sellEur(lang))?.[0] ?? '';
    assert.ok(guide, `${lang}: P4 the sale window shows the price guide`);
    assert.match(guide, lang === 'ar' ? /السعر المقترح/ : /Prix suggéré/);
    assert.match(guide, /3⍽300|3\u202f300|3 300/, `${lang}: P4 the gain at the typed price, the same as the footer`);
}

// What the bar says, in the reader's language: each total next to its label, then why Confirm is
// off, in red when a typed value is wrong and in grey when a field is still empty.
const lookup = (lang: Lang, key: string): unknown => key.split('.').reduce<any>((node, part) => node?.[part], translations[lang]);
const label = (lang: Lang, key: string) => {
    const text = lookup(lang, key);
    assert.equal(typeof text, 'string', `${lang}: ${key}`);
    return text as string;
};
const textOf = (html: string) => screenText(html).replace(/\s*\|(?:\s*\|)*\s*/g, '|').replace(/^\||\|$/g, '');
const n = (shown: string) => shown.replace(/(\d) (?=\d)/g, '$1 ');
// V5-4: between the totals and the reason, one line says where the money is recorded (ChannelStrip).
type Bar = { stats?: Array<[string, string]>; strip?: [string, string]; reason?: string; tone?: 'fix' | 'missing' };
const stripLine = (key: string, amount: string, client = ''): [string, string] => [key, `${amount} DZD`.concat(client ? `|${client}` : '')];
function assertBar(screen: keyof typeof SCREENS, lang: Lang, { stats = [], strip, reason, tone }: Bar) {
    const [, bar] = splitAtBar(SCREENS[screen](lang));
    assert.ok(bar, `${screen}.${lang}: a bar at the bottom`);
    const beforeButtons = bar.slice(0, bar.indexOf('<button'));
    // The amount and the client's name are isolated (U+2066 … U+2069) so an Arabic sentence keeps them whole.
    const isolated = (text: string) => `\u2066${text}\u2069`;
    const stripText = strip ? [label(lang, 'channelStrip.title'), n(label(lang, strip[0]).replace('{amount}', isolated(strip[1].split('|')[0])).replace('{client}', isolated(strip[1].split('|')[1] ?? '')))] : [];
    const expected = [...stats.flatMap(([key, value]) => [label(lang, key), n(value)]), ...stripText, ...(reason ? [reason] : [])].join('|');
    assert.equal(textOf(beforeButtons), expected, `${screen}.${lang}: the bar at the bottom`);
    if (reason) {
        const reasonClass = beforeButtons.match(/role="status" class="([^"]*)"/)?.[1] ?? '';
        assert.ok(reasonClass.includes(tone === 'fix' ? 'text-financial-loss' : 'text-neutral-600'), `${screen}.${lang}: reason shown as "${tone}"`);
    }
}
const total = (value: string): [string, string] => ['transactions.totalAmount', `${value} DZD`];
const profit = (value: string): [string, string] => ['transactions.estimatedProfit', `${value} DZD`];
for (const lang of ['fr', 'ar'] as const) {
    // Choosing how to buy or sell comes first, without a bar.
    assert.equal(splitAtBar(SCREENS.buySource(lang))[1], '', `buySource.${lang}: no bar`);
    assert.equal(splitAtBar(SCREENS.sellSource(lang))[1], '', `sellSource.${lang}: no bar`);
    // Buy and sell: the Total field, and the sale's estimated profit as in the summary above.
    assertBar('buyDzdEmpty', lang, { reason: label(lang, 'formErrors.quantityMissing'), tone: 'missing' });
    assertBar('buyDzd', lang, { stats: [total('246 500')], strip: stripLine('channelStrip.outCaisse', '246 500') });
    assertBar('buyDzdLocked', lang, { stats: [total('246 500')], strip: stripLine('channelStrip.outCaisse', '246 500') });
    assertBar('buyWithEur', lang, {});
    assertBar('buyEur', lang, { stats: [total('126 000')], strip: stripLine('channelStrip.outCaisse', '126 000') });
    assertBar('buyEurCredit', lang, { stats: [total('126 000')], strip: stripLine('channelStrip.creditBuy', '126 000', 'Karim Belkacem'), reason: label(lang, 'formErrors.dueDateRequired'), tone: 'missing' });
    assertBar('sellEur', lang, { stats: [total('78 600'), profit('+3 300')], strip: stripLine('channelStrip.inCaisse', '78 600') });
    assertBar('sellEurOver', lang, { stats: [total('393 000'), profit('+16 500')], strip: stripLine('channelStrip.inCaisse', '393 000'), reason: label(lang, 'formErrors.insufficientBalance'), tone: 'fix' });
    assertBar('editSell', lang, { stats: [total('224 100'), profit('+4 572')], strip: stripLine('channelStrip.creditSell', '224 100', 'Karim Belkacem') });
    assertBar('editSellForEur', lang, { stats: [['transactions.eurReceived', '920,00 EUR'], profit('+35 784')] });
    // Transfers: the amount typed.
    assertBar('walletTransfer', lang, { stats: [['transactions.amount', '150 000,00 DZD']] });
    assertBar('walletTransferOver', lang, { stats: [['transactions.amount', '600 000,00 DZD']], reason: label(lang, 'formErrors.insufficientBalance'), tone: 'fix' });
    assertBar('clientTransfer', lang, { stats: [['transactions.amount', '20 000,00 DZD']] });
    assertBar('clientTransferSame', lang, { stats: [['transactions.amount', '20 000,00 DZD']], reason: label(lang, 'formErrors.sameClient'), tone: 'fix' });
    // Client operation and adjustment: the same figures as their summary.
    assertBar('clientPayment', lang, { stats: [['transactions.clientBalanceImpact', '25 000,00 DZD']], strip: ['channelStrip.inCaisse', '25 000,00 DZD'] });
    assertBar('clientPayout', lang, { stats: [['transactions.clientBalanceImpact', '10 000,00 DZD']], strip: ['channelStrip.outBaridi', '10 000,00 DZD'] });
    assertBar('clientEditBalance', lang, { stats: [['transactions.clientBalanceImpact', '5 000,00 DZD']] });
    assertBar('adjustDzd', lang, { stats: [['transactions.amount', '30 000,00 DZD']] });
    // V12-1: « other reason » is no longer offered, so this USDT exit waits for a real reason.
    assertBar('adjustUsdt', lang, { stats: [['transactions.quantity', '120,00 USDT'], ['transactions.equivalentDzd', '29 270,40 DZD']], reason: label(lang, 'movementReason.blocked.reason'), tone: 'fix' });
    // Delivery cost, service sale, personal withdrawal: the amount, and its DZD value from the preview.
    assertBar('deliveryDzd', lang, { stats: [['delivery.amount', '2 500 DZD']] });
    assertBar('deliveryUsdt', lang, { stats: [['delivery.amount', '15,00 USDT'], ['delivery.valueDzd', '3 659 DZD']] });
    assertBar('serviceEmpty', lang, {});
    assertBar('serviceSale', lang, { stats: [['digitalServices.saleValueDzd', '3 900 DZD'], ['digitalServices.margin', '+973 DZD']] });
    assertBar('withdrawalExpense', lang, { stats: [['personalWithdrawal.amount', '150 000 DZD']] });
    assertBar('withdrawalAdvance', lang, { stats: [['personalWithdrawal.amount', '10 000 DZD']] });
    assertBar('withdrawalUsdt', lang, { stats: [['personalWithdrawal.amount', '50,00 USDT'], ['delivery.valueDzd', '12 196 DZD']] });
    assertBar('withdrawalOver', lang, {
        stats: [['personalWithdrawal.amount', '500 000 DZD']],
        reason: label(lang, 'personalWithdrawal.sourceInsufficient').replace('{source}', label(lang, 'transactions.baridi')), tone: 'fix',
    });
    // Advance settlement: what goes back to the wallet and what stays spent, as in the result above.
    assertBar('reconcileEmpty', lang, { reason: label(lang, 'personalAdvance.enterReturnedAmount'), tone: 'missing' });
    assertBar('reconcile', lang, { stats: [['personalAdvance.returnedAmount', '3 800 DZD'], ['personalAdvance.finalExpense', '6 200 DZD']] });
}

// The save checks still write their messages in French; every one of them reads in Arabic too.
for (const message of KNOWN_FORM_MESSAGES) {
    const arabic = translateFormMessage(message, (key) => lookup('ar', key));
    assert.ok(arabic && arabic !== message && !/[a-zé]{4}/i.test(arabic), `ar: "${message}"`);
    assert.ok(translateFormMessage(message, (key) => lookup('fr', key)), `fr: "${message}"`);
}

// V2-9, the user's choice: the two transfers, the client operation and the adjustment show a
// « Notes (optional) » field, wired to the note each window already saved (empty, the windows
// above show the same numbers as before); and buying EUR on credit asks for its due date, which
// its save check has always required, like a sale on credit.
const NOTE = 'Remis en main propre';
const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
function notesField(html: string, id: string) {
    const match = html.match(new RegExp(`<label for="${id}"[^>]*>([^<]*)</label><textarea id="${id}"[^>]*placeholder="([^"]*)"[^>]*>([^<]*)</textarea>`));
    return match ? { label: match[1], placeholder: match[2], value: match[3] } : null;
}
const learnedDelay = { ...smartPricingByCurrency, EUR: { ...smartPricingByCurrency.EUR, debtByClientId: new Map([['c1', { ...(smartPricingByCurrency.EUR.debtByClientId?.get('c1') ?? {}), avgSettleDays: 12, settledLotCount: 2 }]]) } };
for (const lang of ['fr', 'ar'] as const) {
    const windows: Array<[string, string, string]> = [
        ['wallet transfer', walletTransfer(lang, { amount: '150000', isInvalid: false, notes: NOTE }), 'wallet_transfer_notes'],
        ['client transfer', clientTransfer(lang, 'c1', 'c2', '20000', NOTE), 'client_transfer_notes'],
        ['client operation', clientOperations(lang, { isClientTxModalOpen: true, clientTxAmount: '25000', clientTxLinkedClientId: 'c1', clientTxNotes: NOTE }), 'client_tx_notes'],
        ['adjustment', clientOperations(lang, { isAdjustmentModalOpen: true, adjustmentAmount: '30000', adjustmentClientId: 'c4', adjustmentReason: 'client', adjustmentNote: NOTE }), 'adjustment_notes'],
    ];
    for (const [name, html, id] of windows) {
        assert.deepEqual(notesField(html, id), { label: esc(label(lang, 'common.notesOptional')), placeholder: esc(label(lang, 'transactions.notesPlaceholder')), value: NOTE }, `${lang} ${name}: the note being saved is shown, under « Notes (optional) »`);
        assert.equal(html.split('<textarea').length - 1, 1, `${lang} ${name}: one notes field`);
    }
    // Empty in each window of the number check above.
    for (const screen of ['walletTransfer', 'clientTransfer', 'clientPayment', 'adjustDzd'] as const)
        assert.equal(notesField(SCREENS[screen](lang), { walletTransfer: 'wallet_transfer_notes', clientTransfer: 'client_transfer_notes', clientPayment: 'client_tx_notes', adjustDzd: 'adjustment_notes' }[screen])?.value, '', `${lang} ${screen}`);

    // Buying EUR: paid in cash, no due date; on credit, its date field, with the save check's
    // message under it in the reader's language; the date typed is shown back.
    assert.ok(!SCREENS.buyEur(lang).includes('credit_due_date'), `${lang}: a cash purchase has no due date`);
    const onCredit = SCREENS.buyEurCredit(lang);
    const dueDateInput = (html: string) => html.match(/<label for="credit_due_date"[^>]*>([^<]*)<\/label><input id="credit_due_date" type="date" min="([\d-]+)"[^>]*value="([^"]*)"\/>/);
    assert.deepEqual(dueDateInput(onCredit)?.slice(1), [esc(label(lang, 'smartPricing.dueDate')), '2026-10-01', ''], `${lang}: buying EUR on credit asks for its due date, from tomorrow on`);
    assert.ok(onCredit.includes(`<span role="alert" class="mt-1 block text-xs font-medium text-financial-loss">${esc(label(lang, 'formErrors.dueDateRequired'))}</span>`), `${lang}: what is missing, under the field`);
    assert.equal(dueDateInput(transactionWindow(lang, { ...buyEur, clientPaymentStatus: 'credit', creditDueDate: '2026-10-15' }))?.[3], '2026-10-15', `${lang}: the date typed`);
    // The client's average repayment delay is about a sale (the client paying us): shown when
    // selling to Karim on credit, not when buying from him.
    const hint = label(lang, 'smartPricing.avgSettleHint').replace('{days}', '12');
    assert.ok(transactionWindow(lang, { mode: 'sell_eur', sellAmount: '300', sellPrice: '262', sellTotal: '78600', linkedClientId: 'c1', clientPaymentStatus: 'credit', creditDueDate: '2026-10-12', smartPricingByCurrency: learnedDelay }).includes(hint), `${lang}: selling on credit shows the client's delay`);
    assert.ok(!transactionWindow(lang, { ...buyEur, clientPaymentStatus: 'credit', creditDueDate: '2026-10-15', smartPricingByCurrency: learnedDelay }).includes(hint), `${lang}: buying on credit does not`);
}

// V11-8: the « Date de la vente » card is gone: every sale is stamped when it is saved.
for (const lang of ['fr', 'ar'] as const) {
    const sale = { mode: 'sell_eur', sellAmount: '300', sellPrice: '262', sellTotal: '78600', linkedClientId: 'c3' };
    const html = transactionWindow(lang, sale);
    assert.ok(!html.includes(esc(label(lang, 'transactions.saleDateTitle'))) && !html.includes('sale_date'), `${lang}: no Date card in a sale`);
}

// V5-4: the channel strip names the wallet in the colour of its channel, and a client who usually pays
// the other way gets one line of warning (never a block). Purchases and payments made do not warn.
{
    const withUsual = (id: string, usualChannel: 'cash' | 'baridi') => clientsDzd.map((client) => (client.id === id ? { ...client, usualChannel } : client));
    for (const lang of ['fr', 'ar'] as const) {
        const warning = (key: string) => esc(label(lang, key));
        const saleOf = (status: string, clients: ClientDzd[]) => transactionWindow(lang, { mode: 'sell_eur', sellAmount: '300', sellPrice: '262', sellTotal: '78600', profitPercent: (262 - portfolioStats.eur.avgBuy).toFixed(2), linkedClientId: 'c3', clientPaymentStatus: status, clientsDzd: clients });
        const usualBaridi = withUsual('c3', 'baridi');
        // Cash chosen, BaridiMob is the habit: the warning, under the green strip.
        const cash = saleOf('cash', usualBaridi);
        assert.ok(cash.includes('data-channel="cash"') && cash.includes(warning('channelStrip.usualBaridi')), `${lang}: warns that this client usually pays by BaridiMob`);
        // BaridiMob chosen: blue strip, no warning.
        const baridi = saleOf('baridi', usualBaridi);
        assert.ok(baridi.includes('data-channel="baridi"') && !baridi.includes(warning('channelStrip.usualBaridi')), `${lang}: no warning when the habit is followed`);
        // Credit is not a channel: no warning.
        const credit = saleOf('credit', usualBaridi);
        assert.ok(credit.includes('data-channel="credit"') && !credit.includes(warning('channelStrip.usualBaridi')), `${lang}: credit never warns`);
        // A client without a habit never warns.
        assert.ok(!saleOf('cash', clientsDzd).includes('role="note"'), `${lang}: no habit, no warning`);
        // The other way round.
        assert.ok(saleOf('baridi', withUsual('c3', 'cash')).includes(warning('channelStrip.usualCash')), `${lang}: warns that this client usually pays in cash`);
        // A purchase from the same client does not warn: the habit is how he pays us.
        const purchase = transactionWindow(lang, { ...buyEur, linkedClientId: 'c3', clientPaymentStatus: 'cash', clientsDzd: usualBaridi });
        assert.ok(purchase.includes('data-channel="cash"') && !purchase.includes('role="note"'), `${lang}: a purchase does not warn`);
        // The payment window: received warns, made does not.
        const received = (status: string) => clientOperations(lang, { isClientTxModalOpen: true, clientTxAmount: '25000', clientTxLinkedClientId: 'c3', selectedClientId: 'c3', clientTxPaymentStatus: status, clientsDzd: usualBaridi });
        assert.ok(received('cash').includes(warning('channelStrip.usualBaridi')), `${lang}: a payment received in cash from a BaridiMob client warns`);
        assert.ok(!received('baridi').includes('role="note"'), `${lang}: a payment received by BaridiMob does not`);
        const made = clientOperations(lang, { isClientTxModalOpen: true, clientTxType: 'Paiement Effectué', clientTxPaymentStatus: 'cash', clientTxAmount: '10000', clientTxLinkedClientId: 'c3', selectedClientId: 'c3', clientsDzd: usualBaridi });
        assert.ok(made.includes('data-channel="cash"') && !made.includes('role="note"'), `${lang}: a payment made does not warn`);
        // An amount taken by another client moves no wallet: neutral strip naming that client.
        const taken = transactionWindow(lang, { mode: 'sell_eur', sellAmount: '300', sellPrice: '262', sellTotal: '78600', profitPercent: (262 - portfolioStats.eur.avgBuy).toFixed(2), linkedClientId: 'c3', linkedClientDzdId: 'c2', clientPaymentStatus: 'cash' });
        const takenStrip = taken.slice(taken.indexOf('data-channel="client"'));
        assert.ok(takenStrip.startsWith('data-channel="client"') && takenStrip.slice(0, takenStrip.indexOf('</p>')).includes('Nadia Ferhat'), `${lang}: the client who takes the amount is named`);
        // No amount yet: no strip.
        assert.ok(!transactionWindow(lang, { mode: 'sell_eur', linkedClientId: 'c3' }).includes('data-channel'), `${lang}: nothing before an amount`);
    }
}

// ---- V11-1: the client comes first, the assistant tells the last price with him, the tags input is gone ----
{
    const extraTx: Tx[] = [
        ...transactions,
        trade('s5', 'sell', 'EUR', 200, 263, at(2026, 9, 28, 10)),
        trade('b3', 'buy', 'USDT', 3_000, 244, at(2026, 9, 29, 10)),
    ];
    const extraRows: ClientTransactionDzd[] = [
        ...clientTransactionsDzd,
        ctx('k7', 'c3', -52_600, 'Vente EUR', at(2026, 9, 28, 10), { linkedTxId: 's5', linkRole: 'primary', paymentMethod: 'Crédit' }),
        ctx('k8', 'c4', 732_000, 'Paiement Effectué', at(2026, 9, 29, 10), { linkedTxId: 'b3', linkRole: 'primary', paymentMethod: 'Espèces', affectsBalance: false }),
    ];
    const withHistory = { transactions: extraTx, clientTransactionsDzd: extraRows, profitByTxId: computePamLedger(extraTx, { nowMs: FIXED_NOW }).profitByTxId };
    for (const lang of ['fr', 'ar'] as const) {
        const eur = (key: string) => esc(label(lang, key));
        const price = (value: string) => value; // 263,00 is written the same in both languages
        // A sale to a client who has one: his last price, in the window, before the amounts.
        const known = transactionWindow(lang, { ...withHistory, mode: 'sell_eur', linkedClientId: 'c3', sellAmount: '200', sellPrice: '', sellTotal: '' });
        assert.ok(known.includes(price('263,00')) && known.includes(esc(label(lang, 'transactions.assistLastSale').replace('{name}', 'Amine Bouzid'))), `${lang}: the last sale to Amine Bouzid`);
        assert.ok(known.includes(`>${esc(label(lang, 'transactions.assistUseShort'))}</button>`), `${lang}: a button to use that price`);
        // The client (« Pour qui ? ») comes before the amounts (« Combien ? »), and the assistant between them.
        const who = known.indexOf(eur('transactions.stepWhoSell'));
        const assistant = known.indexOf(esc(label(lang, 'transactions.assistLastSale').replace('{name}', 'Amine Bouzid')));
        const amounts = known.indexOf(eur('transactions.stepHowMuch'));
        assert.ok(who > -1 && assistant > who && amounts > assistant, `${lang}: client, then assistant, then amounts`);
        assert.ok(!known.includes(eur('transactions.clientAndSettlement')) && !known.includes(eur('transactions.stepAmounts')), `${lang}: the old two cards are gone`);
        // The price already in the field: nothing to apply, the card says so.
        const applied = transactionWindow(lang, { ...withHistory, mode: 'sell_eur', linkedClientId: 'c3', sellAmount: '200', sellPrice: '263.00', sellTotal: '52600' });
        assert.ok(applied.includes(esc(label(lang, 'transactions.assistApplied'))) && !applied.includes(`>${esc(label(lang, 'transactions.assistUseShort'))}</button>`), `${lang}: the price is already applied`);
        // A client with no sale yet: « first sale », and the last price to someone else as the reference.
        const fresh = transactionWindow(lang, { ...withHistory, mode: 'sell_eur', linkedClientId: 'c2' });
        assert.ok(fresh.includes(esc(label(lang, 'transactions.assistFirstSale').replace('{name}', 'Nadia Ferhat'))), `${lang}: first sale to a new client`);
        assert.ok(fresh.includes(esc(label(lang, 'transactions.assistReferenceSale').replace('{price}', '263,00').replace('{when}', label(lang, 'transactions.assistDaysAgo').replace('{days}', '2')))) || fresh.includes('263,00'), `${lang}: the last price to another client as the reference`);
        // A purchase: the last price paid to another client (the supplier of 29/09), no margin line.
        const buy = transactionWindow(lang, { ...withHistory, ...buyWithDzd, linkedClientId: 'c2' });
        assert.ok(buy.includes(esc(label(lang, 'transactions.assistFirstBuy').replace('{name}', 'Nadia Ferhat'))) && buy.includes('244,00'), `${lang}: a purchase from a new client shows the last purchase price`);
        assert.ok(buy.includes(eur('transactions.stepWhoBuy')), `${lang}: « from whom? » for a purchase`);
        const supplier = transactionWindow(lang, { ...withHistory, ...buyWithDzd, linkedClientId: 'c4' });
        assert.ok(supplier.includes(esc(label(lang, 'transactions.assistLastBuy').replace('{name}', 'Salima Hadj'))) && !supplier.includes(esc(label(lang, 'transactions.assistMargin').split('{margin}')[0])), `${lang}: the last purchase from the supplier, without a margin`);
        // No client, or an edit: no assistant at all.
        assert.ok(!transactionWindow(lang, { ...withHistory, mode: 'sell_eur', linkedClientId: 'none' }).includes('✦'), `${lang}: no client, no assistant`);
        assert.ok(!transactionWindow(lang, { ...withHistory, mode: 'sell_eur', linkedClientId: 'c3', editingTx: extraTx[extraTx.length - 2] }).includes('✦'), `${lang}: no assistant when editing an operation`);
        // V11-8: no recent-client chips under the name field; the tags input is gone.
        const chips = transactionWindow(lang, { ...withHistory, mode: 'sell_eur', linkedClientId: 'none' });
        assert.ok(!chips.includes(esc(label(lang, 'transactions.assistNoClient'))) && !chips.includes('>Salima Hadj</button>'), `${lang}: no recent-client chips`);
        assert.ok(!chips.includes(eur('transactions.tags')) && !chips.includes(esc(label(lang, 'transactions.addTagPlaceholder'))), `${lang}: no tags input`);
    }
}

assert.ok(FIXED_NOW > 0);
console.log('operationWindows.test: the buy, sell, transfer and expense windows show the same numbers as before, in French and Arabic, with their totals at the bottom; four windows have their notes field and buying EUR on credit its due date');

// V12-17, then V25-1 (owner, 2026-11-23): « sent later » is offered for a sale paid now and also on the client's
// account (money he advanced, or credit); never before a payment way is chosen.
for (const lang of ['fr', 'ar'] as const) {
    const label = (translations[lang] as unknown as { transactions: Record<string, string> }).transactions.deliveryPending;
    const sale = { mode: 'sell_eur', sellAmount: '300', sellPrice: '262', sellTotal: '78600', linkedClientId: 'c3', setDeliveryPending: () => undefined };
    assert.ok(transactionWindow(lang, { ...sale, clientPaymentStatus: 'cash' }).includes(esc(label)), `${lang}: paid in cash: offered`);
    assert.ok(transactionWindow(lang, { ...sale, clientPaymentStatus: 'baridi' }).includes(esc(label)), `${lang}: paid by BaridiMob: offered`);
    assert.ok(transactionWindow(lang, { ...sale, clientPaymentStatus: 'credit' }).includes(esc(label)), `${lang}: on credit: offered (V25-1)`);
    assert.ok(!transactionWindow(lang, { ...sale, clientPaymentStatus: null }).includes(esc(label)), `${lang}: no payment way chosen: not offered`);
}

// V13-1: the payment status is never chosen for the user: with none chosen, no card is pressed, the window says so,
// and no « where the money goes » strip is drawn; once pressed, that card alone is checked. A client's usual way is a hint.
for (const lang of ['fr', 'ar'] as const) {
    const tr = (translations[lang] as unknown as { transactions: Record<string, string> }).transactions;
    const sale = { mode: 'sell_eur', sellAmount: '300', sellPrice: '262', sellTotal: '78600', linkedClientId: 'c3' };
    const none = transactionWindow(lang, { ...sale, clientPaymentStatus: null });
    assert.equal((none.match(/role="radio" aria-checked="true"/g) || []).length, 0, `${lang}: nothing chosen at opening`);
    assert.equal((none.match(/role="radio" aria-checked="false"/g) || []).length, 3, `${lang}: three cards`);
    assert.ok(none.includes(esc(tr.paymentChoose)), `${lang}: asks to choose`);
    for (const hint of ['paymentCreditHint', 'paymentBaridiHint', 'paymentCashHint'])
        assert.ok(none.includes(`title="${esc(tr[hint])}"`), `${lang}: ${hint} kept as the card's title (V28-8: three small cards side by side)`);
    for (const status of ['credit', 'baridi', 'cash'] as const) {
        const html = transactionWindow(lang, { ...sale, clientPaymentStatus: status });
        assert.equal((html.match(/role="radio" aria-checked="true"/g) || []).length, 1, `${lang}: ${status}: one card checked`);
        assert.ok(!html.includes(esc(tr.paymentChoose)), `${lang}: ${status}: no request once chosen`);
    }
    const buy = transactionWindow(lang, { ...buyWithDzd, clientPaymentStatus: null });
    assert.equal((buy.match(/role="radio" aria-checked="true"/g) || []).length, 0, `${lang}: a purchase too opens with nothing chosen`);
}
console.log('operationWindows.test: V13-1 payment status never chosen for the user');

// V13-5: the operation and the currency are chosen in the menu: no Buy/Sell or currency switch in the window,
// its title says them. EUR hidden: no EUR source or EUR settlement either.
for (const lang of ['fr', 'ar'] as const) {
    const tr = (translations[lang] as unknown as { transactions: Record<string, string>; portfolio: Record<string, string> });
    const buyUsdt = transactionWindow(lang, { mode: 'buy_usdt', buyUsdtMode: 'with_dzd', linkedClientId: 'c3', clientPaymentStatus: 'cash' });
    assert.ok(!buyUsdt.includes('>EUR</button>') && !buyUsdt.includes('>USDT</button>'), `${lang}: no currency switch`);
    assert.ok(buyUsdt.includes(esc(`${tr.transactions.buy} USDT`)), `${lang}: the title says Buy USDT`);
    const sellEur = transactionWindow(lang, { mode: 'sell_eur', sellAmount: '300', sellPrice: '262', sellTotal: '78600', linkedClientId: 'c3', clientPaymentStatus: 'cash' });
    assert.ok(sellEur.includes(esc(`${tr.transactions.sell} EUR`)), `${lang}: the title says Sell EUR`);
    const hiddenSource = transactionWindow(lang, { mode: 'buy_usdt', showEur: false, onCrossTrade: () => undefined, showRmb: true });
    assert.ok(!hiddenSource.includes(esc(tr.portfolio.buyWithEur)), `${lang}: EUR hidden, not a source`);
}
console.log('operationWindows.test: V13-5 no switch in the window, the title says the operation');

// V13-2 (everywhere): EUR hidden takes the EUR choice out of every window that offers it (project expense,
// personal withdrawal, digital service purchase and sale); an operation already in EUR keeps it.
{
    const eurButtons = (html: string) => (html.match(/role="radio"[^>]*>(?:(?!<\/button>).)*>EUR<\/span>/g) || []).length;
    const hidden = (node: ReturnType<typeof delivery>) => node;
    for (const lang of ['fr', 'ar'] as const) {
        const withProvider = (element: React.ReactElement) => render(<CurrencyVisibilityProvider hidden={["EUR"]}>{element}</CurrencyVisibilityProvider>, lang);
        const deliveryEl = <DeliveryExpenseModal isOpen onClose={noop} isSaving={false} amount="" setAmount={noop} method="Caisse" setMethod={noop} date="2026-09-30" setDate={noop} note="" setNote={noop} treasuryStats={treasuryStats} portfolioStats={portfolioStats} preview={null} onSave={noop}/>;
        const withdrawalEl = <PersonalWithdrawalModal isOpen onClose={noop} isSaving={false} amount="" setAmount={noop} method="Caisse" setMethod={noop} date="" setDate={noop} note="" setNote={noop} mode="expense" setMode={noop} treasuryStats={treasuryStats} portfolioStats={portfolioStats} preview={null} managerAvailableProfit={0} managerCapitalInvested={0} managerExists onSave={noop}/>;
        const serviceEl = <DigitalServiceSaleModal isOpen onClose={noop} isSaving={false} clientId="" setClientId={noop} serviceName="" setServiceName={noop} purchaseWallet="Caisse" setPurchaseWallet={noop} purchaseAmount="" setPurchaseAmount={noop} saleWallet="Caisse" setSaleWallet={noop} saleAmount="" setSaleAmount={noop} date="2026-09-30" setDate={noop} note="" setNote={noop} clientsDzd={clientsDzd} treasuryStats={treasuryStats} portfolioStats={portfolioStats} preview={null} onOpenClientModal={noop} onSave={noop}/>;
        assert.equal(eurButtons(render(deliveryEl, lang)), 1, `${lang}: project expense offers EUR by default`);
        assert.equal(eurButtons(hidden(withProvider(deliveryEl))), 0, `${lang}: project expense without EUR`);
        assert.equal(eurButtons(render(withdrawalEl, lang)), 1, `${lang}: withdrawal offers EUR by default`);
        assert.equal(eurButtons(withProvider(withdrawalEl)), 0, `${lang}: withdrawal without EUR`);
        assert.equal(eurButtons(render(serviceEl, lang)), 2, `${lang}: digital service offers EUR twice by default`);
        assert.equal(eurButtons(withProvider(serviceEl)), 0, `${lang}: digital service without EUR`);
        const eurExpense = <DeliveryExpenseModal isOpen onClose={noop} isSaving={false} amount="" setAmount={noop} method="EUR" setMethod={noop} date="2026-09-30" setDate={noop} note="" setNote={noop} treasuryStats={treasuryStats} portfolioStats={portfolioStats} preview={null} onSave={noop}/>;
        assert.equal(eurButtons(withProvider(eurExpense)), 1, `${lang}: an expense already in EUR keeps its choice`);
    }
    assert.deepEqual(withoutHiddenEur([{ id: 'USDT' }, { id: 'EUR' }], false).map((o) => o.id), ['USDT']);
    assert.deepEqual(withoutHiddenEur([{ id: 'USDT' }, { id: 'EUR' }], true).map((o) => o.id), ['USDT', 'EUR']);
}
console.log('operationWindows.test: V13-2 EUR hidden from every window that offers it');

// V13-4: every currency against every other: the usual window offers RMB for USDT, and asks EUR's source first
// (dinars here, USDT or RMB in the conversion window). Without the conversion window, as before.
for (const lang of ['fr', 'ar'] as const) {
    const tr = (translations[lang] as unknown as { transactions: Record<string, string>; portfolio: Record<string, string> });
    const cross = { onCrossTrade: () => undefined, showRmb: true };
    const usdtBuy = transactionWindow(lang, { mode: 'buy_usdt', ...cross });
    assert.ok(usdtBuy.includes(esc(tr.transactions.crossBuyWith.replace('{c}', 'RMB'))), `${lang}: USDT bought with RMB offered`);
    assert.ok(usdtBuy.includes(esc(tr.portfolio.buyWithEur)), `${lang}: USDT bought with EUR kept`);
    const usdtSell = transactionWindow(lang, { mode: 'sell_usdt', ...cross });
    assert.ok(usdtSell.includes(esc(tr.transactions.crossSellWith.replace('{c}', 'RMB'))), `${lang}: USDT sold for RMB offered`);
    const eurBuy = transactionWindow(lang, { mode: 'buy_eur', ...cross });
    for (const source of ['USDT', 'RMB'])
        assert.ok(eurBuy.includes(esc(tr.transactions.crossBuyWith.replace('{c}', source))), `${lang}: EUR bought with ${source} offered`);
    assert.ok(eurBuy.includes(esc(tr.portfolio.buyWithDzd)), `${lang}: EUR with dinars first in the list`);
    const eurSell = transactionWindow(lang, { mode: 'sell_eur', ...cross });
    assert.ok(eurSell.includes(esc(tr.transactions.crossSellWith.replace('{c}', 'USDT'))), `${lang}: EUR sold for USDT offered`);
    const noRmb = transactionWindow(lang, { mode: 'buy_usdt', onCrossTrade: () => undefined, showRmb: false });
    assert.ok(!noRmb.includes(esc(tr.transactions.crossBuyWith.replace('{c}', 'RMB'))), `${lang}: RMB hidden, not a source`);
    const eurOld = transactionWindow(lang, { mode: 'buy_eur', buyEurAmount: '500' });
    assert.ok(!eurOld.includes(esc(tr.transactions.crossBuyWith.replace('{c}', 'USDT'))), `${lang}: without the conversion window, EUR opens on dinars as before`);
}
console.log('operationWindows.test: V13-4 sources in every currency');
// V13-7: a new treasury adjustment starts with no direction and no wallet; the reason waits for both (rule 11).
for (const lang of ['fr', 'ar'] as const) {
    const tr = translations[lang] as any;
    const blank = clientOperations(lang, { isAdjustmentModalOpen: true, adjustmentTabChosen: false, adjustmentAssetChosen: false, adjustmentAmount: '', adjustmentReason: '' });
    assert.ok(blank.includes(esc(tr.transactions.adjustmentMoneyIn)) && blank.includes(esc(tr.transactions.adjustmentMoneyOut)), `${lang}: both directions offered`);
    assert.ok(!blank.includes('aria-checked="true"'), `${lang}: nothing chosen for the owner`);
    assert.ok(!blank.includes(esc(tr.movementReason?.question ?? '§none§')) && blank.includes(esc(tr.transactions.adjustmentChooseDirection)), `${lang}: the reason waits, the footer says what to press`);
    const directionOnly = clientOperations(lang, { isAdjustmentModalOpen: true, adjustmentTabChosen: true, adjustmentAssetChosen: false, adjustmentAmount: '', adjustmentReason: '' });
    assert.ok(directionOnly.includes('role="radiogroup"') && directionOnly.includes(esc(tr.transactions.adjustmentChooseWallet)), `${lang}: then the wallet list, none chosen`);
}
console.log('operationWindows.test: V13-7 adjustment with nothing pre-chosen');
// V14-2 (owner, 2026-11-13: the window still opened on « Caisse »): the « nothing chosen yet » flags must travel
// from MainApp through MainAppDialogs to the window, and the window's own default is « not chosen ».
{
    const { readFileSync } = await import('node:fs');
    const dialogs = readFileSync(new URL('./MainAppDialogs.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const window = readFileSync(new URL('./MainClientOperationsDialogs.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    for (const flag of ['adjustmentTabChosen', 'adjustmentAssetChosen', 'setAdjustmentTabChosen', 'setAdjustmentAssetChosen'])
        assert.ok((dialogs.match(new RegExp(`\\b${flag}\\b`, 'g')) || []).length >= 2, `MainAppDialogs passes ${flag} on`);
    assert.ok(window.includes('adjustmentTabChosen = false') && window.includes('adjustmentAssetChosen = false'), 'missing flags mean nothing is chosen');
    assert.ok(window.includes('prev.adjustmentTabChosen === next.adjustmentTabChosen'), 'a tap on a card redraws the window');
}
console.log('operationWindows.test: V14-2 the adjustment flags reach the window');
