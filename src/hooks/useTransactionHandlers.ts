import { cashAccount, isPaidNow, type PaymentChoice, paymentMethodOfStatus, walletOfStatus } from '../accounts/cashAccounts';
import { useCallback, useRef, useState, useMemo, type MutableRefObject } from 'react';
import { createSecondPress, operationWarning } from '../services/preSaveGuard';
import { db, fieldValueDelete, type FirestoreDocumentReference } from '../firebase';
import { Tx, PortfolioStats, ClientDzd, TreasuryTx, ClientTransactionDzd, Investor, InvestorTransaction } from '../types';
import { parseAndEvaluate } from '../utils';
import { roundM } from '../utils/money';
import { operationStamp } from '../utils/editStamp';
import { formatNumber } from '../pages/shared/pageFormat';
import { applyTransactionDelete } from '../transactionService';
import { announceDelete } from '../utils/deleteUndo';
import { computePamLedger } from '../utils/pamLedger';
import { STOCK_CHANGED_MESSAGE, StockChangedError, currentStockLockSeq, saveErrorAlert } from '../utils/stockLock';
import { changeCreatesNegativeStock, NEGATIVE_STOCK_MESSAGE, withoutOperation, withQuantity } from '../utils/stockGuard';
import { recordTreasuryShadow } from '../accounting/treasuryShadowDiagnostics';
import { recordPortfolioShadow } from '../accounting/portfolioShadowDiagnostics';
import { inventoryFromLegacyPortfolioStats } from '../accounting/portfolioShadowLegacyAdapter';
import { recordClientShadow } from '../accounting/clientShadowDiagnostics';
import { clientPositionFromLegacyRows } from '../accounting/clientShadowLegacyAdapter';
import type { SmartSaleSnapshot } from '../services/smartPricingEngine';
import { type FinancialWallet } from '../utils/digitalServiceAccounting';
import { allocateProfitDeltaAtTimestamp, type ManagerFeeHistoryEntry } from './useInvestorEconomics';
import { mustPrepareWriterReadModelDelta } from '../readModels/preparedWriterDeltas';
import { commitLegacyWithReadModelDeltas } from '../readModels/productionSummaryWriter';
import { usualChannelOf } from '../utils/usualChannel';
import { isClientActive } from '../utils/clientRegistry';
import { sellHasNoPurchaseCost, UNCOSTED_STOCK_MESSAGE } from '../utils/costedStock';
import { planBackdatedSale, resolveSaleMoment, SALE_DATE_MESSAGES, type SaleDraft } from '../utils/backdatedSale';
import { derivePortfolioSellReadModelEconomics, transitionClientBalanceDelta, type ClientPositionDelta } from '../readModels/readModelDeltas';
import { useProjectExpenses } from './useProjectExpenses';
import { useTreasuryAdjustments } from './useTreasuryAdjustments';
import { useClientTransfers } from './useClientTransfers';
interface HandlerProps {
    userDocRef: FirestoreDocumentReference;
    portfolioStats: PortfolioStats;
    transactions: Tx[];
    clientsDzd: ClientDzd[];
    clientTransactionsDzd: ClientTransactionDzd[];
    investors: Investor[];
    investorTransactions: InvestorTransaction[];
    managerFeePercentage: string | number;
    managerFeeHistory: ManagerFeeHistoryEntry[];
    treasuryTransactions: TreasuryTx[];
    personalExpenses: TreasuryTx[];
    treasuryStats: {
        caisse: number;
        baridi: number;
    };
    /** End of the last closed month: a sale cannot be dated inside it */
    periodLockedThrough?: number | null;
    /** V13-7: the stock lock number this tab has seen (useStockLockSeq) */
    stockLockSeq?: number | null;
    setAlert: (msg: string) => void;
    /** V19: a message with « Annuler » (MainApp.notifyWithUndo). */
    notifyWithUndo?: (message: string, run: () => void) => void;
    /** V23-1: the success message of a sale offers to send the client his summary. */
    offerSendToClient?: (message: string, client: ClientDzd, then?: ClientDzd[]) => void;
    setSelectedClientId: (id: string | null) => void;
    setView: (view: 'transactions' | 'dzd' | 'tresorerie' | 'statistiques' | 'tresorerie' | 'investors') => void;
    /** Live smart-pricing quote for the open sell form (SmartPricePanel keeps it current). */
    smartQuoteRef?: MutableRefObject<SmartSaleSnapshot | null>;
}
type TransactionFormMode = 'buy_usdt' | 'sell_usdt' | 'buy_eur' | 'sell_eur';
type PortfolioCurrency = 'USDT' | 'EUR';
type SettlementCurrency = 'DZD' | 'EUR';
type DeliveryExpenseMethod = FinancialWallet;
const pricingRiskFingerprint = (snapshot: SmartSaleSnapshot) => JSON.stringify([
    snapshot.currency, snapshot.clientId, snapshot.quantity,
    snapshot.payment.kind, snapshot.payment.dueDate || '', snapshot.actual.unitPrice,
    snapshot.creditRisk.projectedDebt, snapshot.creditRisk.creditLimit,
    snapshot.creditRisk.oldestOverdueDays,
]);
/** Firestore rejects undefined. Safe ONLY for pure-JSON values (never for
 *  payloads carrying fieldValueDelete() sentinels). */
function stripUndefinedDeep<T>(value: T): T {
    if (Array.isArray(value)) return value.map(stripUndefinedDeep) as T;
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) {
            if (v !== undefined) out[k] = stripUndefinedDeep(v);
        }
        return out as T;
    }
    return value;
}
export type PrefillSell = {
    sellQty?: string;
    sellPrice?: string;
    clientId?: string;
    paymentStatus?: PaymentChoice;
    creditDueDate?: string;
    /** V5-3: the exact total in dinars, kept as typed (the inventory investigator's sale or purchase) */
    total?: string;
    /** V5-3: a purchase prefilled from the inventory investigator (buy_usdt pays in dinars) */
    buyQty?: string;
    buyPrice?: string;
};
/** The sale as the DZD-settled sell window will save it: the typed total is kept as typed, otherwise quantity times price. */
const dzdSaleDraft = (currency: PortfolioCurrency, sellAmount: string, sellPrice: string, sellTotal: string, isTotalManual: boolean): SaleDraft => {
    const quantity = roundM(parseAndEvaluate(sellAmount));
    const unitPrice = parseAndEvaluate(sellPrice);
    const totalInput = parseAndEvaluate(sellTotal);
    const saleValueDzd = isTotalManual && totalInput > 0 ? totalInput : quantity * unitPrice;
    return { currency, quantity, sellPrice: unitPrice, saleValueDzd, totalRevenue: Math.round(saleValueDzd) };
};
export function useTransactionHandlers({ userDocRef, portfolioStats, transactions, clientsDzd, clientTransactionsDzd, investors, investorTransactions, managerFeePercentage, managerFeeHistory, treasuryTransactions, personalExpenses, treasuryStats, periodLockedThrough, stockLockSeq, setAlert, notifyWithUndo, offerSendToClient, setSelectedClientId, setView, smartQuoteRef }: HandlerProps) {
    const [isSaving, setIsSaving] = useState(false);
    const paymentMethodByStatus: Record<'credit' | 'baridi' | 'cash', 'Crédit' | 'BaridiMob' | 'Espèces'> = {
        credit: 'Crédit',
        baridi: 'BaridiMob',
        cash: 'Espèces'
    };
    const affectsClientBalance = (status: PaymentChoice) => status === 'credit';
    const getClientDisplayNameById = (clientId: string) => {
        const client = clientsDzd.find((item) => item.id === clientId);
        return client?.fullName || client?.nom || 'Client';
    };
    const appendOriginalClientToNote = (baseNote: string, clientId: string) => {
        if (!clientId || clientId === 'none')
            return baseNote;
        return `${baseNote} - Client: ${getClientDisplayNameById(clientId)}`;
    };
    // Modal State
    const [mode, setMode] = useState<TransactionFormMode | null>(null);
    const [editingTx, setEditingTx] = useState<Tx | null>(null);
    // V17-2: a second press saves an unusual amount or price (the first one only says why).
    const secondPress = useRef(createSecondPress()).current;
    const [isTotalManual, setIsTotalManual] = useState(false);
    // Form State
    const [buyUsdtAmount, setBuyUsdtAmount] = useState('');
    const [buyUsdtPrice, setBuyUsdtPrice] = useState('');
    const [buyUsdtTotal, setBuyUsdtTotal] = useState('');
    const [buyEurAmount, setBuyEurAmount] = useState('');
    const [buyEurPrice, setBuyEurPrice] = useState('');
    const [buyEurTotal, setBuyEurTotal] = useState('');
    const [sellAmount, setSellAmount] = useState('');
    const [sellPrice, setSellPrice] = useState('');
    const [sellTotal, setSellTotal] = useState('');
    const [sellSettlementCurrency, setSellSettlementCurrency] = useState<SettlementCurrency>('DZD');
    const [sellEurToDzdRate, setSellEurToDzdRate] = useState('');
    // V5-3: the day (and optional time) the sale really happened; empty means « now », as always.
    const [sellDate, setSellDate] = useState('');
    /** V12-2: the client paid but asked for the USDT/EUR later: the sale is recorded, its delivery is tracked apart. */
    const [deliveryPending, setDeliveryPending] = useState(false);
    /** V12-8: bought and paid, but the supplier sends the USDT/EUR later: the purchase is recorded, its receipt is tracked apart. */
    const [receiptPending, setReceiptPending] = useState(false);
    const [sellTime, setSellTime] = useState('');
    const [buyUsdtMode, setBuyUsdtMode] = useState<'with_dzd' | 'with_eur' | null>(null);
    const [buyEurForUsdtAmount, setBuyEurForUsdtAmount] = useState('');
    const [eurDzdPrice, setEurDzdPrice] = useState('');
    const [eurUsdtRate, setEurUsdtRate] = useState('');
    const [linkedClientId, setLinkedClientId] = useState('none');
    const [linkedClientDzdId, setLinkedClientDzdId] = useState('none');
    const [clientPaymentStatus, setClientPaymentStatus] = useState<PaymentChoice>('cash');
    // V13-1: the payment status is never chosen for the user. A new operation opens with none chosen and cannot be
    // saved until one is pressed; an edited one opens on the status it was saved with.
    const [paymentStatusChosen, setPaymentStatusChosen] = useState(false);
    const choosePaymentStatus = useCallback((status: PaymentChoice) => {
        setPaymentStatusChosen(true);
        setClientPaymentStatus(status);
    }, []);
    const [creditDueDate, setCreditDueDate] = useState('');
    const [pendingCreditRisk, setPendingCreditRisk] = useState<SmartSaleSnapshot | null>(null);

    const [buyRestriction, setBuyRestriction] = useState<'free' | 'locked_24h'>('free');
    const [realPurchaseTime, setRealPurchaseTime] = useState('');
    const [notes, setNotes] = useState('');
    const [txTags, setTxTags] = useState<string[]>([]);
    const [profitPercent, setProfitPercent] = useState('');
    const getPortfolioAssetStats = (currency: PortfolioCurrency) => (currency === 'USDT' ? portfolioStats.usdt : portfolioStats.eur);
    const getPortfolioInventory = (currency: PortfolioCurrency) => inventoryFromLegacyPortfolioStats(portfolioStats, currency);
    const getPortfolioRemovalCost = (currency: PortfolioCurrency, quantity: number) => roundM(getPortfolioAssetStats(currency).avgBuy * quantity);
    const {
        adjustmentAsset, adjustmentReason, isAdjustmentModalOpen, setIsAdjustmentModalOpen, adjustmentTab, setAdjustmentTab,
        setAdjustmentAsset, adjustmentTabChosen, setAdjustmentTabChosen, adjustmentAssetChosen, setAdjustmentAssetChosen, adjustmentAmount,
        setAdjustmentAmount, adjustmentPrice, setAdjustmentPrice, adjustmentNote, setAdjustmentNote, adjustmentClientId,
        setAdjustmentClientId, setAdjustmentReason, editingTreasuryTx, setEditingTreasuryTx, handleGlobalAdjustment, openAdjustmentModal,
    } = useTreasuryAdjustments({
        clientTransactionsDzd, clientsDzd, getPortfolioInventory, getPortfolioRemovalCost, isSaving, offerSendToClient, portfolioStats,
        setAlert, setIsSaving, setSelectedClientId, setView, treasuryStats, userDocRef,
    });
    const activeClientTodayDelta = (clientId: string, timestamp: number) => {
        if (!clientId || clientId === 'none')
            return 0;
        const day = new Date(timestamp);
        day.setHours(0, 0, 0, 0);
        const dayStart = day.getTime();
        const dayEnd = dayStart + 86_400_000 - 1;
        return clientTransactionsDzd.some((tx) => tx.clientId === clientId && tx.timestamp >= dayStart && tx.timestamp <= dayEnd)
            ? 0
            : 1;
    };
    const clientBalanceTransition = (clientId: string, amountDelta: number, timestamp: number): ClientPositionDelta => {
        if (!clientId || clientId === 'none')
            return { receivablesDelta: 0, advancesDelta: 0 };
        const before = clientPositionFromLegacyRows(clientTransactionsDzd, clientId, timestamp).balanceDzd;
        return transitionClientBalanceDelta(before, before + amountDelta);
    };
    const periodProfitDeltas = (timestamp: number, profitDzd: number, ownerProfitDzd: number, currency?: PortfolioCurrency, quantity = 0) => {
        const nowDate = new Date();
        const dayStart = new Date(nowDate);
        dayStart.setHours(0, 0, 0, 0);
        const weekStart = new Date(nowDate);
        const dow = weekStart.getDay();
        weekStart.setDate(weekStart.getDate() - (dow === 0 ? 6 : dow - 1));
        weekStart.setHours(0, 0, 0, 0);
        const monthStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
        const yearStart = new Date(nowDate.getFullYear(), 0, 1).getTime();
        const isToday = timestamp >= dayStart.getTime();
        const isWeek = timestamp >= weekStart.getTime();
        const isMonth = timestamp >= monthStart;
        const isYear = timestamp >= yearStart;
        return {
            todayProfitDelta: isToday ? profitDzd : 0,
            weekToDateProfitDelta: isWeek ? profitDzd : 0,
            monthToDateProfitDelta: isMonth ? profitDzd : 0,
            yearToDateProfitDelta: isYear ? profitDzd : 0,
            allTimeProfitDelta: profitDzd,
            todaySellCountDelta: isToday ? 1 : 0,
            todayUsdtSoldDelta: isToday && currency === 'USDT' ? quantity : 0,
            todayEurSoldDelta: isToday && currency === 'EUR' ? quantity : 0,
            monthToDateUsdtSoldDelta: isMonth && currency === 'USDT' ? quantity : 0,
            monthToDateEurSoldDelta: isMonth && currency === 'EUR' ? quantity : 0,
            yearToDateUsdtSoldDelta: isYear && currency === 'USDT' ? quantity : 0,
            yearToDateEurSoldDelta: isYear && currency === 'EUR' ? quantity : 0,
            allTimeUsdtSoldDelta: currency === 'USDT' ? quantity : 0,
            allTimeEurSoldDelta: currency === 'EUR' ? quantity : 0,
            ownerProfitTodayDelta: isToday ? ownerProfitDzd : 0,
            ownerProfitWeekDelta: isWeek ? ownerProfitDzd : 0,
            ownerProfitMonthDelta: isMonth ? ownerProfitDzd : 0,
            ownerProfitYearDelta: isYear ? ownerProfitDzd : 0,
            ownerProfitAllTimeDelta: ownerProfitDzd,
        };
    };
    const {
        isDeliveryExpenseModalOpen, setIsDeliveryExpenseModalOpen, editingDeliveryExpense, deliveryExpenseAmount, setDeliveryExpenseAmount,
        deliveryExpenseMethod, deliveryExpenseWalletChosen, chooseDeliveryExpenseMethod, deliveryExpenseDate, setDeliveryExpenseDate,
        deliveryExpenseNote, setDeliveryExpenseNote, deliveryExpensePayee, setDeliveryExpensePayee, deliveryExpensePreview,
        openEditDeliveryExpense, openDeliveryExpenseModal, closeDeliveryExpenseModal, handleSaveDeliveryExpense,
    } = useProjectExpenses({
        getPortfolioInventory, getPortfolioRemovalCost, investorTransactions, investors, isSaving, managerFeeHistory, managerFeePercentage,
        periodProfitDeltas, personalExpenses, portfolioStats, secondPress, setAlert, setIsSaving, transactions, treasuryStats,
        treasuryTransactions, userDocRef,
    });
    const usdtFromEurCalc = useMemo(() => {
        const eurQty = parseAndEvaluate(buyEurForUsdtAmount);
        const eurPrice = parseAndEvaluate(eurDzdPrice);
        const rate = parseAndEvaluate(eurUsdtRate);
        if (eurQty <= 0 || eurPrice <= 0 || rate <= 0)
            return null;
        return { usdtQty: eurQty / rate, usdtPriceDzd: eurPrice * rate, totalCostDzd: (eurQty / rate) * (eurPrice * rate) };
    }, [buyEurForUsdtAmount, eurDzdPrice, eurUsdtRate]);
    // A new sale in dinars may be dated on the day it happened. What that day's stock and PAM give,
    // and whether it is allowed, is decided once here and shown by the window and the save check.
    const saleDatePlan = useMemo(() => {
        if (!(mode === 'sell_usdt' || mode === 'sell_eur') || editingTx || (mode === 'sell_usdt' && sellSettlementCurrency === 'EUR'))
            return null;
        const nowMs = Date.now();
        const moment = resolveSaleMoment(sellDate, sellTime, nowMs);
        if (moment.kind !== 'at')
            return { moment, plan: null };
        const draft = dzdSaleDraft(mode === 'sell_eur' ? 'EUR' : 'USDT', sellAmount, sellPrice, sellTotal, isTotalManual);
        if (!(draft.quantity > 0 && draft.sellPrice > 0 && draft.totalRevenue > 0))
            return { moment, plan: null };
        return { moment, plan: planBackdatedSale({ transactions, draft, timestamp: moment.timestamp, nowMs, lockedThrough: periodLockedThrough }) };
    }, [mode, editingTx, sellSettlementCurrency, sellDate, sellTime, sellAmount, sellPrice, sellTotal, isTotalManual, transactions, periodLockedThrough]);
    const formValidation = useMemo(() => {
        const errors: Record<string, string> = {};
        let isValid = true;
        const addError = (field: string, msg: string) => {
            errors[field] = msg;
            isValid = false;
        };
        const requirePaymentStatus = () => {
            if (!paymentStatusChosen)
                addError('clientPaymentStatus', 'Choisissez le mode de paiement');
        };
        const linkedEurWithdrawalOnEdit = editingTx
            ? transactions.find((tx) => tx.linkedTxId === editingTx.id &&
                tx.type === 'Retrait Manuel' &&
                tx.currency === 'EUR')
            : null;
        const linkedEurQtyOnEdit = Number(linkedEurWithdrawalOnEdit?.quantity || 0);
        const eurAvailableForBuy = portfolioStats.eur.available + (linkedEurQtyOnEdit > 0 ? linkedEurQtyOnEdit : 0);
        if (mode === 'buy_usdt') {
            if (buyUsdtMode === 'with_dzd') {
                requirePaymentStatus();
                if (parseAndEvaluate(buyUsdtAmount) <= 0)
                    addError('buyUsdtAmount', 'Veuillez entrer la quantité');
                if (parseAndEvaluate(buyUsdtPrice) <= 0)
                    addError('buyUsdtPrice', 'Veuillez entrer le prix');
                if (parseAndEvaluate(buyUsdtTotal) <= 0)
                    addError('buyUsdtTotal', 'Montant total invalide');
                if (!linkedClientId || linkedClientId === '' || linkedClientId === 'none')
                    addError('linkedClientId', 'Veuillez sélectionner un client');
                if (clientPaymentStatus === 'cash' && linkedClientDzdId && linkedClientDzdId !== 'none' && linkedClientDzdId === linkedClientId) {
                    addError('linkedClientDzdId', 'Le client DZD doit etre different du client principal');
                }
            }
            else if (buyUsdtMode === 'with_eur') {
                if (parseAndEvaluate(buyEurForUsdtAmount) <= 0)
                    addError('buyEurForUsdtAmount', 'Quantité requise');
                if (parseAndEvaluate(eurDzdPrice) <= 0)
                    addError('eurDzdPrice', 'Prix requis');
                if (parseAndEvaluate(eurUsdtRate) <= 0)
                    addError('eurUsdtRate', 'Taux requis');
                if (parseAndEvaluate(buyEurForUsdtAmount) > eurAvailableForBuy)
                    addError('buyEurForUsdtAmount', 'Solde insuffisant');
            }
        }
        else if (mode === 'buy_eur') {
            requirePaymentStatus();
            if (parseAndEvaluate(buyEurAmount) <= 0)
                addError('buyEurAmount', 'Quantité requise');
            if (parseAndEvaluate(buyEurPrice) <= 0)
                addError('buyEurPrice', 'Prix requis');
            if (parseAndEvaluate(buyEurTotal) <= 0)
                addError('buyEurTotal', 'Montant total invalide');
            if (!linkedClientId || linkedClientId === '' || linkedClientId === 'none')
                addError('linkedClientId', 'Veuillez sélectionner un client');
            if (clientPaymentStatus === 'credit') {
                if (!creditDueDate)
                    addError('creditDueDate', "Date d'échéance requise");
                else if (Date.parse(`${creditDueDate}T23:59:59`) <= Date.now())
                    addError('creditDueDate', "L'échéance doit être future");
            }
            if (clientPaymentStatus === 'cash' && linkedClientDzdId && linkedClientDzdId !== 'none' && linkedClientDzdId === linkedClientId) {
                addError('linkedClientDzdId', 'Le client DZD doit etre different du client principal');
            }
        }
        else if (mode === 'sell_usdt' || mode === 'sell_eur') {
            const amt = parseAndEvaluate(sellAmount);
            const sellCurrency: PortfolioCurrency = mode === 'sell_eur' ? 'EUR' : 'USDT';
            const isUsdtSettledInEur = sellCurrency === 'USDT' && sellSettlementCurrency === 'EUR';
            const canUseLinkedDzdClient = !isUsdtSettledInEur && (clientPaymentStatus === 'cash' || clientPaymentStatus === 'baridi');
            const readOnlyEurToDzdRate = Number(portfolioStats.eur.avgBuy || 0);
            if (!isUsdtSettledInEur)
                requirePaymentStatus();
            if (amt <= 0)
                addError('sellAmount', 'Quantité requise');
            if (parseAndEvaluate(sellPrice) <= 0)
                addError('sellPrice', 'Prix requis');
            if (parseAndEvaluate(sellTotal) <= 0)
                addError('sellTotal', 'Montant total invalide');
            if (isUsdtSettledInEur && readOnlyEurToDzdRate <= 0)
                addError('sellEurToDzdRate', 'Taux EUR/DZD requis');
            const sellStats = getPortfolioAssetStats(sellCurrency);
            const editingSellQuantity = editingTx?.type === 'sell' ? editingTx.quantity : 0;
            const avail = sellStats.available + editingSellQuantity;
            if (amt > avail)
                addError('sellAmount', 'Solde insuffisant');
            else if (sellHasNoPurchaseCost({ quantity: amt, costedQuantity: sellStats.purchasedQty, isEdit: editingTx?.type === 'sell' }))
                addError('sellAmount', UNCOSTED_STOCK_MESSAGE);
            if (!linkedClientId || linkedClientId === '' || linkedClientId === 'none')
                addError('linkedClientId', 'Veuillez sélectionner un client');
            if (canUseLinkedDzdClient && linkedClientDzdId && linkedClientDzdId !== 'none' && linkedClientDzdId === linkedClientId) {
                addError('linkedClientDzdId', 'Le client DZD doit etre different du client principal');
            }
            if (saleDatePlan?.moment.kind === 'invalid')
                addError('sellDate', SALE_DATE_MESSAGES.invalid);
            else if (saleDatePlan?.moment.kind === 'future')
                addError('sellDate', SALE_DATE_MESSAGES.future);
            else if (saleDatePlan?.plan && !saleDatePlan.plan.ok)
                addError('sellDate', SALE_DATE_MESSAGES[saleDatePlan.plan.reason]);
        }
        if (editingTx && mode && isValid) {
            // V13-6 (audit): an edit never leaves the stock negative later on.
            const editedQuantity = mode === 'sell_usdt' || mode === 'sell_eur' ? parseAndEvaluate(sellAmount)
                : mode === 'buy_eur' ? parseAndEvaluate(buyEurAmount) : parseAndEvaluate(buyUsdtAmount);
            if (editedQuantity > 0 && editedQuantity !== Number(editingTx.quantity) && changeCreatesNegativeStock(transactions, withQuantity(transactions, editingTx.id, editedQuantity)))
                addError(mode.startsWith('sell') ? 'sellAmount' : mode === 'buy_eur' ? 'buyEurAmount' : 'buyUsdtAmount', NEGATIVE_STOCK_MESSAGE);
        }
        if (!editingTx && mode) {
            const isArchivedPick = (clientId: string) => !!clientId && clientId !== 'none' && !isClientActive(clientsDzd.find((client) => client.id === clientId));
            if (isArchivedPick(linkedClientId))
                addError('linkedClientId', 'Ce client a été supprimé');
            if (isArchivedPick(linkedClientDzdId))
                addError('linkedClientDzdId', 'Ce client a été supprimé');
        }
        return { isValid, errors };
    }, [clientsDzd, mode, buyUsdtMode, buyUsdtAmount, buyUsdtPrice, buyUsdtTotal, buyEurForUsdtAmount, eurDzdPrice, eurUsdtRate, buyEurAmount, buyEurPrice, buyEurTotal, sellAmount, sellPrice, sellTotal, sellSettlementCurrency, sellEurToDzdRate, portfolioStats, editingTx, linkedClientId, linkedClientDzdId, clientPaymentStatus, paymentStatusChosen, creditDueDate, transactions, saleDatePlan]);
    const openForm = (newMode: TransactionFormMode, txToEdit: Tx | null = null, prefill?: PrefillSell) => {
        setBuyUsdtAmount('');
        setBuyUsdtPrice('');
        setBuyEurAmount('');
        setBuyEurPrice('');
        setSellAmount(prefill?.sellQty ?? '');
        setSellPrice(prefill?.sellPrice ?? '');
        const prefillQty = parseAndEvaluate(prefill?.sellQty || '');
        const prefillPrice = parseAndEvaluate(prefill?.sellPrice || '');
        setSellTotal(prefill?.total ?? (prefillQty > 0 && prefillPrice > 0 ? String(Math.round(prefillQty * prefillPrice)) : ''));
        setProfitPercent('');
        setNotes('');
        setBuyUsdtMode(null);
        setBuyRestriction('free');
        setRealPurchaseTime('');
        setBuyEurForUsdtAmount('');
        setEurDzdPrice('');
        setEurUsdtRate('');
        setSellSettlementCurrency('DZD');
        setSellEurToDzdRate('');
        setSellDate('');
        setSellTime('');
        setBuyUsdtTotal('');
        setBuyEurTotal('');
        // V5-4: a new sale to a client chosen beforehand starts on the way he usually pays.
        const usualSaleChannel = !txToEdit && !prefill?.paymentStatus && prefill?.clientId && (newMode === 'sell_usdt' || newMode === 'sell_eur')
            ? usualChannelOf(clientsDzd.find((client) => client.id === prefill.clientId))
            : null;
        setClientPaymentStatus(prefill?.paymentStatus ?? usualSaleChannel ?? 'cash');
        // V13-1: shown as chosen only when editing a saved operation; anything else waits for the user's press.
        setPaymentStatusChosen(Boolean(txToEdit));
        setCreditDueDate(prefill?.creditDueDate ?? '');
        setPendingCreditRisk(null);
        setEditingTx(txToEdit);
        setMode(newMode);
        // A total handed over by the investigator is the amount that really moved: it is kept as typed.
        setIsTotalManual(Boolean(prefill?.total) && !txToEdit);
        setLinkedClientId(prefill?.clientId ?? 'none');
        setLinkedClientDzdId('none');
        if (txToEdit) {
            if (txToEdit.type === 'buy') {
                if (txToEdit.currency === 'USDT') {
                    const linkedEurWithdrawal = transactions.find((tx) => tx.linkedTxId === txToEdit.id &&
                        tx.type === 'Retrait Manuel' &&
                        tx.currency === 'EUR');
                    if (linkedEurWithdrawal) {
                        setBuyUsdtMode('with_eur');
                        const usdtQty = Number(txToEdit.quantity || 0);
                        const eurSpent = Number(linkedEurWithdrawal.quantity || 0);
                        const inferredRate = usdtQty > 0 ? (eurSpent / usdtQty) : 0;
                        const inferredEurPrice = inferredRate > 0
                            ? Number(txToEdit.price || 0) / inferredRate
                            : 0;
                        setBuyEurForUsdtAmount(eurSpent > 0 ? eurSpent.toFixed(2) : '');
                        setEurUsdtRate(inferredRate > 0 ? inferredRate.toFixed(4) : '');
                        setEurDzdPrice(inferredEurPrice > 0 ? inferredEurPrice.toFixed(2) : '');
                        if (txToEdit.lockedUntil) { // V13-6 (audit): an expired lock still keeps its real purchase time on edit
                            setBuyRestriction('locked_24h');
                            const pd = new Date(txToEdit.lockedUntil - 24 * 60 * 60 * 1000);
                            setRealPurchaseTime(`${String(pd.getHours()).padStart(2, '0')}:${String(pd.getMinutes()).padStart(2, '0')}`);
                        }
                    }
                    else {
                        setBuyUsdtMode('with_dzd');
                        setBuyUsdtAmount(Number(txToEdit.quantity || 0).toFixed(2));
                        setBuyUsdtPrice((txToEdit.price ?? 0).toString());
                        const existingTotal = Number(txToEdit.total || 0);
                        const fallbackTotal = Math.round((txToEdit.quantity || 0) * (txToEdit.price || 0));
                        setBuyUsdtTotal((existingTotal > 0 ? Math.round(existingTotal) : fallbackTotal).toString());
                        if (txToEdit.lockedUntil) { // V13-6 (audit): an expired lock still keeps its real purchase time on edit
                            setBuyRestriction('locked_24h');
                            const pd = new Date(txToEdit.lockedUntil - 24 * 60 * 60 * 1000);
                            setRealPurchaseTime(`${String(pd.getHours()).padStart(2, '0')}:${String(pd.getMinutes()).padStart(2, '0')}`);
                        }
                    }
                }
                else {
                    setBuyEurAmount(txToEdit.quantity.toString());
                    setBuyEurPrice((txToEdit.price ?? 0).toString());
                    const existingTotal = Number(txToEdit.total || 0);
                    const fallbackTotal = Math.round((txToEdit.quantity || 0) * (txToEdit.price || 0));
                    setBuyEurTotal((existingTotal > 0 ? Math.round(existingTotal) : fallbackTotal).toString());
                }
            }
            else {
                const sellCurrency: PortfolioCurrency = txToEdit.currency === 'EUR' ? 'EUR' : 'USDT';
                const sellAssetStats = getPortfolioAssetStats(sellCurrency);
                const existingSettlementCurrency: SettlementCurrency = sellCurrency === 'USDT' && txToEdit.settlementCurrency === 'EUR' ? 'EUR' : 'DZD';
                setSellAmount(Number(txToEdit.quantity || 0).toFixed(2));
                setSellSettlementCurrency(existingSettlementCurrency);
                setSellPrice((existingSettlementCurrency === 'EUR' ? (txToEdit.sellPriceEur ?? 0) : (txToEdit.sell ?? 0)).toString());
                setSellEurToDzdRate(existingSettlementCurrency === 'EUR' && txToEdit.eurToDzdRateAtSale
                    ? txToEdit.eurToDzdRateAtSale.toString()
                    : '');
                const existingTotal = Number(existingSettlementCurrency === 'EUR' ? txToEdit.saleValueEur : txToEdit.total || 0);
                const fallbackTotal = (txToEdit.quantity || 0) * (existingSettlementCurrency === 'EUR'
                    ? Number(txToEdit.sellPriceEur || 0)
                    : Number(txToEdit.sell || 0));
                setSellTotal((existingTotal > 0 ? existingTotal : fallbackTotal).toString());
                // V13-7: the margin of an old sale against the average price of its own moment, as its profit.
                const saleRow = computePamLedger(transactions).profitByTxId?.[txToEdit.id] as { statsBefore?: { purchasedQty: number; costBasis: number } } | undefined;
                const avgAtSale = saleRow?.statsBefore && saleRow.statsBefore.purchasedQty > 0 ? saleRow.statsBefore.costBasis / saleRow.statsBefore.purchasedQty : sellAssetStats.avgBuy;
                if (avgAtSale > 0 && txToEdit.sell) {
                    const margin = txToEdit.sell - avgAtSale;
                    setProfitPercent(margin.toFixed(2));
                }
            }
            setNotes(txToEdit.notes ?? '');
            setTxTags(Array.isArray(txToEdit.tags) ? txToEdit.tags : []);
            const linkedDzdTxs = clientTransactionsDzd.filter(t => t.linkedTxId === txToEdit.id);
            const primaryLinkedTx = linkedDzdTxs.find(t => t.linkRole !== 'dzd_receiver') || linkedDzdTxs[0];
            const linkedDzdCollectorTx = linkedDzdTxs.find(t => t.linkRole === 'dzd_receiver');
            if (primaryLinkedTx) {
                setLinkedClientId(primaryLinkedTx.clientId);
                if (primaryLinkedTx.paymentMethod === 'Crédit')
                    setClientPaymentStatus('credit');
                else if (primaryLinkedTx.paymentMethod === 'BaridiMob')
                    setClientPaymentStatus('baridi');
                else
                    setClientPaymentStatus('cash');
            }
            else if (txToEdit.linkedClientId) {
                setLinkedClientId(txToEdit.linkedClientId);
                if (txToEdit.clientPaymentStatus)
                    setClientPaymentStatus(txToEdit.clientPaymentStatus);
            }
            setCreditDueDate(txToEdit.creditDueDate || primaryLinkedTx?.creditDueDate || '');
            if (linkedDzdCollectorTx)
                setLinkedClientDzdId(linkedDzdCollectorTx.clientId);
            else if (txToEdit.linkedClientDzdId)
                setLinkedClientDzdId(txToEdit.linkedClientDzdId);
        }
        else {
            if (newMode === 'buy_eur' && portfolioStats.eur.avgBuy > 0)
                setBuyEurPrice(portfolioStats.eur.avgBuy.toFixed(2));
            if (newMode === 'sell_usdt' && portfolioStats.eur.avgBuy > 0)
                setSellEurToDzdRate(portfolioStats.eur.avgBuy.toFixed(2));
            // V5-3: a purchase the inventory investigator found, opened with its figures typed in.
            if (prefill?.buyQty && newMode === 'buy_usdt') {
                setBuyUsdtMode('with_dzd');
                setBuyUsdtAmount(prefill.buyQty);
                setBuyUsdtPrice(prefill.buyPrice ?? '');
                setBuyUsdtTotal(prefill.total ?? '');
            }
            else if (prefill?.buyQty && newMode === 'buy_eur') {
                setBuyEurAmount(prefill.buyQty);
                setBuyEurPrice(prefill.buyPrice ?? '');
                setBuyEurTotal(prefill.total ?? '');
            }
        }
    };
    const closeForm = () => { setMode(null); setEditingTx(null); setBuyUsdtMode(null); setBuyRestriction('free'); setRealPurchaseTime(''); setSellTotal(''); setBuyUsdtTotal(''); setBuyEurTotal(''); setSellSettlementCurrency('DZD'); setSellEurToDzdRate(''); setSellDate(''); setSellTime(''); setDeliveryPending(false); setReceiptPending(false); setLinkedClientDzdId('none'); setCreditDueDate(''); setPendingCreditRisk(null); setIsTotalManual(false); setTxTags([]); };
    const computeLockedUntil = (baseTs: number): number => {
        const t = realPurchaseTime.trim();
        if (!t) return baseTs + 24 * 60 * 60 * 1000;
        const parts = t.split(':');
        const h = parseInt(parts[0], 10);
        const m = parseInt(parts[1] || '0', 10);
        if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59)
            return baseTs + 24 * 60 * 60 * 1000;
        const d = new Date(baseTs);
        d.setHours(h, m, 0, 0);
        return d.getTime() + 24 * 60 * 60 * 1000;
    };
    const handleBuy = async () => {
        if (!formValidation.isValid || isSaving)
            return;
        setIsSaving(true);
        try {
            const batch = db.batch();
            let quantity = 0, price = 0, currency = 'USDT';
            let eurSpentForConversion = 0;
            const mainTxRef = editingTx
                ? userDocRef.collection('usdt_txs').doc(editingTx.id)
                : userDocRef.collection('usdt_txs').doc();
            const mainTxId = mainTxRef.id;
            if (mode === 'buy_usdt') {
                if (buyUsdtMode === 'with_dzd') {
                    // FIX-10 (Q2 reversal): preserve up to 2 decimals so the user can send the
                    // exact amount to the client (e.g. 100.50 USDT, not rounded to 101).
                    quantity = roundM(parseAndEvaluate(buyUsdtAmount));
                    price = parseAndEvaluate(buyUsdtPrice);
                }
                else {
                    eurSpentForConversion = parseAndEvaluate(buyEurForUsdtAmount);
                    quantity = roundM(usdtFromEurCalc!.usdtQty);
                    price = usdtFromEurCalc!.usdtPriceDzd;
                }
            }
            else {
                currency = 'EUR';
                quantity = roundM(parseAndEvaluate(buyEurAmount));
                price = parseAndEvaluate(buyEurPrice);
            }
            let totalCost = quantity * price;
            if (isTotalManual) {
                if (mode === 'buy_usdt' && buyUsdtMode === 'with_dzd')
                    totalCost = parseAndEvaluate(buyUsdtTotal);
                else if (mode === 'buy_eur')
                    totalCost = parseAndEvaluate(buyEurTotal);
            }
            if (mode === 'buy_usdt' && buyUsdtMode === 'with_eur' && usdtFromEurCalc) {
                totalCost = usdtFromEurCalc.totalCostDzd;
            }
            totalCost = Math.round(totalCost);
            // V14-5 (accounting tour, owner's choice): a purchase paid now from the Caisse or BaridiMob needs the money
            // there, as an expense does. On an edit, what the purchase already took from that wallet is given back first.
            if (buyUsdtMode !== 'with_eur' && isPaidNow(clientPaymentStatus) && !(clientPaymentStatus === 'cash' && linkedClientDzdId !== 'none')) {
                const wallet = walletOfStatus(clientPaymentStatus);
                // V15-2b: any dinar account (Caisse, BaridiMob or one the owner added).
                const held = Number((treasuryStats as { accounts?: Record<string, number> }).accounts?.[wallet] ?? (wallet === 'Caisse' ? treasuryStats.caisse : wallet === 'BaridiMob' ? treasuryStats.baridi : 0));
                const givenBack = editingTx
                    ? treasuryTransactions.filter((tx) => tx.linkedTxId === editingTx.id && tx.type === 'Retrait' && tx.source === wallet).reduce((sum, tx) => sum + Number(tx.amount || 0), 0)
                    : 0;
                if (totalCost > held + givenBack + 0.005) {
                    setAlert(`⚠️ Solde ${wallet === 'Caisse' || wallet === 'BaridiMob' ? wallet : cashAccount(wallet).name} insuffisant.`);
                    return;
                }
            }
            const buyWarning = operationWarning({ side: 'buy', currency, quantity, price, timestamp: Date.now(), clientId: linkedClientId !== 'none' ? linkedClientId : null, history: transactions, editingId: editingTx?.id });
            if (!secondPress.check(buyWarning, `buy|${currency}|${quantity}|${price}|${linkedClientId}`, setAlert))
                return;
            const buyMetadata: any = {
                purchaseFundingCurrency: mode === 'buy_usdt' && buyUsdtMode === 'with_eur' ? 'EUR' : 'DZD'
            };
            if (mode === 'buy_usdt' && buyUsdtMode === 'with_eur') {
                buyMetadata.purchaseAmountEur = eurSpentForConversion;
                buyMetadata.eurToDzdRateAtPurchase = parseAndEvaluate(eurDzdPrice);
                buyMetadata.eurPerUsdtAtPurchase = parseAndEvaluate(eurUsdtRate);
            }
            // Linked client/treasury/EUR rows are re-created on edit: keep them on the operation's own date.
            const { date, time, timestamp } = operationStamp(editingTx);
            const shouldLinkCashToDzdClient = clientPaymentStatus === 'cash' && linkedClientDzdId !== 'none';
            // V2-9: buying EUR on credit asks for its due date (the save check always required it);
            // it is kept on the purchase and on the client's row, like a sale on credit.
            const buyEurDueDate = mode === 'buy_eur' && clientPaymentStatus === 'credit' ? { creditDueDate } : {};
            const createLinkedEurConversionTx = () => {
                if (mode !== 'buy_usdt' || buyUsdtMode !== 'with_eur' || eurSpentForConversion <= 0)
                    return;
                batch.set(userDocRef.collection('usdt_txs').doc(), {
                    timestamp: timestamp - 1,
                    type: 'Retrait Manuel',
                    currency: 'EUR',
                    quantity: eurSpentForConversion,
                    date,
                    time,
                    notes: `Achat de ${formatNumber(quantity, { min: 0, max: 2 })} USDT`,
                    linkedTxId: mainTxId
                });
            };
            if (editingTx) {
                batch.update(mainTxRef, {
                    quantity, price, total: totalCost, notes: notes.trim(),
                    tags: txTags.length > 0 ? txTags : fieldValueDelete(),
                    sell: fieldValueDelete(), profit: fieldValueDelete(),
                    settlementCurrency: fieldValueDelete(),
                    sellPriceEur: fieldValueDelete(),
                    saleValueEur: fieldValueDelete(),
                    eurToDzdRateAtSale: fieldValueDelete(),
                    purchaseAmountEur: fieldValueDelete(),
                    eurToDzdRateAtPurchase: fieldValueDelete(),
                    eurPerUsdtAtPurchase: fieldValueDelete(),
                    lockedUntil: buyRestriction === 'locked_24h'
                        ? computeLockedUntil(editingTx?.timestamp ?? timestamp)
                        : fieldValueDelete(),
                    currency, clientPaymentStatus: clientPaymentStatus,
                    // Turned back to cash or Baridi, a buy EUR drops the due date it had on credit.
                    ...(mode === 'buy_eur' && clientPaymentStatus !== 'credit' && editingTx.creditDueDate ? { creditDueDate: fieldValueDelete() } : buyEurDueDate),
                    ...buyMetadata
                });
                // V19 (performance): the three searches go to the server together.
                const [qsClient, qsTreasury, qsLinkedUsdt] = await Promise.all(['dzd_client_txs', 'treasury_txs', 'usdt_txs'].map((name) => userDocRef.collection(name).where('linkedTxId', '==', editingTx.id).get()));
                qsClient.forEach(d => batch.delete(d.ref));
                qsTreasury.forEach(d => batch.delete(d.ref));
                qsLinkedUsdt.forEach(d => batch.delete(d.ref));
                createLinkedEurConversionTx();
                if (linkedClientId !== 'none') {
                    batch.set(userDocRef.collection('dzd_client_txs').doc(), {
                        clientId: linkedClientId, timestamp, date, time, montant: totalCost,
                        type: 'Règlement Reçu', notes: `Financement achat de ${formatNumber(quantity, { min: 0, max: 2 })} ${currency}`,
                        linkedTxId: editingTx.id,
                        linkRole: 'primary',
                        paymentMethod: paymentMethodOfStatus(clientPaymentStatus),
                        affectsBalance: affectsClientBalance(clientPaymentStatus),
                        ...buyEurDueDate
                    });
                }
                if (shouldLinkCashToDzdClient) {
                    batch.set(userDocRef.collection('dzd_client_txs').doc(), {
                        clientId: linkedClientDzdId, timestamp: timestamp + 1, date, time, montant: totalCost,
                        type: 'Ajustement Solde', notes: appendOriginalClientToNote(`Avance DZD liée à achat de ${formatNumber(quantity, { min: 0, max: 2 })} ${currency}`, linkedClientId),
                        linkedTxId: editingTx.id,
                        linkRole: 'dzd_receiver',
                        paymentMethod: paymentMethodOfStatus('credit'),
                        affectsBalance: true
                    });
                }
                if (buyUsdtMode !== 'with_eur' && clientPaymentStatus !== 'credit' && !shouldLinkCashToDzdClient) {
                    const source = walletOfStatus(clientPaymentStatus);
                    batch.set(userDocRef.collection('treasury_txs').doc(), {
                        timestamp, date, time, type: 'Retrait', source, amount: totalCost,
                        notes: `Achat ${formatNumber(quantity, { min: 0, max: 2 })} ${currency}`, linkedTxId: editingTx.id
                    });
                }
                // V19: the success message comes after the server has accepted the write (below).
            }
            else {
                batch.set(mainTxRef, {
                    timestamp, type: 'buy', quantity, price, total: totalCost,
                    date, time, notes: notes.trim(),
                    ...(txTags.length > 0 ? { tags: txTags } : {}),
                    ...(buyRestriction === 'locked_24h' ? { lockedUntil: computeLockedUntil(timestamp) } : {}),
                    currency, clientPaymentStatus: clientPaymentStatus,
                    ...buyEurDueDate,
                    ...buyMetadata
                });
                createLinkedEurConversionTx();
                // V12-8: paid now, received later (in one or several times): what the supplier still has to send is kept
                // apart, in the same batch, so the count does not expect it in the wallet yet.
                if (receiptPending && linkedClientId !== 'none' && buyUsdtMode !== 'with_eur' && clientPaymentStatus !== 'credit') {
                    batch.set(userDocRef.collection('deliveries').doc(), {
                        kind: 'commitment', direction: 'from_supplier', clientId: linkedClientId, currency,
                        quantity, timestamp, date, time, saleTxId: mainTxRef.id,
                    });
                }
                if (buyUsdtMode !== 'with_eur' && clientPaymentStatus !== 'credit' && !shouldLinkCashToDzdClient) {
                    const source = walletOfStatus(clientPaymentStatus);
                    batch.set(userDocRef.collection('treasury_txs').doc(), {
                        timestamp, date, time, type: 'Retrait', source, amount: totalCost,
                        notes: `Achat ${formatNumber(quantity, { min: 0, max: 2 })} ${currency}`, linkedTxId: mainTxRef.id
                    });
                }
                if (linkedClientId !== 'none') {
                    batch.set(userDocRef.collection('dzd_client_txs').doc(), {
                        clientId: linkedClientId, timestamp, date, time, montant: totalCost,
                        type: 'Règlement Reçu', notes: `Financement achat de ${formatNumber(quantity, { min: 0, max: 2 })} ${currency}`,
                        linkedTxId: mainTxRef.id,
                        linkRole: 'primary',
                        paymentMethod: paymentMethodOfStatus(clientPaymentStatus),
                        affectsBalance: affectsClientBalance(clientPaymentStatus),
                        ...buyEurDueDate
                    });
                }
                if (shouldLinkCashToDzdClient) {
                    batch.set(userDocRef.collection('dzd_client_txs').doc(), {
                        clientId: linkedClientDzdId, timestamp: timestamp + 1, date, time, montant: totalCost,
                        type: 'Ajustement Solde', notes: appendOriginalClientToNote(`Avance DZD liée à achat de ${formatNumber(quantity, { min: 0, max: 2 })} ${currency}`, linkedClientId),
                        linkedTxId: mainTxRef.id,
                        linkRole: 'dzd_receiver',
                        paymentMethod: paymentMethodOfStatus('credit'),
                        affectsBalance: true
                    });
                }
                // V19: the success message comes after the server has accepted the write (below).
            }
            if (buyUsdtMode !== 'with_eur' && clientPaymentStatus !== 'credit' && !shouldLinkCashToDzdClient) {
                const wallet = walletOfStatus(clientPaymentStatus) as 'Caisse' | 'BaridiMob'; // diagnostics only know these two; the rows carry any account
                recordTreasuryShadow({
                    operationId: `shadow:portfolio-buy:${mainTxId}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'portfolio_purchase_cash',
                    wallet,
                    amountDzd: totalCost,
                    currency: currency as PortfolioCurrency,
                }, [{ type: 'Retrait', source: wallet, amount: totalCost }]);
            }
            const portfolioWarnings = editingTx
                ? ['Legacy update replaces existing Portfolio rows; V2 uses an immutable future reversal and is not active yet.']
                : [];
            if (buyUsdtMode === 'with_eur') {
                const eurRate = parseAndEvaluate(eurDzdPrice);
                recordPortfolioShadow({
                    operationId: `shadow:portfolio-exchange-eur-to-usdt:${mainTxId}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'portfolio_exchange_eur_to_usdt',
                    fromCurrency: 'EUR',
                    toCurrency: 'USDT',
                    quantityOut: eurSpentForConversion,
                    quantityIn: quantity,
                    fromInventoryBefore: getPortfolioInventory('EUR'),
                    exchangeValueDzd: usdtFromEurCalc?.totalCostDzd || 0,
                    fromQuotedValueDzd: eurSpentForConversion * eurRate,
                    toQuotedValueDzd: quantity * price,
                }, {
                    quantityDeltas: { USDT: quantity, EUR: -eurSpentForConversion },
                    costBasisDeltasDzd: { USDT: totalCost, EUR: -getPortfolioRemovalCost('EUR', eurSpentForConversion) },
                    warnings: portfolioWarnings,
                });
            }
            else if (clientPaymentStatus === 'credit' || shouldLinkCashToDzdClient) {
                recordPortfolioShadow({
                    operationId: `shadow:portfolio-buy-credit:${mainTxId}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'portfolio_purchase_credit',
                    currency: currency as PortfolioCurrency,
                    quantity,
                    inventoryBefore: getPortfolioInventory(currency as PortfolioCurrency),
                    clientId: shouldLinkCashToDzdClient ? linkedClientDzdId : linkedClientId,
                    valueDzd: totalCost,
                }, {
                    quantityDeltas: { [currency]: quantity },
                    costBasisDeltasDzd: { [currency]: totalCost },
                    clientPayableDzd: totalCost,
                    warnings: portfolioWarnings,
                });
            }
            else {
                const wallet = walletOfStatus(clientPaymentStatus) as 'Caisse' | 'BaridiMob'; // diagnostics only know these two; the rows carry any account
                recordPortfolioShadow({
                    operationId: `shadow:portfolio-buy-cash:${mainTxId}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'portfolio_purchase_cash',
                    currency: currency as PortfolioCurrency,
                    quantity,
                    inventoryBefore: getPortfolioInventory(currency as PortfolioCurrency),
                    wallet,
                    valueDzd: totalCost,
                }, {
                    quantityDeltas: { [currency]: quantity },
                    costBasisDeltasDzd: { [currency]: totalCost },
                    cashDeltasDzd: { [wallet]: -totalCost },
                    warnings: portfolioWarnings,
                });
            }
            if (!editingTx && clientPaymentStatus === 'credit' && linkedClientId !== 'none') {
                recordClientShadow({
                    operationId: `shadow:client-credit-purchase:${mainTxId}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'client_credit_purchase',
                    amountDzd: totalCost,
                    counterparty: { kind: 'client', id: linkedClientId },
                }, { clientDeltas: { [linkedClientId]: totalCost }, clientPayableDzd: totalCost });
            }
            else if (!editingTx && shouldLinkCashToDzdClient) {
                recordClientShadow({
                    operationId: `shadow:client-buy-collector-adjustment:${mainTxId}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp + 1,
                    kind: 'client_balance_adjustment',
                    clientId: linkedClientDzdId,
                    amountDzd: totalCost,
                    positionBefore: clientPositionFromLegacyRows(clientTransactionsDzd, linkedClientDzdId, timestamp),
                    reason: 'Avance DZD liée à achat de devise',
                    counterpartAccount: 'equity.client_balance_correction',
                }, { clientDeltas: { [linkedClientDzdId]: totalCost } });
            }
            const readModelDelta = !editingTx
                ? (() => {
                    if (buyUsdtMode === 'with_eur') {
                        return mustPrepareWriterReadModelDelta('portfolio.exchange', {
                            operationId: `legacy:portfolio.exchange:${mainTxId}`,
                            effectiveAt: timestamp,
                            payload: { type: 'portfolio_exchange_eur_to_usdt', txId: mainTxId, quantity, eurSpentForConversion, totalCost },
                            affectedSummaries: ['dashboard_summary', 'portfolio_summary', 'financial_summary'],
                            portfolio: {
                                USDT: { quantityDelta: quantity, costBasisDeltaDzd: totalCost },
                                EUR: { quantityDelta: -eurSpentForConversion, costBasisDeltaDzd: -getPortfolioRemovalCost('EUR', eurSpentForConversion) },
                            },
                            recentOperation: { operationId: `legacy:portfolio.exchange:${mainTxId}`, source: 'legacy', type: 'Achat USDT / EUR', effectiveAt: timestamp },
                        });
                    }
                    if (clientPaymentStatus === 'credit' || shouldLinkCashToDzdClient) {
                        const clientId = shouldLinkCashToDzdClient ? linkedClientDzdId : linkedClientId;
                        const clientsDelta = clientBalanceTransition(clientId, totalCost, timestamp);
                        clientsDelta.activeClientsTodayDelta = activeClientTodayDelta(clientId, timestamp);
                        return mustPrepareWriterReadModelDelta('portfolio.buy-credit', {
                            operationId: `legacy:portfolio.buy-credit:${mainTxId}`,
                            effectiveAt: timestamp,
                            payload: { type: 'portfolio_buy_credit', txId: mainTxId, clientId, quantity, currency, totalCost },
                            affectedSummaries: ['dashboard_summary', 'portfolio_summary', 'clients_summary', 'financial_summary'],
                            portfolio: { [currency]: { quantityDelta: quantity, costBasisDeltaDzd: totalCost } },
                            clients: clientsDelta,
                            recentOperation: { operationId: `legacy:portfolio.buy-credit:${mainTxId}`, source: 'legacy', type: `Achat ${currency}`, effectiveAt: timestamp },
                        });
                    }
                    const wallet = walletOfStatus(clientPaymentStatus) as 'Caisse' | 'BaridiMob'; // diagnostics only know these two; the rows carry any account
                    return mustPrepareWriterReadModelDelta('portfolio.buy-cash', {
                        operationId: `legacy:portfolio.buy-cash:${mainTxId}`,
                        effectiveAt: timestamp,
                        payload: { type: 'portfolio_buy_cash', txId: mainTxId, wallet, quantity, currency, totalCost },
                        affectedSummaries: ['dashboard_summary', 'portfolio_summary', 'treasury_summary', 'financial_summary'],
                        wallets: { [wallet]: -totalCost },
                        portfolio: { [currency]: { quantityDelta: quantity, costBasisDeltaDzd: totalCost } },
                        recentOperation: { operationId: `legacy:portfolio.buy-cash:${mainTxId}`, source: 'legacy', type: `Achat ${currency}`, effectiveAt: timestamp },
                    });
                })()
                : null;
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: readModelDelta ? [readModelDelta] : [],
            });
            const soldTo = linkedClientId !== 'none' ? clientsDzd.find((c) => c.id === linkedClientId) : undefined;
            if (soldTo && offerSendToClient) offerSendToClient(editingTx ? '✅ Transaction mise à jour.' : '✅ Transaction ajoutée.', soldTo);
            else setAlert(editingTx ? '✅ Transaction mise à jour.' : '✅ Transaction ajoutée.');
            closeForm();
            if (linkedClientId !== 'none') {
                setTimeout(() => {
                    setSelectedClientId(linkedClientId);
                    setView('dzd');
                }, 100);
            }
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors de l’achat.'));
        }
        finally {
            setIsSaving(false);
        }
    };
    const executeSell = async (acknowledgedFingerprint?: string) => {
        if (!formValidation.isValid || isSaving)
            return;
        setIsSaving(true);
        try {
            const sellCurrency: PortfolioCurrency = mode === 'sell_eur' ? 'EUR' : 'USDT';
            const clientTxType = sellCurrency === 'EUR' ? 'Vente EUR' : 'Vente USDT';
            const sellAssetStats = getPortfolioAssetStats(sellCurrency);
            const isUsdtSettledInEur = sellCurrency === 'USDT' && sellSettlementCurrency === 'EUR';
            // V5-3: a new sale in dinars dated on the day it really happened. Every other sale is stamped as always.
            const nowMs = Date.now();
            const saleMoment = !editingTx && !isUsdtSettledInEur
                ? resolveSaleMoment(sellDate, sellTime, nowMs)
                : { kind: 'now' as const };
            if (saleMoment.kind === 'invalid' || saleMoment.kind === 'future') {
                setAlert(`⚠️ ${SALE_DATE_MESSAGES[saleMoment.kind]}.`);
                return;
            }
            const backdated = saleMoment.kind === 'at'
                ? planBackdatedSale({
                    transactions,
                    draft: dzdSaleDraft(sellCurrency, sellAmount, sellPrice, sellTotal, isTotalManual),
                    timestamp: saleMoment.timestamp,
                    nowMs,
                    lockedThrough: periodLockedThrough,
                })
                : null;
            if (backdated && 'reason' in backdated) {
                setAlert(`⚠️ ${SALE_DATE_MESSAGES[backdated.reason]}.`);
                return;
            }
            const datedSale = backdated && 'avgAtSale' in backdated ? backdated : null;
            // FIX-10 (Q2 reversal): preserve up to 2 decimals (see handleBuy comment).
            const quantity = roundM(parseAndEvaluate(sellAmount));
            const inputSellPrice = parseAndEvaluate(sellPrice);
            const eurToDzdRateAtSale = isUsdtSettledInEur
                ? Number(portfolioStats.eur.avgBuy || 0)
                : parseAndEvaluate(sellEurToDzdRate);
            // On a dated sale the PAM is the one of that day (what the window would have shown then).
            const avg = datedSale ? datedSale.avgAtSale : sellAssetStats.avgBuy;
            const removalCost = datedSale ? datedSale.soldCost : getPortfolioRemovalCost(sellCurrency, quantity);
            const totalInput = parseAndEvaluate(sellTotal);
            let saleValueEur = 0;
            let saleValueDzd = 0;
            let sell = inputSellPrice;
            if (isUsdtSettledInEur) {
                saleValueEur = isTotalManual && totalInput > 0 ? totalInput : quantity * inputSellPrice;
                saleValueDzd = saleValueEur * eurToDzdRateAtSale;
                sell = inputSellPrice * eurToDzdRateAtSale;
            }
            else {
                saleValueDzd = isTotalManual && totalInput > 0 ? totalInput : quantity * inputSellPrice;
                sell = inputSellPrice;
            }
            const totalRevenue = Math.round(saleValueDzd);
            const profit = Number((saleValueDzd - (avg * quantity)).toFixed(2));
            const sellWarning = operationWarning({ side: 'sell', currency: sellCurrency, quantity, price: sell, timestamp: Date.now(), clientId: linkedClientId !== 'none' ? linkedClientId : null, history: transactions, editingId: editingTx?.id });
            if (!secondPress.check(sellWarning, `sell|${sellCurrency}|${quantity}|${sell}|${linkedClientId}`, setAlert))
                return;
            const liveSnapshot = smartQuoteRef?.current;
            const validSnapshot = liveSnapshot
                && liveSnapshot.currency === sellCurrency
                && !isUsdtSettledInEur
                && (liveSnapshot.clientId ?? 'none') === linkedClientId
                ? liveSnapshot
                : null;
            const currentRiskFingerprint = validSnapshot ? pricingRiskFingerprint(validSnapshot) : '';
            const riskAcknowledged = !!validSnapshot && acknowledgedFingerprint === currentRiskFingerprint;
            if (validSnapshot?.creditRisk.requiresAcknowledgement && !riskAcknowledged) {
                setPendingCreditRisk(validSnapshot);
                return;
            }
            // The engine's suggestion is today's: it says nothing about a sale dated on another day, so none is kept.
            const pricingSnapshot = validSnapshot && !datedSale ? stripUndefinedDeep({
                ...validSnapshot,
                creditRisk: {
                    ...validSnapshot.creditRisk,
                    acknowledged: validSnapshot.creditRisk.requiresAcknowledgement ? riskAcknowledged : false,
                    ...(riskAcknowledged ? { acknowledgedAt: Date.now() } : {}),
                },
            }) : null;
            // Linked client/treasury/EUR rows are re-created on edit: keep them on the operation's own date.
            const { date, time, timestamp } = saleMoment.kind === 'at' ? saleMoment : operationStamp(editingTx);
            const shouldLinkSettlementToDzdClient = !isUsdtSettledInEur && (clientPaymentStatus === 'cash' || clientPaymentStatus === 'baridi') && linkedClientDzdId !== 'none';
            const batch = db.batch();
            const settlementMetadata: any = isUsdtSettledInEur
                ? {
                    settlementCurrency: 'EUR',
                    sellPriceEur: inputSellPrice,
                    saleValueEur,
                    eurToDzdRateAtSale
                }
                : {
                    settlementCurrency: 'DZD',
                    sellPriceEur: fieldValueDelete(),
                    saleValueEur: fieldValueDelete(),
                    eurToDzdRateAtSale: fieldValueDelete()
                };
            const settlementMetadataForCreate: any = isUsdtSettledInEur
                ? {
                    settlementCurrency: 'EUR',
                    sellPriceEur: inputSellPrice,
                    saleValueEur,
                    eurToDzdRateAtSale
                }
                : { settlementCurrency: 'DZD' };
            const createLinkedEurSettlementTx = (parentTxId: string) => {
                if (!isUsdtSettledInEur || saleValueEur <= 0 || eurToDzdRateAtSale <= 0)
                    return;
                batch.set(userDocRef.collection('usdt_txs').doc(), {
                    timestamp: timestamp + 1,
                    type: 'buy',
                    currency: 'EUR',
                    quantity: roundM(saleValueEur),
                    price: eurToDzdRateAtSale,
                    total: totalRevenue,
                    date,
                    time,
                    notes: `Encaissement EUR - Vente de ${formatNumber(quantity, { min: 0, max: 2 })} USDT`,
                    linkedTxId: parentTxId
                });
            };
            const clientSaleNote = isUsdtSettledInEur
                ? `Vente de ${formatNumber(quantity, { min: 0, max: 2 })} USDT @ ${inputSellPrice.toFixed(4)} EUR (${formatNumber(saleValueEur, { min: 0, max: 2 })} EUR x ${eurToDzdRateAtSale.toFixed(2)} DZD)`
                : `Vente de ${formatNumber(quantity, { min: 0, max: 2 })} ${sellCurrency} @ ${sell.toFixed(2)}`;
            const treasurySaleNote = isUsdtSettledInEur
                ? ''
                : `Vente ${formatNumber(quantity, { min: 0, max: 2 })} ${sellCurrency}`;
            let committedSellTxId = editingTx?.id || '';
            if (editingTx) {
                const mainSellUpdate: any = {
                    quantity, sell, total: totalRevenue, profit, notes: notes.trim(),
                    tags: txTags.length > 0 ? txTags : fieldValueDelete(),
                    price: fieldValueDelete(),
                    purchaseFundingCurrency: fieldValueDelete(),
                    purchaseAmountEur: fieldValueDelete(),
                    eurToDzdRateAtPurchase: fieldValueDelete(),
                    eurPerUsdtAtPurchase: fieldValueDelete(),
                    currency: sellCurrency, linkedClientId, clientPaymentStatus: clientPaymentStatus,
                    creditDueDate: clientPaymentStatus === 'credit' && !isUsdtSettledInEur ? creditDueDate : fieldValueDelete(),
                    ...settlementMetadata
                };
                if (pricingSnapshot) {
                    mainSellUpdate.spSnapshot = pricingSnapshot;
                    mainSellUpdate.spOpeningPrice = pricingSnapshot.openingPrice;
                    mainSellUpdate.spTargetPrice = pricingSnapshot.targetPrice;
                    mainSellUpdate.spMinPrice = pricingSnapshot.minimumAllowedPrice;
                    mainSellUpdate.spMarketStatus = pricingSnapshot.marketStatus;
                    mainSellUpdate.spSegment = pricingSnapshot.segment;
                    mainSellUpdate.spScore = pricingSnapshot.score ?? fieldValueDelete();
                }
                if (shouldLinkSettlementToDzdClient) {
                    mainSellUpdate.linkedClientDzdId = linkedClientDzdId;
                }
                else {
                    mainSellUpdate.linkedClientDzdId = fieldValueDelete();
                }
                batch.update(userDocRef.collection('usdt_txs').doc(editingTx.id), mainSellUpdate);
                // V19 (performance): the three searches go to the server together.
                const [qsClient, qsTreasury, qsLinkedUsdt] = await Promise.all(['dzd_client_txs', 'treasury_txs', 'usdt_txs'].map((name) => userDocRef.collection(name).where('linkedTxId', '==', editingTx.id).get()));
                qsClient.forEach(d => batch.delete(d.ref));
                qsTreasury.forEach(d => batch.delete(d.ref));
                qsLinkedUsdt.forEach(d => batch.delete(d.ref));
                createLinkedEurSettlementTx(editingTx.id);
                if (linkedClientId !== 'none') {
                    batch.set(userDocRef.collection('dzd_client_txs').doc(), {
                        clientId: linkedClientId, timestamp, date, time, montant: -totalRevenue,
                        type: clientTxType, notes: clientSaleNote,
                        linkedTxId: editingTx.id,
                        linkRole: 'primary',
                        paymentMethod: isUsdtSettledInEur ? paymentMethodOfStatus('cash') : paymentMethodOfStatus(clientPaymentStatus),
                        affectsBalance: isUsdtSettledInEur ? false : affectsClientBalance(clientPaymentStatus),
                        ...(clientPaymentStatus === 'credit' && !isUsdtSettledInEur ? { creditDueDate } : {}),
                    });
                }
                if (shouldLinkSettlementToDzdClient) {
                    batch.set(userDocRef.collection('dzd_client_txs').doc(), {
                        clientId: linkedClientDzdId, timestamp: timestamp + 1, date, time, montant: -totalRevenue,
                        type: 'Paiement Effectué', notes: appendOriginalClientToNote(`Paiement DZD lié à vente de ${formatNumber(quantity, { min: 0, max: 2 })} ${sellCurrency}`, linkedClientId),
                        linkedTxId: editingTx.id,
                        linkRole: 'dzd_receiver',
                        paymentMethod: paymentMethodOfStatus(clientPaymentStatus),
                        affectsBalance: true
                    });
                }
                if (!isUsdtSettledInEur && clientPaymentStatus !== 'credit' && !shouldLinkSettlementToDzdClient) {
                    const source = walletOfStatus(clientPaymentStatus);
                    batch.set(userDocRef.collection('treasury_txs').doc(), {
                        timestamp, date, time, type: 'Ajout', source, amount: totalRevenue,
                        notes: treasurySaleNote, linkedTxId: editingTx.id
                    });
                }
                // V19: the success message comes after the server has accepted the write (below).
            }
            else {
                const ref = userDocRef.collection('usdt_txs').doc();
                committedSellTxId = ref.id;
                // V12-2: sold today at today's price, delivered later (in one or several times): the promise is kept apart,
                // in the same batch, so the stock counted at the inventory includes what is still owed to the client.
                if (deliveryPending && linkedClientId !== 'none' && !isUsdtSettledInEur) { // V25-1: on credit too
                    batch.set(userDocRef.collection('deliveries').doc(), {
                        kind: 'commitment', direction: 'to_client', clientId: linkedClientId, currency: sellCurrency,
                        quantity, timestamp, date, time, saleTxId: ref.id,
                    });
                }
                const mainSellCreate: any = {
                    timestamp, type: 'sell', quantity, sell, total: totalRevenue, profit,
                    date, time, notes: notes.trim(), currency: sellCurrency,
                    ...(txTags.length > 0 ? { tags: txTags } : {}),
                    linkedClientId, clientPaymentStatus: clientPaymentStatus,
                    ...(clientPaymentStatus === 'credit' && !isUsdtSettledInEur ? { creditDueDate } : {}),
                    ...settlementMetadataForCreate
                };
                // Smart-pricing snapshot: what the engine suggested for THIS deal.
                // sell vs spTargetPrice = negotiation loss (never blocks the sale).
                if (pricingSnapshot) {
                    mainSellCreate.spSnapshot = pricingSnapshot;
                    mainSellCreate.spOpeningPrice = pricingSnapshot.openingPrice;
                    mainSellCreate.spTargetPrice = pricingSnapshot.targetPrice;
                    mainSellCreate.spMinPrice = pricingSnapshot.minimumAllowedPrice;
                    mainSellCreate.spMarketStatus = pricingSnapshot.marketStatus;
                    mainSellCreate.spSegment = pricingSnapshot.segment;
                    if (pricingSnapshot.score !== null) mainSellCreate.spScore = pricingSnapshot.score;
                }
                if (shouldLinkSettlementToDzdClient) {
                    mainSellCreate.linkedClientDzdId = linkedClientDzdId;
                }
                batch.set(ref, mainSellCreate);
                createLinkedEurSettlementTx(ref.id);
                if (!isUsdtSettledInEur && clientPaymentStatus !== 'credit' && !shouldLinkSettlementToDzdClient) {
                    const source = walletOfStatus(clientPaymentStatus);
                    batch.set(userDocRef.collection('treasury_txs').doc(), {
                        timestamp, date, time, type: 'Ajout', source, amount: totalRevenue,
                        notes: treasurySaleNote, linkedTxId: ref.id
                    });
                }
                if (linkedClientId !== 'none') {
                    batch.set(userDocRef.collection('dzd_client_txs').doc(), {
                        clientId: linkedClientId, timestamp, date, time, montant: -totalRevenue,
                        type: clientTxType, notes: clientSaleNote,
                        linkedTxId: ref.id,
                        linkRole: 'primary',
                        paymentMethod: isUsdtSettledInEur ? paymentMethodOfStatus('cash') : paymentMethodOfStatus(clientPaymentStatus),
                        affectsBalance: isUsdtSettledInEur ? false : affectsClientBalance(clientPaymentStatus),
                        ...(clientPaymentStatus === 'credit' && !isUsdtSettledInEur ? { creditDueDate } : {}),
                    });
                }
                if (shouldLinkSettlementToDzdClient) {
                    batch.set(userDocRef.collection('dzd_client_txs').doc(), {
                        clientId: linkedClientDzdId, timestamp: timestamp + 1, date, time, montant: -totalRevenue,
                        type: 'Paiement Effectué', notes: appendOriginalClientToNote(`Paiement DZD lié à vente de ${formatNumber(quantity, { min: 0, max: 2 })} ${sellCurrency}`, linkedClientId),
                        linkedTxId: ref.id,
                        linkRole: 'dzd_receiver',
                        paymentMethod: paymentMethodOfStatus(clientPaymentStatus),
                        affectsBalance: true
                    });
                }
                // V19: the success message comes after the server has accepted the write (below).
            }
            if (!isUsdtSettledInEur && clientPaymentStatus !== 'credit' && !shouldLinkSettlementToDzdClient) {
                const wallet = walletOfStatus(clientPaymentStatus) as 'Caisse' | 'BaridiMob'; // diagnostics only know these two; the rows carry any account
                recordTreasuryShadow({
                    operationId: `shadow:portfolio-sell:${editingTx?.id || `${timestamp}:${sellCurrency}`}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'portfolio_sale_cash',
                    wallet,
                    amountDzd: totalRevenue,
                    currency: sellCurrency,
                }, [{ type: 'Ajout', source: wallet, amount: totalRevenue }]);
            }
            const portfolioWarnings = editingTx
                ? ['Legacy update replaces existing Portfolio rows; V2 uses an immutable future reversal and is not active yet.']
                : [];
            if (isUsdtSettledInEur) {
                recordPortfolioShadow({
                    operationId: `shadow:portfolio-exchange-usdt-to-eur:${editingTx?.id || `${timestamp}:USDT`}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'portfolio_exchange_usdt_to_eur',
                    fromCurrency: 'USDT',
                    toCurrency: 'EUR',
                    quantityOut: quantity,
                    quantityIn: saleValueEur,
                    fromInventoryBefore: getPortfolioInventory('USDT'),
                    exchangeValueDzd: saleValueDzd,
                    fromQuotedValueDzd: quantity * sell,
                    toQuotedValueDzd: saleValueEur * eurToDzdRateAtSale,
                }, {
                    quantityDeltas: { USDT: -quantity, EUR: saleValueEur },
                    costBasisDeltasDzd: { USDT: -getPortfolioRemovalCost('USDT', quantity), EUR: totalRevenue },
                    warnings: portfolioWarnings,
                });
            }
            else if (clientPaymentStatus === 'credit' || shouldLinkSettlementToDzdClient) {
                recordPortfolioShadow({
                    operationId: `shadow:portfolio-sell-credit:${editingTx?.id || `${timestamp}:${sellCurrency}`}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'portfolio_sale_credit',
                    currency: sellCurrency,
                    quantity,
                    inventoryBefore: getPortfolioInventory(sellCurrency),
                    clientId: shouldLinkSettlementToDzdClient ? linkedClientDzdId : linkedClientId,
                    proceedsDzd: totalRevenue,
                }, {
                    quantityDeltas: { [sellCurrency]: -quantity },
                    costBasisDeltasDzd: { [sellCurrency]: -removalCost },
                    clientReceivableDzd: totalRevenue,
                    realizedTradingProfitDzd: profit,
                    warnings: portfolioWarnings,
                });
            }
            else {
                const wallet = walletOfStatus(clientPaymentStatus) as 'Caisse' | 'BaridiMob'; // diagnostics only know these two; the rows carry any account
                recordPortfolioShadow({
                    operationId: `shadow:portfolio-sell-cash:${editingTx?.id || `${timestamp}:${sellCurrency}`}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'portfolio_sale_cash',
                    currency: sellCurrency,
                    quantity,
                    inventoryBefore: getPortfolioInventory(sellCurrency),
                    wallet,
                    proceedsDzd: totalRevenue,
                }, {
                    quantityDeltas: { [sellCurrency]: -quantity },
                    costBasisDeltasDzd: { [sellCurrency]: -removalCost },
                    cashDeltasDzd: { [wallet]: totalRevenue },
                    realizedTradingProfitDzd: profit,
                    warnings: portfolioWarnings,
                });
            }
            if (!editingTx && !isUsdtSettledInEur && (clientPaymentStatus === 'credit' || shouldLinkSettlementToDzdClient)) {
                const clientId = shouldLinkSettlementToDzdClient ? linkedClientDzdId : linkedClientId;
                if (clientId !== 'none') {
                    recordClientShadow({
                        operationId: `shadow:client-credit-sale:${editingTx?.id || `${timestamp}:${sellCurrency}`}`,
                        actorUid: userDocRef.id,
                        effectiveAt: timestamp,
                        kind: 'client_credit_sale',
                        clientId,
                        amountDzd: totalRevenue,
                        positionBefore: clientPositionFromLegacyRows(clientTransactionsDzd, clientId, timestamp),
                        revenueAccount: 'income.portfolio_sale',
                    }, { clientDeltas: { [clientId]: -totalRevenue } });
                }
            }
            const readModelDelta = !editingTx
                ? (() => {
                    const portfolioDelta = {
                        [sellCurrency]: {
                            quantityDelta: -quantity,
                            costBasisDeltaDzd: -removalCost,
                            realizedProfitDeltaDzd: profit,
                            soldQuantityDelta: quantity,
                        },
                    };
                    if (isUsdtSettledInEur) {
                        return mustPrepareWriterReadModelDelta('portfolio.exchange', {
                            operationId: `legacy:portfolio.exchange:${committedSellTxId}:usdt-to-eur`,
                            effectiveAt: timestamp,
                            payload: { type: 'portfolio_exchange_usdt_to_eur', quantity, saleValueEur, saleValueDzd },
                            affectedSummaries: ['dashboard_summary', 'portfolio_summary', 'financial_summary'],
                            portfolio: {
                                USDT: { quantityDelta: -quantity, costBasisDeltaDzd: -getPortfolioRemovalCost('USDT', quantity) },
                                EUR: { quantityDelta: saleValueEur, costBasisDeltaDzd: totalRevenue },
                            },
                            recentOperation: { operationId: `legacy:portfolio.exchange:${committedSellTxId}:usdt-to-eur`, source: 'legacy', type: 'Vente USDT / EUR', effectiveAt: timestamp },
                        });
                    }
                    const readModelSellTx: Tx = {
                        id: committedSellTxId,
                        timestamp,
                        type: 'sell',
                        quantity,
                        sell,
                        total: totalRevenue,
                        profit,
                        date,
                        time,
                        notes: notes.trim(),
                        currency: sellCurrency,
                        linkedClientId,
                        clientPaymentStatus,
                        settlementCurrency: 'DZD',
                        ...(clientPaymentStatus === 'credit' ? { creditDueDate } : {}),
                        ...(shouldLinkSettlementToDzdClient ? { linkedClientDzdId } : {}),
                    };
                    const sellEconomics = derivePortfolioSellReadModelEconomics({
                        transactions,
                        sellTx: readModelSellTx,
                        fallbackProfitDzd: profit,
                        fallbackCostBasisDzd: removalCost,
                        nowMs: timestamp,
                    });
                    portfolioDelta[sellCurrency].costBasisDeltaDzd = -sellEconomics.soldCostDzd;
                    portfolioDelta[sellCurrency].realizedProfitDeltaDzd = sellEconomics.realizedProfitDzd;
                    const realizedProfit = sellEconomics.realizedProfitDzd;
                    const allocation = allocateProfitDeltaAtTimestamp({
                        investors,
                        investorTransactions,
                        treasuryTransactions,
                        personalExpenses,
                        managerFeePercentage,
                        managerFeeHistory,
                        projectProfitDzd: realizedProfit,
                        timestamp,
                    });
                    if (clientPaymentStatus === 'credit' || shouldLinkSettlementToDzdClient) {
                        const clientId = shouldLinkSettlementToDzdClient ? linkedClientDzdId : linkedClientId;
                        // A dated sale lands on a balance that already holds everything recorded since: start from today's balance.
                        const clientsDelta = clientBalanceTransition(clientId, -totalRevenue, datedSale ? nowMs : timestamp);
                        clientsDelta.activeClientsTodayDelta = new Date(timestamp).toDateString() === new Date(nowMs).toDateString() ? activeClientTodayDelta(clientId, timestamp) : 0;
                        return mustPrepareWriterReadModelDelta('portfolio.sell-credit', {
                            operationId: `legacy:portfolio.sell-credit:${committedSellTxId}`,
                            effectiveAt: timestamp,
                            payload: { type: 'portfolio_sell_credit', clientId, quantity, sellCurrency, totalRevenue, storedProfit: profit, realizedProfit, allocation },
                            affectedSummaries: ['dashboard_summary', 'portfolio_summary', 'clients_summary', 'investors_summary', 'financial_summary'],
                            portfolio: portfolioDelta,
                            clients: clientsDelta,
                            investors: {
                                externalInvestorProfitsDelta: allocation.externalInvestorProfitsDeltaDzd,
                                investorLiabilityDelta: allocation.investorLiabilityDeltaDzd,
                                managerTradingOwnerProfitDelta: allocation.managerProfitDeltaDzd,
                                managerActualOwnerCapitalDelta: allocation.managerProfitDeltaDzd,
                                globalNetProfitDelta: allocation.projectProfitDzd,
                            },
                            dashboardDaily: periodProfitDeltas(timestamp, realizedProfit, allocation.managerProfitDeltaDzd, sellCurrency, quantity),
                            recentOperation: { operationId: `legacy:portfolio.sell-credit:${committedSellTxId}`, source: 'legacy', type: `Vente ${sellCurrency}`, effectiveAt: timestamp },
                        });
                    }
                    const wallet = walletOfStatus(clientPaymentStatus) as 'Caisse' | 'BaridiMob'; // diagnostics only know these two; the rows carry any account
                    return mustPrepareWriterReadModelDelta('portfolio.sell-cash', {
                        operationId: `legacy:portfolio.sell-cash:${committedSellTxId}`,
                        effectiveAt: timestamp,
                        payload: { type: 'portfolio_sell_cash', wallet, quantity, sellCurrency, totalRevenue, storedProfit: profit, realizedProfit, allocation },
                        affectedSummaries: ['dashboard_summary', 'portfolio_summary', 'treasury_summary', 'investors_summary', 'financial_summary'],
                        wallets: { [wallet]: totalRevenue },
                        portfolio: portfolioDelta,
                        investors: {
                            externalInvestorProfitsDelta: allocation.externalInvestorProfitsDeltaDzd,
                            investorLiabilityDelta: allocation.investorLiabilityDeltaDzd,
                            managerTradingOwnerProfitDelta: allocation.managerProfitDeltaDzd,
                            managerActualOwnerCapitalDelta: allocation.managerProfitDeltaDzd,
                            globalNetProfitDelta: allocation.projectProfitDzd,
                        },
                        dashboardDaily: periodProfitDeltas(timestamp, realizedProfit, allocation.managerProfitDeltaDzd, sellCurrency, quantity),
                        recentOperation: { operationId: `legacy:portfolio.sell-cash:${committedSellTxId}`, source: 'legacy', type: `Vente ${sellCurrency}`, effectiveAt: timestamp },
                    });
                })()
                : null;
            // V13-7: written with the stock lock: if another tab sold meanwhile, nothing is written.
            try {
                await commitLegacyWithReadModelDeltas({
                    userDocRef,
                    batch,
                    deltas: readModelDelta ? [readModelDelta] : [],
                    stockLock: { db, expected: currentStockLockSeq(stockLockSeq) },
                });
            }
            catch (error) {
                if (error instanceof StockChangedError) {
                    setAlert(`⚠️ ${STOCK_CHANGED_MESSAGE}`);
                    return;
                }
                throw error;
            }
            const soldTo = linkedClientId !== 'none' ? clientsDzd.find((c) => c.id === linkedClientId) : undefined;
            if (soldTo && offerSendToClient) offerSendToClient(editingTx ? '✅ Transaction mise à jour.' : '✅ Transaction ajoutée.', soldTo);
            else setAlert(editingTx ? '✅ Transaction mise à jour.' : '✅ Transaction ajoutée.');
            closeForm();
            if (linkedClientId !== 'none') {
                setTimeout(() => {
                    setSelectedClientId(linkedClientId);
                    setView('dzd');
                }, 100);
            }
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors de la vente.'));
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleSell = () => executeSell();
    const confirmCreditRisk = async () => {
        const fingerprint = pendingCreditRisk ? pricingRiskFingerprint(pendingCreditRisk) : undefined;
        setPendingCreditRisk(null);
        await executeSell(fingerprint);
    };
    const cancelCreditRisk = () => setPendingCreditRisk(null);
    const handleDeleteTx = async (txId: string, type: 'usdt_tx' | 'client_tx' | 'treasury_tx' | 'asset_tx') => {
        if (type === 'usdt_tx' && changeCreatesNegativeStock(transactions, withoutOperation(transactions, txId))) {
            setAlert(`❌ ${NEGATIVE_STOCK_MESSAGE}`);
            return;
        }
        setIsSaving(true);
        try {
            const result = await applyTransactionDelete(txId, type, userDocRef);
            if (result.success)
                announceDelete(result, setAlert, notifyWithUndo);
            else
                setAlert(`❌ ${result.error || 'Erreur lors de la suppression.'}`);
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors de la suppression.'));
        }
        finally {
            setIsSaving(false);
        }
    };
    const [txToDelete, setTxToDelete] = useState<Tx | TreasuryTx | null>(null);
    const {
        isTransferModalOpen, setIsTransferModalOpen, transferAmount, setTransferAmount, transferFromClientId, setTransferFromClientId,
        transferToClientId, setTransferToClientId, transferNotes, setTransferNotes, transferDate, setTransferDate, transferTime,
        setTransferTime, editingTransferTx, transferFromBalance, transferToBalance, closeTransferModal, openTransferModal,
        handleSaveTransferWithEditing,
    } = useClientTransfers({
        clientTransactionsDzd, clientsDzd, isSaving, offerSendToClient, setAlert, setIsSaving, userDocRef,
    });
    const handleConfirmDeleteTx = async () => {
        if (!txToDelete)
            return;
        if ((txToDelete as any).currency) {
            const parentUsdtId = (txToDelete as any).linkedTxId;
            await handleDeleteTx(parentUsdtId || txToDelete.id, 'usdt_tx');
        }
        else {
            await handleDeleteTx(txToDelete.id, 'treasury_tx');
        }
        setTxToDelete(null);
    };
    const handleApplyLock24hToRecentBuys = async () => {
        const nowMs = Date.now();
        const oneDayMs = 24 * 60 * 60 * 1000;
        const twoDaysMs = 48 * 60 * 60 * 1000;
        const toUpdate = transactions.filter(tx =>
            tx.type === 'buy' &&
            tx.currency === 'USDT' &&
            !tx.lockedUntil &&
            (nowMs - tx.timestamp) <= twoDaysMs
        );
        if (toUpdate.length === 0) {
            setAlert('ℹ️ Aucune transaction récente à verrouiller.');
            return;
        }
        if (isSaving) return;
        setIsSaving(true);
        try {
            const batch = db.batch();
            for (const tx of toUpdate) {
                batch.update(userDocRef.collection('usdt_txs').doc(tx.id), {
                    lockedUntil: tx.timestamp + oneDayMs
                });
            }
            await batch.commit();
            setAlert(`✅ ${toUpdate.length} achat(s) marqué(s) comme bloqués 24h.`);
        } catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors du verrouillage.'));
        } finally {
            setIsSaving(false);
        }
    };
    return {
        isSaving, setIsSaving, mode, setMode, editingTx, setEditingTx, isTotalManual, setIsTotalManual,
        buyUsdtAmount, setBuyUsdtAmount, buyUsdtPrice, setBuyUsdtPrice, buyUsdtTotal, setBuyUsdtTotal,
        buyEurAmount, setBuyEurAmount, buyEurPrice, setBuyEurPrice, buyEurTotal, setBuyEurTotal,
        sellAmount, setSellAmount, sellPrice, setSellPrice, sellTotal, setSellTotal,
        sellSettlementCurrency, setSellSettlementCurrency, sellEurToDzdRate, setSellEurToDzdRate,
        sellDate, setSellDate, deliveryPending, setDeliveryPending, receiptPending, setReceiptPending, sellTime, setSellTime, saleDatePlan,
        buyRestriction, setBuyRestriction,
        realPurchaseTime, setRealPurchaseTime,
        buyUsdtMode, setBuyUsdtMode, buyEurForUsdtAmount, setBuyEurForUsdtAmount,
        eurDzdPrice, setEurDzdPrice, eurUsdtRate, setEurUsdtRate,
        linkedClientId, setLinkedClientId, linkedClientDzdId, setLinkedClientDzdId,
        clientPaymentStatus: paymentStatusChosen ? clientPaymentStatus : null, setClientPaymentStatus: choosePaymentStatus, setPaymentStatusChosen,
        creditDueDate, setCreditDueDate, pendingCreditRisk, confirmCreditRisk, cancelCreditRisk,
        notes, setNotes, txTags, setTxTags, profitPercent, setProfitPercent,
        isAdjustmentModalOpen, setIsAdjustmentModalOpen, adjustmentTab, setAdjustmentTab,
        adjustmentTabChosen, setAdjustmentTabChosen, adjustmentAssetChosen, setAdjustmentAssetChosen,
        adjustmentAsset, setAdjustmentAsset, adjustmentAmount, setAdjustmentAmount,
        adjustmentPrice, setAdjustmentPrice, adjustmentNote, setAdjustmentNote,
        adjustmentClientId, setAdjustmentClientId, adjustmentReason, setAdjustmentReason, editingTreasuryTx, setEditingTreasuryTx,
        usdtFromEurCalc, formValidation, openForm, closeForm, handleBuy, handleSell,
        handleGlobalAdjustment, handleDeleteTx, openAdjustmentModal,
        isDeliveryExpenseModalOpen, setIsDeliveryExpenseModalOpen,
        deliveryExpenseAmount, setDeliveryExpenseAmount,
        deliveryExpenseMethod: deliveryExpenseWalletChosen ? deliveryExpenseMethod : null, setDeliveryExpenseMethod: chooseDeliveryExpenseMethod,
        deliveryExpenseDate, setDeliveryExpenseDate,
        deliveryExpenseNote, setDeliveryExpenseNote, deliveryExpensePayee, setDeliveryExpensePayee, editingDeliveryExpense, openEditDeliveryExpense,
        deliveryExpensePreview,
        openDeliveryExpenseModal, closeDeliveryExpenseModal, handleSaveDeliveryExpense,
        txToDelete, setTxToDelete, handleConfirmDeleteTx,
        isTransferModalOpen, setIsTransferModalOpen, transferAmount, setTransferAmount,
        transferFromClientId, setTransferFromClientId, transferToClientId, setTransferToClientId,
        transferNotes, setTransferNotes, transferDate, setTransferDate, transferTime, setTransferTime,
        editingTransferTx, openTransferModal, closeTransferModal, handleSaveTransfer: handleSaveTransferWithEditing,
        transferFromBalance, transferToBalance,
        handleApplyLock24hToRecentBuys
    };
}
