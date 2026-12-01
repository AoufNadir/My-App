import { cashAccount, cashBalanceOf } from '../accounts/cashAccounts';
import { saveErrorAlert } from '../utils/stockLock';
import { EXTRA_CURRENCY_CODES, isTradeCurrency } from '../currency/tradeCurrencies';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createSecondPress, expenseWarning, type PastExpense } from '../services/preSaveGuard';
import { db, fieldValueDelete, type FirestoreDocumentReference } from '../firebase';
import { Investor, InvestorTransaction, PortfolioStats, TreasuryTx } from '../types';
import { now, parseAndEvaluate } from '../utils';
import { roundM } from '../utils/money';
import { evaluatePersonalAdvanceReconciliation } from '../utils/personalExpenses';
import { recordTreasuryLegacyDeletionShadow, recordTreasuryShadow } from '../accounting/treasuryShadowDiagnostics';
import { recordPortfolioShadow } from '../accounting/portfolioShadowDiagnostics';
import { inventoryFromLegacyPortfolioStats } from '../accounting/portfolioShadowLegacyAdapter';
import { recordInvestorShadow } from '../accounting/investorShadowDiagnostics';
import {
    computeProjectExpensePreview,
    getWalletCurrency,
    isAssetWallet,
    isLegacyAssetWallet,
    assetWalletStats,
    getWalletRateToDzd,
    isCashWallet,
    type FinancialWallet,
} from '../utils/digitalServiceAccounting';
import { mustPrepareWriterReadModelDelta } from '../readModels/preparedWriterDeltas';
import { commitLegacyWithReadModelDeltas } from '../readModels/productionSummaryWriter';
import type { ReadModelDelta } from '../readModels/readModelDeltas';

type PersonalExpenseInvestorLink = {
    id: string;
    exists: boolean;
    amount: number;
};

type PersonalExpenseInvestorLinks = {
    profit: PersonalExpenseInvestorLink;
    capital: PersonalExpenseInvestorLink;
};

const emptyPersonalExpenseInvestorLink = (): PersonalExpenseInvestorLink => ({
    id: '',
    exists: false,
    amount: 0,
});

const emptyPersonalExpenseInvestorLinks = (): PersonalExpenseInvestorLinks => ({
    profit: emptyPersonalExpenseInvestorLink(),
    capital: emptyPersonalExpenseInvestorLink(),
});

export function useInvestorHandlers(userDocRef: FirestoreDocumentReference, derivedInvestors: any[], treasuryStats: {
    caisse: number;
    baridi: number;
}, portfolioStats: PortfolioStats, setAlert: (msg: string) => void, personalExpenseHistory: readonly PastExpense[] = []) {
    const [isSaving, setIsSaving] = useState(false);
    // V17-2: a second press saves an unusual personal expense (the first one only says why).
    const secondPress = useRef(createSecondPress()).current;
    // Modal & form state
    const [isInvestorModalOpen, setIsInvestorModalOpen] = useState(false);
    const [editingInvestor, setEditingInvestor] = useState<Investor | null>(null);
    const [investorToDelete, setInvestorToDelete] = useState<Investor | null>(null);
    const [investorName, setInvestorName] = useState('');
    const [investorInitialCapital, setInvestorInitialCapital] = useState('0');
    const [investorNotes, setInvestorNotes] = useState('');
    const [isManager, setIsManager] = useState(false);
    const [investorEmail, setInvestorEmail] = useState('');
    const [investorPhone, setInvestorPhone] = useState('');
    // M3: payment source for the opening capital. 'none' keeps the legacy
    // behavior (treat as opening equity, no cash movement). Caisse/BaridiMob
    // adds a matching treasury_tx so totalCapital reflects the cash inflow.
    const [investorInitialCapitalSource, setInvestorInitialCapitalSource] = useState<string>(''); // 'none', 'Caisse', 'BaridiMob' or another dinar account (V15-2c) // V14-5: no source chosen in advance (rule 11)
    // Transaction state
    const [isInvestorTxModalOpen, setIsInvestorTxModalOpen] = useState(false);
    const [investorTxAmount, setInvestorTxAmount] = useState('');
    const [investorTxType, setInvestorTxType] = useState<'deposit_capital' | 'withdraw_profit' | 'withdraw_capital' | 'reinvest_profit'>('deposit_capital');
    const [investorTxNotes, setInvestorTxNotes] = useState('');
    const [investorTxPaymentSource, setInvestorTxPaymentSource] = useState<string>(''); // V15-2c: any dinar account; V14-5: no wallet chosen in advance (rule 11)
    const [investorTxToDelete, setInvestorTxToDelete] = useState<InvestorTransaction | null>(null);
    // Reinvest state
    const [isReinvestModalOpen, setIsReinvestModalOpen] = useState(false);
    const [reinvestInput, setReinvestInput] = useState('');
    const [selectedInvestorId, setSelectedInvestorId] = useState('');
    // Personal withdrawal state (manager only — daily personal expense)
    const [isPersonalWithdrawalModalOpen, setIsPersonalWithdrawalModalOpen] = useState(false);
    const [personalWithdrawalAmount, setPersonalWithdrawalAmount] = useState('');
    const [personalWithdrawalMethod, setPersonalWithdrawalMethodState] = useState<FinancialWallet>('Caisse');
    // V13-5: the wallet is never chosen for the owner: none until he presses one (rule 11). An edited expense keeps its own.
    const [personalWithdrawalWalletChosen, setPersonalWithdrawalWalletChosen] = useState(false);
    const setPersonalWithdrawalMethod = useCallback((wallet: FinancialWallet) => {
        setPersonalWithdrawalWalletChosen(true);
        setPersonalWithdrawalMethodState(wallet);
    }, []);
    const [personalWithdrawalDate, setPersonalWithdrawalDate] = useState<string>('');
    const [personalWithdrawalNote, setPersonalWithdrawalNote] = useState('');
    const [personalWithdrawalMode, setPersonalWithdrawalMode] = useState<'' | 'expense' | 'advance'>(''); // rule 11: neither chosen in advance
    const [editingPersonalExpenseTx, setEditingPersonalExpenseTx] = useState<TreasuryTx | null>(null);
    const [personalExpenseToDelete, setPersonalExpenseToDelete] = useState<TreasuryTx | null>(null);
    const personalWithdrawalRates = useMemo(() => ({
        usdtPma: Number(portfolioStats.usdt.avgBuy || 0),
        eurPma: Number(portfolioStats.eur.avgBuy || 0),
        rmbPma: Number(portfolioStats.rmb?.avgBuy || 0),
        pmaByCurrency: Object.fromEntries(EXTRA_CURRENCY_CODES.map((code) => [code, Number((portfolioStats as Record<string, any>)[code.toLowerCase()]?.avgBuy || 0)])),
    }), [portfolioStats]);
    const personalWithdrawalPreview = useMemo(() => {
        const amount = parseAndEvaluate(personalWithdrawalAmount);
        if (!Number.isFinite(amount) || !personalWithdrawalWalletChosen) return null;
        return computeProjectExpensePreview({
            wallet: personalWithdrawalMethod,
            amount,
            rates: personalWithdrawalRates,
        });
    }, [personalWithdrawalAmount, personalWithdrawalMethod, personalWithdrawalRates, personalWithdrawalWalletChosen]);
    const openPersonalWithdrawalModal = () => {
        setEditingPersonalExpenseTx(null);
        setPersonalWithdrawalAmount('');
        setPersonalWithdrawalMethodState('Caisse');
        setPersonalWithdrawalWalletChosen(false);
        setPersonalWithdrawalDate('');
        setPersonalWithdrawalNote('');
        setPersonalWithdrawalMode('');
        setIsPersonalWithdrawalModalOpen(true);
    };
    const closePersonalWithdrawalModal = () => {
        setIsPersonalWithdrawalModalOpen(false);
        setEditingPersonalExpenseTx(null);
    };
    // Reconcile advance state
    const [isReconcileAdvanceModalOpen, setIsReconcileAdvanceModalOpen] = useState(false);
    const [reconcileAdvanceTx, setReconcileAdvanceTx] = useState<TreasuryTx | null>(null);
    const [reconcileActualAmount, setReconcileActualAmount] = useState('');
    const [reconcileSpentDescription, setReconcileSpentDescription] = useState('');
    const openReconcileAdvanceModal = (advanceTx: TreasuryTx) => {
        setReconcileAdvanceTx(advanceTx);
        setReconcileActualAmount('');
        setReconcileSpentDescription(advanceTx.spentDescription || '');
        setIsReconcileAdvanceModalOpen(true);
    };
    const closeReconcileAdvanceModal = () => {
        setIsReconcileAdvanceModalOpen(false);
        setReconcileAdvanceTx(null);
        setReconcileActualAmount('');
        setReconcileSpentDescription('');
    };
    const managerInvestor = derivedInvestors.find((inv) => inv.isManager === true) || null;
    const managerAvailableProfit = Number(managerInvestor?.availableProfit || 0);
    const managerCapitalInvested = Number(managerInvestor?.capitalInvested || 0);
    const computePersonalExpenseFunding = (amountDzd: number, currentProfitCredit = 0, currentCapitalCredit = 0) => {
        const availableProfit = Math.max(0, managerAvailableProfit + currentProfitCredit);
        const availableCapital = Math.max(0, managerCapitalInvested + currentCapitalCredit);
        const profitAmount = roundM(Math.min(amountDzd, availableProfit));
        const capitalAmount = roundM(Math.max(0, amountDzd - profitAmount));
        return {
            profitAmount,
            capitalAmount,
            availableProfit,
            availableCapital,
        };
    };
    const toDateInput = (timestamp?: number) => {
        if (!timestamp)
            return '';
        const d = new Date(timestamp);
        if (Number.isNaN(d.getTime()))
            return '';
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const resolvePersonalExpenseInvestorTxs = async (tx: TreasuryTx): Promise<PersonalExpenseInvestorLinks> => {
        const docs = new Map<string, InvestorTransaction & { id: string }>();
        const addDoc = (id: string, data?: InvestorTransaction) => {
            if (!id || !data) return;
            docs.set(id, { ...data, id });
        };
        if (tx.linkedInvestorTxId) {
            const snap = await userDocRef.collection('investor_transactions').doc(tx.linkedInvestorTxId).get();
            if (snap.exists) {
                addDoc(tx.linkedInvestorTxId, snap.data() as InvestorTransaction);
            }
        }
        if (tx.linkedCapitalInvestorTxId) {
            const snap = await userDocRef.collection('investor_transactions').doc(tx.linkedCapitalInvestorTxId).get();
            if (snap.exists) {
                addDoc(tx.linkedCapitalInvestorTxId, snap.data() as InvestorTransaction);
            }
        }
        if (tx.id) {
            const snap = await userDocRef.collection('investor_transactions')
                .where('linkedTreasuryTxId', '==', tx.id)
                .get();
            snap.docs.forEach((doc) => addDoc(doc.id, doc.data() as InvestorTransaction));
        }
        const rows = Array.from(docs.values());
        const profitRow = rows.find((row) => row.type === 'withdraw_profit');
        const capitalRow = rows.find((row) => row.type === 'withdraw_capital');
        return {
            profit: profitRow
                ? { id: profitRow.id, exists: true, amount: Number(profitRow.amount || 0) }
                : emptyPersonalExpenseInvestorLink(),
            capital: capitalRow
                ? { id: capitalRow.id, exists: true, amount: Number(capitalRow.amount || 0) }
                : emptyPersonalExpenseInvestorLink(),
        };
    };
    const writePersonalExpenseInvestorFunding = (batch: any, options: {
        links: PersonalExpenseInvestorLinks;
        treasuryId: string;
        managerId: string;
        source: FinancialWallet;
        date: string;
        time: string;
        timestamp: number;
        note: string;
        profitAmount: number;
        capitalAmount: number;
        forceProfitRow?: boolean;
    }) => {
        const {
            links,
            treasuryId,
            managerId,
            source,
            date,
            time,
            timestamp,
            note,
            profitAmount,
            capitalAmount,
            forceProfitRow = false,
        } = options;
        let linkedInvestorTxId = '';
        let linkedCapitalInvestorTxId = '';
        if (profitAmount > 0.005 || forceProfitRow) {
            const profitRef = links.profit.exists && links.profit.id
                ? userDocRef.collection('investor_transactions').doc(links.profit.id)
                : userDocRef.collection('investor_transactions').doc();
            linkedInvestorTxId = profitRef.id;
            const profitPayload = {
                investorId: managerId,
                type: 'withdraw_profit',
                origin: 'personal_expense',
                amount: profitAmount,
                paymentSource: source,
                linkedTreasuryTxId: treasuryId,
                date,
                time,
                timestamp,
                notes: note,
            };
            if (links.profit.exists) {
                batch.update(profitRef, profitPayload);
            }
            else {
                batch.set(profitRef, profitPayload);
            }
        }
        else if (links.profit.exists && links.profit.id) {
            batch.delete(userDocRef.collection('investor_transactions').doc(links.profit.id));
        }

        if (capitalAmount > 0.005) {
            const capitalRef = links.capital.exists && links.capital.id
                ? userDocRef.collection('investor_transactions').doc(links.capital.id)
                : userDocRef.collection('investor_transactions').doc();
            linkedCapitalInvestorTxId = capitalRef.id;
            const capitalPayload = {
                investorId: managerId,
                type: 'withdraw_capital',
                origin: 'personal_expense',
                amount: capitalAmount,
                paymentSource: source,
                linkedTreasuryTxId: treasuryId,
                date,
                time,
                timestamp,
                notes: `${note} (capital)`,
            };
            if (links.capital.exists) {
                batch.update(capitalRef, capitalPayload);
            }
            else {
                batch.set(capitalRef, capitalPayload);
            }
        }
        else if (links.capital.exists && links.capital.id) {
            batch.delete(userDocRef.collection('investor_transactions').doc(links.capital.id));
        }
        return { linkedInvestorTxId, linkedCapitalInvestorTxId };
    };
    const findPersonalAdvanceReturnDocs = async (tx: TreasuryTx) => {
        const docs = new Map<string, any>();
        if (tx.linkedReturnTxId) {
            const snap = await userDocRef.collection('treasury_txs').doc(tx.linkedReturnTxId).get();
            if (snap.exists)
                docs.set(tx.linkedReturnTxId, snap.ref);
        }
        if (tx.id) {
            const snap = await userDocRef.collection('treasury_txs')
                .where('linkedTreasuryTxId', '==', tx.id)
                .where('origin', '==', 'personal_expense_return')
                .get();
            snap.docs.forEach((doc) => docs.set(doc.id, doc.ref));
        }
        return Array.from(docs.entries()).map(([id, ref]) => ({ id, ref }));
    };
    const resolvePersonalExpenseWallet = (tx?: TreasuryTx | null): FinancialWallet => {
        const wallet = tx?.expenseWallet || tx?.source || 'Caisse';
        return isTradeCurrency(wallet) || wallet === 'BaridiMob' ? wallet as FinancialWallet : 'Caisse';
    };
    const walletDeltaFor = (wallet: FinancialWallet, dzdDelta: number) => (
        isCashWallet(wallet) ? { [wallet]: dzdDelta } : undefined
    );
    const portfolioDeltaFor = (wallet: FinancialWallet, quantityDelta: number, costBasisDeltaDzd: number) => (
        isLegacyAssetWallet(wallet) ? { [wallet]: { quantityDelta, costBasisDeltaDzd } } : undefined
    );
    const getWalletAvailableBalance = (wallet: FinancialWallet): number => {
        if (isCashWallet(wallet)) return cashBalanceOf(treasuryStats, wallet); // V15-2c: any dinar account
        if (isAssetWallet(wallet)) return assetWalletStats(portfolioStats, wallet).available;
        return 0;
    };
    const getSourceAmountFromPersonalExpense = (tx?: TreasuryTx | null): number => Number(tx?.originalAmount ?? tx?.amount ?? 0);
    const deleteLinkedPersonalExpensePortfolioDocs = async (batch: ReturnType<typeof db.batch>, txId: string) => {
        const [direct, legacy] = await Promise.all([
            userDocRef.collection('usdt_txs').where('linkedPersonalExpenseTxId', '==', txId).get(),
            userDocRef.collection('usdt_txs').where('linkedTxId', '==', txId).get(),
        ]);
        const seen = new Set<string>();
        direct.forEach((doc) => {
            seen.add(doc.id);
            batch.delete(doc.ref);
        });
        legacy.forEach((doc) => {
            if (seen.has(doc.id)) return;
            const data = doc.data() as any;
            if (data.origin === 'personal_expense' || data.origin === 'personal_expense_return') {
                batch.delete(doc.ref);
            }
        });
    };
    const buildPersonalWithdrawalStamp = (dateInput: string, editingTx?: TreasuryTx | null) => {
        if (dateInput) {
            const [y, m, d] = dateInput.split('-').map(Number);
            if (y && m && d) {
                const selectedDateInput = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                if (editingTx && toDateInput(editingTx.timestamp) === selectedDateInput) {
                    return {
                        timestamp: editingTx.timestamp,
                        date: editingTx.date,
                        time: editingTx.time
                    };
                }
                const picked = new Date();
                const isToday = picked.getFullYear() === y && picked.getMonth() + 1 === m && picked.getDate() === d;
                if (isToday) {
                    return now();
                }
                const customDate = new Date(y, m - 1, d, 12, 0, 0);
                return {
                    timestamp: customDate.getTime(),
                    date: customDate.toLocaleDateString('fr-FR'),
                    time: customDate.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
                };
            }
        }
        return now();
    };
    const openEditPersonalExpense = (tx: TreasuryTx) => {
        if (tx.advanceState === 'settled') {
            const advanceAmount = getSourceAmountFromPersonalExpense(tx);
            const rate = Number(tx.conversionRateToDzd || 1);
            const settledAmountSource = rate > 0 ? Number(tx.settledAmount || 0) / rate : Number(tx.settledAmount || 0);
            const returnedAmount = Math.max(0, advanceAmount - settledAmountSource);
            setReconcileAdvanceTx(tx);
            setReconcileActualAmount(String(returnedAmount));
            setIsReconcileAdvanceModalOpen(true);
            return;
        }
        setEditingPersonalExpenseTx(tx);
        setPersonalWithdrawalAmount(String(getSourceAmountFromPersonalExpense(tx)));
        setPersonalWithdrawalMethod(resolvePersonalExpenseWallet(tx));
        setPersonalWithdrawalDate(toDateInput(tx.timestamp));
        setPersonalWithdrawalNote(tx.notes || '');
        setPersonalWithdrawalMode(tx.advanceState === 'pending' ? 'advance' : 'expense');
        setIsPersonalWithdrawalModalOpen(true);
    };
    const handleSavePersonalWithdrawal = async () => {
        if (!personalWithdrawalMode) {
            setAlert('⚠️ Choisissez : dépense ou avance.');
            return;
        }
        if (!personalWithdrawalWalletChosen) {
            setAlert('⚠️ Choisissez le portefeuille.');
            return;
        }
        const amountNum = roundM(parseAndEvaluate(personalWithdrawalAmount));
        if (isNaN(amountNum) || amountNum <= 0) {
            setAlert('⚠️ Montant invalide.');
            return;
        }
        if (!managerInvestor) {
            setAlert('⚠️ Aucun gérant défini. Désignez un investisseur comme gérant.');
            return;
        }
        if (isAssetWallet(personalWithdrawalMethod)) {
            const rate = getWalletRateToDzd(personalWithdrawalMethod, personalWithdrawalRates);
            if (rate <= 0) {
                setAlert(`⚠️ PMA ${personalWithdrawalMethod} indisponible.`);
                return;
            }
        }
        const preview = computeProjectExpensePreview({
            wallet: personalWithdrawalMethod,
            amount: amountNum,
            rates: personalWithdrawalRates,
        });
        const epsilon = 0.005;
        const isAdvance = personalWithdrawalMode === 'advance';
        const currentProfitCredit = editingPersonalExpenseTx && editingPersonalExpenseTx.advanceState !== 'pending'
            ? Number(editingPersonalExpenseTx.profitAmountDzd ?? editingPersonalExpenseTx.settledAmount ?? editingPersonalExpenseTx.amount ?? 0)
            : 0;
        const currentCapitalCredit = editingPersonalExpenseTx && editingPersonalExpenseTx.advanceState !== 'pending'
            ? Number(editingPersonalExpenseTx.capitalAmountDzd ?? 0)
            : 0;
        const validationFunding = isAdvance
            ? { profitAmount: 0, capitalAmount: 0, availableProfit: 0, availableCapital: managerCapitalInvested }
            : computePersonalExpenseFunding(preview.amountDzd, currentProfitCredit, currentCapitalCredit);
        if (!isAdvance && validationFunding.capitalAmount > validationFunding.availableCapital + epsilon) {
            setAlert('⚠️ Montant dépasse le capital disponible.');
            return;
        }
        const currentSourceCredit = resolvePersonalExpenseWallet(editingPersonalExpenseTx) === personalWithdrawalMethod
            ? getSourceAmountFromPersonalExpense(editingPersonalExpenseTx)
            : 0;
        const availableBalance = getWalletAvailableBalance(personalWithdrawalMethod) + currentSourceCredit;
        if (amountNum > availableBalance + epsilon) {
            setAlert(`⚠️ Solde ${personalWithdrawalMethod} insuffisant.`);
            return;
        }
        const personalWarn = expenseWarning({ origin: 'personal_expense', amount: Number(preview.amountDzd) || amountNum, timestamp: Date.now(), history: personalExpenseHistory, editingId: editingPersonalExpenseTx?.id });
        if (!secondPress.check(personalWarn, `personal|${amountNum}|${personalWithdrawalMethod}|${personalWithdrawalMode}`, setAlert))
            return;
        if (isSaving)
            return;
        setIsSaving(true);
        try {
            const { timestamp, date: dateStr, time: timeStr } = buildPersonalWithdrawalStamp(personalWithdrawalDate, editingPersonalExpenseTx);
            const trimmedNote = personalWithdrawalNote.trim();
            const batch = db.batch();
            const treasuryRef = editingPersonalExpenseTx?.id
                ? userDocRef.collection('treasury_txs').doc(editingPersonalExpenseTx.id)
                : userDocRef.collection('treasury_txs').doc();
            const linkedInvestors = editingPersonalExpenseTx
                ? await resolvePersonalExpenseInvestorTxs(editingPersonalExpenseTx)
                : emptyPersonalExpenseInvestorLinks();
            const funding = isAdvance
                ? { profitAmount: 0, capitalAmount: 0 }
                : computePersonalExpenseFunding(preview.amountDzd, linkedInvestors.profit.amount, linkedInvestors.capital.amount);
            if (!isAdvance && funding.capitalAmount > managerCapitalInvested + linkedInvestors.capital.amount + epsilon) {
                setAlert('⚠️ Montant dépasse le capital disponible.');
                return;
            }
            const investorNote = trimmedNote
                ? `${isAdvance ? 'Avance perso' : 'Dépense perso'}: ${trimmedNote}`
                : (isAdvance ? 'Avance personnelle' : 'Dépense personnelle');
            const fundingLinks = writePersonalExpenseInvestorFunding(batch, {
                links: linkedInvestors,
                treasuryId: treasuryRef.id,
                managerId: managerInvestor.id,
                source: personalWithdrawalMethod,
                date: dateStr,
                time: timeStr,
                timestamp,
                note: investorNote,
                profitAmount: funding.profitAmount,
                capitalAmount: funding.capitalAmount,
                forceProfitRow: isAdvance,
            });
            const treasuryPayload: any = {
                timestamp,
                date: dateStr,
                time: timeStr,
                type: 'Retrait',
                ...(isCashWallet(personalWithdrawalMethod) ? { source: personalWithdrawalMethod } : {}),
                amount: preview.amountDzd,
                notes: trimmedNote || (isAdvance ? 'Avance personnelle' : 'Dépense personnelle'),
                origin: 'personal_expense',
                trackingPhase: editingPersonalExpenseTx?.trackingPhase || 'current',
                expenseWallet: personalWithdrawalMethod,
                expenseCurrency: preview.currency,
                originalAmount: amountNum,
                conversionRateToDzd: preview.rateToDzd,
                amountDzd: preview.amountDzd,
                profitAmountDzd: funding.profitAmount,
                capitalAmountDzd: funding.capitalAmount,
                // V12-13: when it was typed (a new expense only): an expense typed days after it happened is counted as late.
                ...(editingPersonalExpenseTx ? {} : { recordedAt: Date.now() }),
            };
            if (fundingLinks.linkedInvestorTxId) {
                treasuryPayload.linkedInvestorTxId = fundingLinks.linkedInvestorTxId;
            }
            else if (editingPersonalExpenseTx) {
                treasuryPayload.linkedInvestorTxId = fieldValueDelete();
            }
            if (fundingLinks.linkedCapitalInvestorTxId) {
                treasuryPayload.linkedCapitalInvestorTxId = fundingLinks.linkedCapitalInvestorTxId;
            }
            else if (editingPersonalExpenseTx) {
                treasuryPayload.linkedCapitalInvestorTxId = fieldValueDelete();
            }
            if (isAdvance) {
                treasuryPayload.advanceState = 'pending';
                if (editingPersonalExpenseTx) {
                    treasuryPayload.settledAmount = fieldValueDelete();
                    treasuryPayload.linkedReturnTxId = fieldValueDelete();
                }
            }
            else if (editingPersonalExpenseTx) {
                treasuryPayload.advanceState = fieldValueDelete();
                treasuryPayload.settledAmount = fieldValueDelete();
                treasuryPayload.linkedReturnTxId = fieldValueDelete();
            }
            if (editingPersonalExpenseTx?.id) {
                await deleteLinkedPersonalExpensePortfolioDocs(batch, editingPersonalExpenseTx.id);
            }
            if (editingPersonalExpenseTx) {
                batch.update(treasuryRef, treasuryPayload);
            }
            else {
                batch.set(treasuryRef, treasuryPayload);
            }
            if (isAssetWallet(personalWithdrawalMethod)) {
                batch.set(userDocRef.collection('usdt_txs').doc(), {
                    timestamp,
                    date: dateStr,
                    time: timeStr,
                    type: 'Retrait Manuel',
                    currency: personalWithdrawalMethod,
                    quantity: amountNum,
                    price: preview.rateToDzd,
                    total: preview.amountDzd,
                    notes: trimmedNote || (isAdvance ? 'Avance personnelle' : 'Dépense personnelle'),
                    linkedTxId: treasuryRef.id,
                    linkedPersonalExpenseTxId: treasuryRef.id,
                    origin: 'personal_expense',
                });
            }
            if (isCashWallet(personalWithdrawalMethod)) {
                recordTreasuryShadow({
                    operationId: `shadow:personal-withdrawal:${treasuryRef.id}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: isAdvance ? 'personal_advance_cash' : 'personal_expense_cash',
                    wallet: personalWithdrawalMethod,
                    amountDzd: preview.amountDzd,
                    investorId: managerInvestor.id,
                }, [{ type: 'Retrait', source: personalWithdrawalMethod, amount: preview.amountDzd }]);
            }
            else if (isLegacyAssetWallet(personalWithdrawalMethod)) {
                const currency = personalWithdrawalMethod;
                recordPortfolioShadow({
                    operationId: `shadow:personal-withdrawal-asset:${treasuryRef.id}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: isAdvance ? 'portfolio_personal_advance_asset' : 'portfolio_personal_expense_asset',
                    currency,
                    quantity: amountNum,
                    inventoryBefore: inventoryFromLegacyPortfolioStats(portfolioStats, currency),
                }, {
                    quantityDeltas: { [currency]: -amountNum },
                    costBasisDeltasDzd: { [currency]: -roundM(Number((currency === 'USDT' ? portfolioStats.usdt.avgBuy : portfolioStats.eur.avgBuy) || 0) * amountNum) },
                    ...(editingPersonalExpenseTx ? { warnings: ['Legacy update replaces existing Portfolio rows; V2 immutable reversal is prepared only.'] } : {}),
                });
            }
            if (isAdvance) {
                recordInvestorShadow({
                    operationId: `shadow:investor-personal-withdrawal:${treasuryRef.id}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'personal_advance',
                    investorId: managerInvestor.id,
                    isManager: true,
                    amountDzd: preview.amountDzd,
                    wallet: personalWithdrawalMethod as never,
                }, {
                    managerAdvanceDzd: preview.amountDzd,
                    cashDeltasDzd: isCashWallet(personalWithdrawalMethod) ? { [personalWithdrawalMethod]: -preview.amountDzd } : {},
                });
            }
            else {
                recordInvestorShadow({
                    operationId: `shadow:investor-personal-withdrawal:${treasuryRef.id}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'personal_expense',
                    investorId: managerInvestor.id,
                    isManager: true,
                    amountDzd: preview.amountDzd,
                    profitAmountDzd: funding.profitAmount,
                    capitalAmountDzd: funding.capitalAmount,
                    wallet: personalWithdrawalMethod as never,
                }, {
                    personalExpenseProfitDzd: funding.profitAmount,
                    personalExpenseCapitalDzd: funding.capitalAmount,
                    profitDueDeltasDzd: { [managerInvestor.id]: -funding.profitAmount },
                    capitalDeltasDzd: { [managerInvestor.id]: -funding.capitalAmount },
                    cashDeltasDzd: isCashWallet(personalWithdrawalMethod) ? { [personalWithdrawalMethod]: -preview.amountDzd } : {},
                    ...(editingPersonalExpenseTx ? { warnings: ['Legacy edit replaces prior rows; V2 immutable reversal is prepared only.'] } : {}),
                });
            }
            const readModelDelta = !editingPersonalExpenseTx
                ? mustPrepareWriterReadModelDelta('investors.personal-expenses', {
                    operationId: `legacy:investors.personal-expenses:${treasuryRef.id}`,
                    effectiveAt: timestamp,
                    payload: {
                        type: isAdvance ? 'manager_personal_advance' : 'manager_personal_expense',
                        treasuryTxId: treasuryRef.id,
                        wallet: personalWithdrawalMethod,
                        originalAmount: amountNum,
                        amountDzd: preview.amountDzd,
                        profitAmount: funding.profitAmount,
                        capitalAmount: funding.capitalAmount,
                    },
                    affectedSummaries: ['dashboard_summary', 'investors_summary', 'treasury_summary', 'portfolio_summary', 'financial_summary'],
                    wallets: walletDeltaFor(personalWithdrawalMethod, -preview.amountDzd),
                    portfolio: portfolioDeltaFor(
                        personalWithdrawalMethod,
                        -amountNum,
                        -roundM(Number((personalWithdrawalMethod === 'USDT' ? portfolioStats.usdt.avgBuy : portfolioStats.eur.avgBuy) || 0) * amountNum),
                    ),
                    managerPendingAdvancesDelta: isAdvance ? preview.amountDzd : 0,
                    investors: isAdvance ? {} : {
                        managerPersonalExpensesDelta: preview.amountDzd,
                        managerPersonalExpensesFundedByCapitalDelta: funding.capitalAmount,
                        managerActualOwnerCapitalDelta: -preview.amountDzd,
                    },
                    recentOperation: {
                        operationId: `legacy:investors.personal-expenses:${treasuryRef.id}`,
                        source: 'legacy',
                        type: isAdvance ? 'Avance personnelle' : 'Dépense personnelle',
                        effectiveAt: timestamp,
                    },
                })
                : null;
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: readModelDelta ? [readModelDelta] : [],
            });
            setAlert(editingPersonalExpenseTx
                ? '✅ Dépense mise à jour.'
                : (isAdvance
                    ? "✅ Avance enregistrée — elle ne sera déduite du profit qu'à la régularisation."
                    : funding.capitalAmount > 0.005
                        ? `✅ Dépense personnelle enregistrée — ${funding.capitalAmount.toFixed(0)} DZD déduit du capital.`
                        : '✅ Dépense personnelle enregistrée.'));
            setIsPersonalWithdrawalModalOpen(false);
            setEditingPersonalExpenseTx(null);
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors de l’enregistrement.'));
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleReconcilePersonalAdvance = async () => {
        if (!reconcileAdvanceTx || !reconcileAdvanceTx.id) {
            setAlert('⚠️ Avance introuvable.');
            return;
        }
        const advanceWallet = resolvePersonalExpenseWallet(reconcileAdvanceTx);
        const fallbackRate = getWalletRateToDzd(advanceWallet, personalWithdrawalRates);
        const rateToDzd = Number(reconcileAdvanceTx.conversionRateToDzd || fallbackRate || 0);
        if (rateToDzd <= 0) {
            setAlert(`⚠️ PMA ${advanceWallet} indisponible.`);
            return;
        }
        const advanceAmount = getSourceAmountFromPersonalExpense(reconcileAdvanceTx);
        const advanceCurrency = getWalletCurrency(advanceWallet);
        const reconciliation = evaluatePersonalAdvanceReconciliation(reconcileActualAmount, advanceAmount);
        if (!reconciliation.isValid) {
            if (reconciliation.error === 'exceeds') {
                setAlert(`⚠️ Le montant retourné ne peut pas dépasser l'avance (${advanceAmount} ${advanceCurrency}).`);
            }
            else if (reconciliation.error === 'negative') {
                setAlert('⚠️ Le montant retourné doit être positif ou zéro.');
            }
            else {
                setAlert('⚠️ Montant invalide.');
            }
            return;
        }
        const actualSpent = reconciliation.actualSpent;
        const returnAmount = reconciliation.returnAmount;
        const actualSpentDzd = roundM(actualSpent * rateToDzd);
        const returnAmountDzd = roundM(returnAmount * rateToDzd);
        const spentDescription = reconcileSpentDescription.trim();
        if (!managerInvestor) {
            setAlert('⚠️ Aucun gérant défini. Désignez un investisseur comme gérant.');
            return;
        }
        if (isSaving)
            return;
        setIsSaving(true);
        try {
            const { date, time, timestamp } = now();
            const batch = db.batch();
            const originalAdvanceRef = userDocRef.collection('treasury_txs').doc(reconcileAdvanceTx.id);
            const linkedInvestors = await resolvePersonalExpenseInvestorTxs(reconcileAdvanceTx);
            const funding = computePersonalExpenseFunding(actualSpentDzd, linkedInvestors.profit.amount, linkedInvestors.capital.amount);
            if (funding.capitalAmount > funding.availableCapital + 0.005) {
                setAlert('⚠️ Montant dépasse le capital disponible.');
                return;
            }
            const investorNote = spentDescription
                ? `Dépense perso: ${spentDescription}`
                : reconcileAdvanceTx.notes
                    ? `Dépense perso: ${reconcileAdvanceTx.notes}`
                    : 'Dépense personnelle';
            const fundingLinks = writePersonalExpenseInvestorFunding(batch, {
                links: linkedInvestors,
                treasuryId: reconcileAdvanceTx.id,
                managerId: managerInvestor.id,
                source: advanceWallet,
                date: reconcileAdvanceTx.date,
                time: reconcileAdvanceTx.time,
                timestamp: reconcileAdvanceTx.timestamp,
                note: investorNote,
                profitAmount: funding.profitAmount,
                capitalAmount: funding.capitalAmount,
            });
            const returnDocs = await findPersonalAdvanceReturnDocs(reconcileAdvanceTx);
            const primaryReturnDoc = returnDocs[0] || null;
            const advanceUpdatePayload: any = {
                advanceState: 'settled',
                settledAmount: actualSpentDzd,
                profitAmountDzd: funding.profitAmount,
                capitalAmountDzd: funding.capitalAmount,
            };
            if (fundingLinks.linkedInvestorTxId) {
                advanceUpdatePayload.linkedInvestorTxId = fundingLinks.linkedInvestorTxId;
            }
            else {
                advanceUpdatePayload.linkedInvestorTxId = fieldValueDelete();
            }
            if (fundingLinks.linkedCapitalInvestorTxId) {
                advanceUpdatePayload.linkedCapitalInvestorTxId = fundingLinks.linkedCapitalInvestorTxId;
            }
            else {
                advanceUpdatePayload.linkedCapitalInvestorTxId = fieldValueDelete();
            }
            if (spentDescription) {
                advanceUpdatePayload.spentDescription = spentDescription;
            }
            else {
                advanceUpdatePayload.spentDescription = fieldValueDelete();
            }
            if (returnAmount > 0.005) {
                const returnPayload: any = {
                    timestamp,
                    date,
                    time,
                    type: 'Ajout',
                    ...(isCashWallet(advanceWallet) ? { source: advanceWallet } : {}),
                    amount: returnAmountDzd,
                    notes: `Régularisation avance · Retour ${advanceWallet}`,
                    linkedTreasuryTxId: reconcileAdvanceTx.id,
                    origin: 'personal_expense_return',
                    expenseWallet: advanceWallet,
                    expenseCurrency: advanceCurrency,
                    originalAmount: returnAmount,
                    conversionRateToDzd: rateToDzd,
                    amountDzd: returnAmountDzd,
                };
                if (fundingLinks.linkedInvestorTxId) {
                    returnPayload.linkedInvestorTxId = fundingLinks.linkedInvestorTxId;
                }
                let returnTxId = '';
                if (primaryReturnDoc) {
                    await deleteLinkedPersonalExpensePortfolioDocs(batch, primaryReturnDoc.id);
                    const { timestamp: _timestamp, date: _date, time: _time, ...returnUpdatePayload } = returnPayload;
                    batch.update(primaryReturnDoc.ref, returnUpdatePayload);
                    advanceUpdatePayload.linkedReturnTxId = primaryReturnDoc.id;
                    returnTxId = primaryReturnDoc.id;
                }
                else {
                    const returnTxRef = userDocRef.collection('treasury_txs').doc();
                    batch.set(returnTxRef, returnPayload);
                    advanceUpdatePayload.linkedReturnTxId = returnTxRef.id;
                    returnTxId = returnTxRef.id;
                }
                if (isAssetWallet(advanceWallet)) {
                    batch.set(userDocRef.collection('usdt_txs').doc(), {
                        timestamp,
                        date,
                        time,
                        type: 'Ajout Manuel',
                        currency: advanceWallet,
                        quantity: returnAmount,
                        price: rateToDzd,
                        total: returnAmountDzd,
                        notes: `Régularisation avance · Retour ${advanceWallet}`,
                        linkedTxId: returnTxId,
                        linkedTreasuryTxId: reconcileAdvanceTx.id,
                        linkedPersonalExpenseTxId: returnTxId,
                        origin: 'personal_expense_return',
                    });
                }
                for (const doc of returnDocs.slice(1)) {
                    await deleteLinkedPersonalExpensePortfolioDocs(batch, doc.id);
                    batch.delete(doc.ref);
                }
            }
            else {
                advanceUpdatePayload.linkedReturnTxId = fieldValueDelete();
                for (const doc of returnDocs) {
                    await deleteLinkedPersonalExpensePortfolioDocs(batch, doc.id);
                    batch.delete(doc.ref);
                }
            }
            batch.update(originalAdvanceRef, advanceUpdatePayload);
            if (returnAmount > 0.005 && isCashWallet(advanceWallet)) {
                recordTreasuryShadow({
                    operationId: `shadow:personal-return:${reconcileAdvanceTx.id}:${timestamp}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'personal_advance_return_cash',
                    wallet: advanceWallet,
                    amountDzd: returnAmountDzd,
                    investorId: managerInvestor.id,
                }, [{ type: 'Ajout', source: advanceWallet, amount: returnAmountDzd }]);
            }
            else if (returnAmount > 0.005 && isLegacyAssetWallet(advanceWallet)) {
                const currency = advanceWallet;
                recordPortfolioShadow({
                    operationId: `shadow:personal-return-asset:${reconcileAdvanceTx.id}:${timestamp}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'portfolio_personal_advance_return_asset',
                    currency,
                    quantity: returnAmount,
                    inventoryBefore: inventoryFromLegacyPortfolioStats(portfolioStats, currency),
                    valueDzd: returnAmountDzd,
                }, {
                    quantityDeltas: { [currency]: returnAmount },
                    costBasisDeltasDzd: { [currency]: returnAmountDzd },
                });
            }
            recordInvestorShadow({
                operationId: `shadow:investor-advance-reconcile:${reconcileAdvanceTx.id}:${timestamp}`,
                actorUid: userDocRef.id,
                effectiveAt: timestamp,
                kind: 'personal_advance_reconcile',
                investorId: managerInvestor.id,
                isManager: true,
                advanceAmountDzd: roundM(advanceAmount * rateToDzd),
                returnedAmountDzd: returnAmountDzd,
                profitAmountDzd: funding.profitAmount,
                capitalAmountDzd: funding.capitalAmount,
                wallet: advanceWallet as 'Caisse' | 'BaridiMob' | 'USDT' | 'EUR',
            }, {
                managerAdvanceDzd: -roundM(advanceAmount * rateToDzd),
                personalExpenseProfitDzd: funding.profitAmount,
                personalExpenseCapitalDzd: funding.capitalAmount,
                profitDueDeltasDzd: { [managerInvestor.id]: -funding.profitAmount },
                capitalDeltasDzd: { [managerInvestor.id]: -funding.capitalAmount },
                cashDeltasDzd: isCashWallet(advanceWallet) ? { [advanceWallet]: returnAmountDzd } : {},
                ...(returnDocs.length > 1 ? { warnings: ['Legacy has duplicate advance-return rows; V2 keeps one immutable reconciliation.'] } : {}),
            });
            const advanceAmountDzd = roundM(advanceAmount * rateToDzd);
            const readModelDelta = mustPrepareWriterReadModelDelta('investors.personal-expenses', {
                operationId: `legacy:investors.personal-advance-reconcile:${reconcileAdvanceTx.id}:${timestamp}`,
                effectiveAt: timestamp,
                payload: {
                    type: 'manager_personal_advance_reconcile',
                    treasuryTxId: reconcileAdvanceTx.id,
                    wallet: advanceWallet,
                    advanceAmountDzd,
                    returnedAmountDzd: returnAmountDzd,
                    spentAmountDzd: actualSpentDzd,
                    profitAmount: funding.profitAmount,
                    capitalAmount: funding.capitalAmount,
                },
                affectedSummaries: ['dashboard_summary', 'investors_summary', 'treasury_summary', 'portfolio_summary', 'financial_summary'],
                wallets: walletDeltaFor(advanceWallet, returnAmountDzd),
                portfolio: portfolioDeltaFor(advanceWallet, returnAmount, returnAmountDzd),
                managerPendingAdvancesDelta: -advanceAmountDzd,
                investors: {
                    managerPersonalExpensesDelta: actualSpentDzd,
                    managerPersonalExpensesFundedByCapitalDelta: funding.capitalAmount,
                    managerActualOwnerCapitalDelta: -actualSpentDzd,
                },
                recentOperation: {
                    operationId: `legacy:investors.personal-advance-reconcile:${reconcileAdvanceTx.id}:${timestamp}`,
                    source: 'legacy',
                    type: 'Régularisation avance',
                    effectiveAt: timestamp,
                },
            });
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: [readModelDelta],
            });
            setAlert(returnAmount > 0.005
                ? `✅ Avance régularisée — ${returnAmount.toFixed(2)} ${advanceCurrency} retourné à ${advanceWallet}.`
                : funding.capitalAmount > 0.005
                    ? `✅ Avance régularisée — ${funding.capitalAmount.toFixed(0)} DZD déduit du capital.`
                    : '✅ Avance régularisée.');
            closeReconcileAdvanceModal();
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors de la régularisation.'));
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleDeletePersonalExpense = async () => {
        if (!personalExpenseToDelete?.id)
            return;
        if (isSaving)
            return;
        setIsSaving(true);
        try {
            const batch = db.batch();
            const tx = personalExpenseToDelete;
            recordTreasuryLegacyDeletionShadow({
                operationId: `shadow:personal-expense-delete:${tx.id}`,
                actorUid: userDocRef.id,
                effectiveAt: Date.now(),
                row: tx,
            });
            batch.delete(userDocRef.collection('treasury_txs').doc(tx.id));
            await deleteLinkedPersonalExpensePortfolioDocs(batch, tx.id);
            const linkedInvestors = await resolvePersonalExpenseInvestorTxs(tx);
            const linkedInvestorIds = new Set([linkedInvestors.profit.id, linkedInvestors.capital.id].filter(Boolean));
            for (const investorTxId of linkedInvestorIds) {
                batch.delete(userDocRef.collection('investor_transactions').doc(investorTxId));
            }
            const returnDocs = await findPersonalAdvanceReturnDocs(tx);
            for (const doc of returnDocs) {
                await deleteLinkedPersonalExpensePortfolioDocs(batch, doc.id);
                batch.delete(doc.ref);
            }
            await commitLegacyWithReadModelDeltas({ userDocRef, batch, deltas: [] });
            setAlert('✅ Dépense supprimée.');
            setPersonalExpenseToDelete(null);
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors de la suppression.'));
        }
        finally {
            setIsSaving(false);
        }
    };
    const openInvestorModal = (investor: Investor | null = null) => {
        setEditingInvestor(investor);
        if (investor) {
            setInvestorName(investor.name);
            setInvestorInitialCapital(investor.initialCapital.toString());
            setInvestorNotes(investor.notes || '');
            setIsManager(investor.isManager || false);
            setInvestorEmail(investor.email || '');
            setInvestorPhone(investor.phone || '');
        }
        else {
            setInvestorName('');
            setInvestorInitialCapital('0');
            setInvestorNotes('');
            setIsManager(false);
            setInvestorEmail('');
            setInvestorPhone('');
            setInvestorInitialCapitalSource('');
        }
        setIsInvestorModalOpen(true);
    };
    const closeInvestorModal = () => {
        setIsInvestorModalOpen(false);
        setEditingInvestor(null);
    };
    const handleSaveInvestor = async () => {
        const capital = parseAndEvaluate(investorInitialCapital);
        if (!investorName.trim()) {
            setAlert('⚠️ Nom de l’investisseur invalide.');
            return;
        }
        if (isNaN(capital) || capital < 0) {
            setAlert('⚠️ Capital initial invalide.');
            return;
        }
        if (!editingInvestor && capital > 0 && !investorInitialCapitalSource) {
            setAlert('⚠️ Choisissez le portefeuille.');
            return;
        }
        if (isManager) {
            const existingActiveManager = derivedInvestors.find((investor) => investor.isManager === true
                && investor.isActive !== false
                && investor.id !== editingInvestor?.id);
            if (existingActiveManager) {
                setAlert(`⚠️ Un seul gérant actif est autorisé. Gérant actuel : ${existingActiveManager.name}.`);
                return;
            }
        }
        setIsSaving(true);
        try {
            const batch = db.batch();
            let readModelDelta: ReadModelDelta | null = null;
            if (editingInvestor) {
                const updatePayload: any = {
                    name: investorName.trim(),
                    notes: investorNotes.trim(),
                    isManager,
                    email: investorEmail.trim(),
                    phone: investorPhone.trim(),
                    linkedClientId: fieldValueDelete()
                };
                batch.update(userDocRef.collection('investors').doc(editingInvestor.id), updatePayload);
                setAlert('✅ Investisseur mis à jour.');
            }
            else {
                const ref = userDocRef.collection('investors').doc();
                const data: Investor = {
                    id: ref.id,
                    name: investorName.trim(),
                    entryDate: new Date().toISOString(),
                    capitalInvested: capital,
                    initialCapital: capital,
                    sharePercentage: 0,
                    totalProfit: 0,
                    withdrawnProfit: 0,
                    availableProfit: 0,
                    isActive: true,
                    notes: investorNotes.trim(),
                    isManager,
                    email: investorEmail.trim(),
                    phone: investorPhone.trim()
                };
                batch.set(ref, data);
                if (capital > 0) {
                    const { date: depositDate, time: depositTime, timestamp: depositTs } = now();
                    const investorTxRef = userDocRef.collection('investor_transactions').doc();
                    const investorTxPayload: any = {
                        investorId: ref.id,
                        type: 'deposit_capital',
                        amount: capital,
                        date: depositDate,
                        time: depositTime,
                        timestamp: depositTs,
                        origin: 'initial_capital',
                        notes: 'Capital Initial'
                    };
                    // M3: when the user picks Caisse/BaridiMob the cash actually moved
                    // into the project — record it in treasury so totalCapital reflects
                    // the inflow. 'none' keeps the legacy opening-equity semantics.
                    if (investorInitialCapitalSource !== 'none') {
                        const treasuryRef = userDocRef.collection('treasury_txs').doc();
                        investorTxPayload.paymentSource = investorInitialCapitalSource;
                        investorTxPayload.linkedTreasuryTxId = treasuryRef.id;
                        batch.set(treasuryRef, {
                            timestamp: depositTs,
                            date: depositDate,
                            time: depositTime,
                            type: 'Ajout',
                            source: investorInitialCapitalSource,
                            amount: capital,
                            notes: `Capital initial: ${investorName.trim()}`,
                            linkedInvestorTxId: investorTxRef.id,
                            origin: 'investor_capital_deposit'
                        });
                        recordTreasuryShadow({
                            operationId: `shadow:investor-initial-capital:${investorTxRef.id}`,
                            actorUid: userDocRef.id,
                            effectiveAt: depositTs,
                            kind: 'investor_capital_deposit_cash',
                            wallet: investorInitialCapitalSource as never,
                            amountDzd: capital,
                            investorId: ref.id,
                        }, [{ type: 'Ajout', source: investorInitialCapitalSource as never, amount: capital }]);
                    }
                    recordInvestorShadow({
                        operationId: `shadow:investor-initial-capital:${investorTxRef.id}`,
                        actorUid: userDocRef.id,
                        effectiveAt: depositTs,
                        kind: 'investor_initial_capital',
                        investorId: ref.id,
                        isManager,
                        amountDzd: capital,
                        wallet: investorInitialCapitalSource as never,
                    }, {
                        capitalDeltasDzd: { [ref.id]: capital },
                        cashDeltasDzd: investorInitialCapitalSource === 'none' ? {} : { [investorInitialCapitalSource]: capital },
                    });
                    batch.set(investorTxRef, investorTxPayload);
                    readModelDelta = mustPrepareWriterReadModelDelta('investors.capital', {
                        operationId: `legacy:investors.capital:${investorTxRef.id}`,
                        effectiveAt: depositTs,
                        payload: {
                            type: 'investor_initial_capital',
                            investorId: ref.id,
                            amount: capital,
                            isManager,
                            paymentSource: investorInitialCapitalSource,
                        },
                        affectedSummaries: ['dashboard_summary', 'investors_summary', 'treasury_summary', 'financial_summary'],
                        wallets: investorInitialCapitalSource === 'none' ? undefined : { [investorInitialCapitalSource]: capital },
                        investors: {
                            investorCountDelta: 1,
                            externalInvestorCapitalDelta: isManager ? 0 : capital,
                            externalInvestorProfitsDelta: 0,
                            investorLiabilityDelta: isManager ? 0 : capital,
                            managerActualOwnerCapitalDelta: isManager && investorInitialCapitalSource !== 'none' ? capital : 0,
                        },
                        recentOperation: {
                            operationId: `legacy:investors.capital:${investorTxRef.id}`,
                            source: 'legacy',
                            type: 'Capital investisseur',
                            effectiveAt: depositTs,
                        },
                    });
                }
                else {
                    readModelDelta = mustPrepareWriterReadModelDelta('investors.capital', {
                        operationId: `legacy:investors.capital:${ref.id}:create-zero`,
                        effectiveAt: Date.now(),
                        payload: { type: 'investor_create_zero_capital', investorId: ref.id, isManager },
                        affectedSummaries: ['dashboard_summary', 'investors_summary', 'treasury_summary', 'financial_summary'],
                        investors: { investorCountDelta: 1 },
                        recentOperation: {
                            operationId: `legacy:investors.capital:${ref.id}:create-zero`,
                            source: 'legacy',
                            type: 'Investisseur',
                            effectiveAt: Date.now(),
                        },
                    });
                }
                setAlert('✅ Investisseur ajouté.');
            }
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: readModelDelta ? [readModelDelta] : [],
            });
            closeInvestorModal();
            return true;
        }
        catch (e) {
            setAlert(saveErrorAlert(e, '❌ Erreur lors de l’enregistrement.'));
            return false;
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleSaveInvestorTx = async () => {
        const amount = parseAndEvaluate(investorTxAmount);
        if (!selectedInvestorId || isNaN(amount) || amount <= 0) {
            setAlert('⚠️ Données de transaction invalides.');
            return;
        }
        const selectedInvestor = derivedInvestors.find((investor) => investor.id === selectedInvestorId);
        if (!selectedInvestor) {
            setAlert('⚠️ Investisseur introuvable.');
            return;
        }
        if (!investorTxPaymentSource) {
            setAlert('⚠️ Choisissez le portefeuille.');
            return;
        }
        if (investorTxType === 'withdraw_profit') {
            const availableProfit = Number(selectedInvestor.availableProfit || 0);
            const sourceBalance = cashBalanceOf(treasuryStats, investorTxPaymentSource);
            if (amount > availableProfit + 0.005) {
                setAlert('⚠️ Montant dépasse le profit disponible.');
                return;
            }
            if (amount > sourceBalance + 0.005) {
                setAlert(`⚠️ Solde ${investorTxPaymentSource === 'Caisse' || investorTxPaymentSource === 'BaridiMob' ? investorTxPaymentSource : cashAccount(investorTxPaymentSource).name} insuffisant.`);
                return;
            }
        }
        // Retrait de capital: valider que la trésorerie et le capital sont suffisants.
        if (investorTxType === 'withdraw_capital') {
            const capitalInvested = Number(selectedInvestor.capitalInvested || 0);
            const availableProfit = Number(selectedInvestor.availableProfit || 0);
            const sourceBalance = cashBalanceOf(treasuryStats, investorTxPaymentSource);
            if (amount > capitalInvested + 0.005) {
                setAlert('⚠️ Montant dépasse le capital investi.');
                return;
            }
            // M1: an investor whose accumulated profit went negative (e.g. delivery
            // expense burden exceeded their share) cannot withdraw capital without
            // first reconciling that debt — otherwise the project loses money.
            if (availableProfit < -0.005) {
                setAlert(`⚠️ Cet investisseur a un profit négatif (${availableProfit.toFixed(2)} DZD). Régularisez avant le retrait de capital.`);
                return;
            }
            if (amount > sourceBalance + 0.005) {
                setAlert(`⚠️ Solde ${investorTxPaymentSource === 'Caisse' || investorTxPaymentSource === 'BaridiMob' ? investorTxPaymentSource : cashAccount(investorTxPaymentSource).name} insuffisant.`);
                return;
            }
        }
        if (isSaving)
            return;
        setIsSaving(true);
        try {
            const { date, time, timestamp } = now();
            const batch = db.batch();
            const txRef = userDocRef.collection('investor_transactions').doc();
            const investorTxPayload: any = {
                investorId: selectedInvestorId,
                type: investorTxType,
                amount,
                notes: investorTxNotes.trim(),
                date,
                time,
                timestamp
            };
            if (investorTxType === 'withdraw_profit') {
                investorTxPayload.origin = 'profit_withdrawal';
                const treasuryRef = userDocRef.collection('treasury_txs').doc();
                investorTxPayload.paymentSource = investorTxPaymentSource;
                investorTxPayload.linkedTreasuryTxId = treasuryRef.id;
                batch.set(treasuryRef, {
                    timestamp,
                    date,
                    time,
                    type: 'Retrait',
                    source: investorTxPaymentSource,
                    amount,
                    notes: `Retrait profit investisseur: ${selectedInvestor.name}${investorTxNotes.trim() ? ` - ${investorTxNotes.trim()}` : ''}`,
                    linkedInvestorTxId: txRef.id,
                    origin: 'investor_profit_withdrawal'
                });
            }
            // Retrait de capital investisseur: crée un Retrait de trésorerie correspondant
            // afin que Capital Total diminue du même montant que Engagements investisseurs,
            // laissant Capital réel = Capital Total - Engagements inchangé.
            if (investorTxType === 'withdraw_capital') {
                const treasuryRef = userDocRef.collection('treasury_txs').doc();
                investorTxPayload.paymentSource = investorTxPaymentSource;
                investorTxPayload.linkedTreasuryTxId = treasuryRef.id;
                batch.set(treasuryRef, {
                    timestamp,
                    date,
                    time,
                    type: 'Retrait',
                    source: investorTxPaymentSource,
                    amount,
                    notes: `Retrait capital investisseur: ${selectedInvestor.name}${investorTxNotes.trim() ? ` - ${investorTxNotes.trim()}` : ''}`,
                    linkedInvestorTxId: txRef.id,
                    origin: 'investor_capital_withdrawal'
                });
            }
            // Nouvel apport investisseur: crée une entrée de trésorerie correspondante
            // afin que Capital Total augmente du même montant que Engagements investisseurs,
            // laissant Capital réel = Capital Total - Engagements inchangé.
            if (investorTxType === 'deposit_capital') {
                const treasuryRef = userDocRef.collection('treasury_txs').doc();
                investorTxPayload.paymentSource = investorTxPaymentSource;
                investorTxPayload.linkedTreasuryTxId = treasuryRef.id;
                batch.set(treasuryRef, {
                    timestamp,
                    date,
                    time,
                    type: 'Ajout',
                    source: investorTxPaymentSource,
                    amount,
                    notes: `Apport capital investisseur: ${selectedInvestor.name}${investorTxNotes.trim() ? ` - ${investorTxNotes.trim()}` : ''}`,
                    linkedInvestorTxId: txRef.id,
                    origin: 'investor_capital_deposit'
                });
            }
            if (investorTxType !== 'reinvest_profit') {
                const kind = investorTxType === 'withdraw_profit'
                    ? 'investor_profit_withdrawal_cash'
                    : investorTxType === 'withdraw_capital'
                        ? 'investor_capital_withdrawal_cash'
                        : 'investor_capital_deposit_cash';
                const legacyType = investorTxType === 'deposit_capital' ? 'Ajout' : 'Retrait';
                recordTreasuryShadow({
                    operationId: `shadow:investor-tx:${txRef.id}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind,
                    wallet: investorTxPaymentSource as never,
                    amountDzd: amount,
                    investorId: selectedInvestorId,
                }, [{ type: legacyType, source: investorTxPaymentSource as never, amount }]);
            }
            if (investorTxType === 'withdraw_profit') {
                recordInvestorShadow({
                    operationId: `shadow:investor-profit-payout:${txRef.id}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'profit_payout',
                    investorId: selectedInvestorId,
                    isManager: selectedInvestor.isManager === true,
                    amountDzd: amount,
                    availableProfitBeforeDzd: Number(selectedInvestor.availableProfit || 0),
                    wallet: investorTxPaymentSource as never,
                }, {
                    profitDueDeltasDzd: { [selectedInvestorId]: -amount },
                    profitPayoutsDzd: { [selectedInvestorId]: amount },
                    cashDeltasDzd: { [investorTxPaymentSource]: -amount },
                });
            }
            else if (investorTxType === 'withdraw_capital' || investorTxType === 'deposit_capital') {
                const isWithdrawal = investorTxType === 'withdraw_capital';
                recordInvestorShadow({
                    operationId: `shadow:investor-capital:${txRef.id}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: isWithdrawal ? 'investor_capital_withdrawal' : 'investor_capital_top_up',
                    investorId: selectedInvestorId,
                    isManager: selectedInvestor.isManager === true,
                    amountDzd: amount,
                    wallet: investorTxPaymentSource as never,
                }, {
                    capitalDeltasDzd: { [selectedInvestorId]: isWithdrawal ? -amount : amount },
                    cashDeltasDzd: { [investorTxPaymentSource]: isWithdrawal ? -amount : amount },
                });
            }
            batch.set(txRef, investorTxPayload);
            const isManagerTx = selectedInvestor.isManager === true;
            const capitalDelta = investorTxType === 'deposit_capital'
                ? amount
                : investorTxType === 'withdraw_capital'
                    ? -amount
                    : 0;
            const readModelDelta = investorTxType === 'reinvest_profit'
                ? mustPrepareWriterReadModelDelta('investors.reinvest-profit', {
                    operationId: `legacy:investors.reinvest-profit:${txRef.id}`,
                    effectiveAt: timestamp,
                    payload: { type: 'investor_reinvest_profit', investorId: selectedInvestorId, amount, isManager: isManagerTx },
                    affectedSummaries: ['dashboard_summary', 'investors_summary', 'financial_summary'],
                    investors: isManagerTx ? {} : {
                        externalInvestorCapitalDelta: amount,
                        externalInvestorProfitsDelta: -amount,
                        investorLiabilityDelta: 0,
                    },
                    recentOperation: {
                        operationId: `legacy:investors.reinvest-profit:${txRef.id}`,
                        source: 'legacy',
                        type: 'Réinvestissement profit',
                        effectiveAt: timestamp,
                    },
                })
                : investorTxType === 'withdraw_profit'
                    ? mustPrepareWriterReadModelDelta('investors.profit-payout', {
                        operationId: `legacy:investors.profit-payout:${txRef.id}`,
                        effectiveAt: timestamp,
                        payload: { type: 'investor_profit_payout', investorId: selectedInvestorId, amount, isManager: isManagerTx, paymentSource: investorTxPaymentSource },
                        affectedSummaries: ['dashboard_summary', 'investors_summary', 'treasury_summary', 'financial_summary'],
                        wallets: { [investorTxPaymentSource]: -amount },
                        investors: isManagerTx ? {
                            managerProfitWithdrawalsDelta: amount,
                            managerActualOwnerCapitalDelta: -amount,
                        } : {
                            externalInvestorProfitsDelta: -amount,
                            investorLiabilityDelta: -amount,
                        },
                        recentOperation: {
                            operationId: `legacy:investors.profit-payout:${txRef.id}`,
                            source: 'legacy',
                            type: 'Retrait profit investisseur',
                            effectiveAt: timestamp,
                        },
                    })
                    : mustPrepareWriterReadModelDelta('investors.capital', {
                        operationId: `legacy:investors.capital:${txRef.id}`,
                        effectiveAt: timestamp,
                        payload: { type: investorTxType, investorId: selectedInvestorId, amount, isManager: isManagerTx, paymentSource: investorTxPaymentSource },
                        affectedSummaries: ['dashboard_summary', 'investors_summary', 'treasury_summary', 'financial_summary'],
                        wallets: { [investorTxPaymentSource]: capitalDelta },
                        investors: isManagerTx ? {
                            managerActualOwnerCapitalDelta: capitalDelta,
                        } : {
                            externalInvestorCapitalDelta: capitalDelta,
                            investorLiabilityDelta: capitalDelta,
                        },
                        recentOperation: {
                            operationId: `legacy:investors.capital:${txRef.id}`,
                            source: 'legacy',
                            type: investorTxType === 'deposit_capital' ? 'Apport capital investisseur' : 'Retrait capital investisseur',
                            effectiveAt: timestamp,
                        },
                    });
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: [readModelDelta],
            });
            setAlert('✅ Transaction enregistrée.');
            setIsInvestorTxModalOpen(false);
            setInvestorTxAmount('');
            setInvestorTxNotes('');
            setInvestorTxPaymentSource('');
            return true;
        }
        catch (e) {
            setAlert(saveErrorAlert(e, '❌ Erreur lors de l’enregistrement de la transaction.'));
            return false;
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleReinvestProfit = async (investorId: string, amount: number) => {
        const investor = derivedInvestors.find((i) => i.id === investorId);
        if (!investor || amount <= 0)
            return;
        const availableProfit = Number(investor.availableProfit || 0);
        if (amount > availableProfit + 0.005) {
            setAlert('⚠️ Montant dépasse le profit disponible.');
            return;
        }
        if (isSaving)
            return;
        setIsSaving(true);
        try {
            const batch = db.batch();
            const stamp = now();
            const txRef = userDocRef.collection('investor_transactions').doc();
            recordInvestorShadow({
                operationId: `shadow:investor-profit-reinvestment:${txRef.id}`,
                actorUid: userDocRef.id,
                effectiveAt: stamp.timestamp,
                kind: 'profit_reinvestment',
                investorId,
                isManager: investor.isManager === true,
                amountDzd: amount,
                availableProfitBeforeDzd: availableProfit,
            }, {
                capitalDeltasDzd: { [investorId]: amount },
                profitDueDeltasDzd: { [investorId]: -amount },
                reinvestmentsDzd: { [investorId]: amount },
            });
            // Record the reinvestment transaction only.
            // capitalInvested is derived dynamically from transaction history in
            // buildInvestorsBase (useInvestorEconomics) — no direct Firestore field update needed.
            batch.set(txRef, {
                investorId,
                type: 'reinvest_profit',
                origin: 'reinvestment',
                amount,
                date: stamp.date,
                time: stamp.time,
                timestamp: stamp.timestamp,
                notes: 'Reinvestissement profit'
            });
            const readModelDelta = mustPrepareWriterReadModelDelta('investors.reinvest-profit', {
                operationId: `legacy:investors.reinvest-profit:${txRef.id}`,
                effectiveAt: stamp.timestamp,
                payload: { type: 'investor_reinvest_profit', investorId, amount, isManager: investor.isManager === true },
                affectedSummaries: ['dashboard_summary', 'investors_summary', 'financial_summary'],
                investors: investor.isManager ? {} : {
                    externalInvestorCapitalDelta: amount,
                    externalInvestorProfitsDelta: -amount,
                    investorLiabilityDelta: 0,
                },
                recentOperation: {
                    operationId: `legacy:investors.reinvest-profit:${txRef.id}`,
                    source: 'legacy',
                    type: 'Réinvestissement profit',
                    effectiveAt: stamp.timestamp,
                },
            });
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: [readModelDelta],
            });
            setAlert('✅ Réinvestissement enregistré.');
            return true;
        }
        catch (e) {
            setAlert(saveErrorAlert(e, '❌ Erreur lors du réinvestissement.'));
            return false;
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleDeleteInvestor = async (investorId?: string) => {
        const targetInvestorId = investorId || investorToDelete?.id;
        if (!targetInvestorId) {
            setAlert('⚠️ Investisseur introuvable.');
            return false;
        }
        setIsSaving(true);
        try {
            const investorRef = userDocRef.collection('investors').doc(targetInvestorId);
            await investorRef.update({
                isActive: false,
                archived: true,
                archivedAt: Date.now(),
                archivedReason: 'user_delete',
            });
            setAlert('✅ Investisseur archivé (historique financier conservé).');
            setInvestorToDelete(null);
            return true;
        }
        catch (e) {
            setAlert(saveErrorAlert(e, '❌ Erreur lors de la suppression de l’investisseur.'));
            return false;
        }
        finally {
            setIsSaving(false);
        }
    };
    // V28-1: stop an investor (no share after now) with an optional instalment plan; close him once paid back.
    const handleStopInvestor = async (investorId: string, plan: { installments: number; everyDays: number } | null) => {
        if (!investorId) return false;
        setIsSaving(true);
        try {
            await userDocRef.collection('investors').doc(investorId).update({ stoppedAt: Date.now(), exitPlan: plan });
            setAlert('✅ Investisseur arrêté : plus de part des bénéfices à partir de maintenant.');
            return true;
        }
        catch (e) {
            setAlert(saveErrorAlert(e, '❌ Arrêt impossible.'));
            return false;
        }
        finally {
            setIsSaving(false);
        }
    };
    // V28-2: link the investor to his client account (no figure changes).
    const handleLinkInvestorClient = async (investorId: string, clientId: string | null) => {
        try {
            await userDocRef.collection('investors').doc(investorId).update({ linkedClientId: clientId });
            return true;
        }
        catch (e) {
            setAlert(saveErrorAlert(e, '❌ Liaison impossible.'));
            return false;
        }
    };
    // V28-3 (owner): move all he is owed as an investor (available profit, then capital) onto his client balance, in
    // one batch, with no cash movement; the investor is closed and archived. From then on only his client account moves.
    const handleTransferInvestorToClient = async (investorId: string, clientId: string) => {
        const investor = derivedInvestors.find((inv: Investor) => inv.id === investorId) as (Investor & { displayAvailableProfit?: number }) | undefined;
        if (!investor || investor.isManager || !clientId) return false;
        const profit = Math.max(0, roundM(Number(investor.availableProfit) || 0));
        const capital = Math.max(0, roundM(Number(investor.capitalInvested) || 0));
        const total = roundM(profit + capital);
        setIsSaving(true);
        try {
            const { date, time, timestamp } = now();
            const batch = db.batch();
            const clientRef = userDocRef.collection('dzd_client_txs').doc();
            const offsetId = clientRef.id;
            const notes = `Argent investisseur versé sur le solde client (capital ${capital} + bénéfices ${profit})`;
            const rows: [InvestorTransaction['type'], number][] = [['withdraw_profit', profit], ['withdraw_capital', capital]];
            for (const [type, part] of rows) {
                if (part < 0.005) continue;
                batch.set(userDocRef.collection('investor_transactions').doc(), { investorId, type, origin: 'client_offset', amount: part, offsetId, notes, date, time, timestamp });
            }
            if (total >= 0.005)
                batch.set(clientRef, { clientId, timestamp, date, time, montant: total, type: 'Avoir investisseur', notes, offsetId, linkedInvestorId: investorId, investorCapital: capital, investorProfit: profit });
            batch.update(userDocRef.collection('investors').doc(investorId), { isActive: false, archived: true, archivedAt: timestamp, archivedReason: 'moved_to_client', linkedClientId: clientId });
            await commitLegacyWithReadModelDeltas({ userDocRef, batch, deltas: [] });
            setAlert('✅ Argent de l’investisseur versé sur son compte client.');
            return true;
        }
        catch (e) {
            setAlert(saveErrorAlert(e, '❌ Transfert impossible.'));
            return false;
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleCloseStoppedInvestor = async (investorId: string) => {
        setIsSaving(true);
        try {
            await userDocRef.collection('investors').doc(investorId).update({ isActive: false, archived: true, archivedAt: Date.now(), archivedReason: 'exit_paid' });
            setAlert('✅ Compte de l’investisseur clôturé (historique conservé).');
            return true;
        }
        catch (e) {
            setAlert(saveErrorAlert(e, '❌ Clôture impossible.'));
            return false;
        }
        finally {
            setIsSaving(false);
        }
    };
    return {
        handleStopInvestor,
        handleCloseStoppedInvestor,
        handleLinkInvestorClient,
        handleTransferInvestorToClient,
        isSaving,
        isInvestorModalOpen,
        setIsInvestorModalOpen,
        editingInvestor,
        setEditingInvestor,
        investorToDelete,
        setInvestorToDelete,
        investorName,
        setInvestorName,
        investorInitialCapital,
        setInvestorInitialCapital,
        investorNotes,
        setInvestorNotes,
        isManager,
        setIsManager,
        investorEmail,
        setInvestorEmail,
        investorPhone,
        setInvestorPhone,
        investorInitialCapitalSource,
        setInvestorInitialCapitalSource,
        isInvestorTxModalOpen,
        setIsInvestorTxModalOpen,
        investorTxAmount,
        setInvestorTxAmount,
        investorTxType,
        setInvestorTxType,
        investorTxNotes,
        setInvestorTxNotes,
        investorTxPaymentSource,
        setInvestorTxPaymentSource,
        investorTxToDelete,
        setInvestorTxToDelete,
        handleSaveInvestorTx,
        isReinvestModalOpen,
        setIsReinvestModalOpen,
        reinvestInput,
        setReinvestInput,
        selectedInvestorId,
        setSelectedInvestorId,
        openInvestorModal,
        closeInvestorModal,
        handleSaveInvestor,
        handleReinvestProfit,
        handleDeleteInvestor,
        // Personal withdrawal (manager's daily personal expense)
        isPersonalWithdrawalModalOpen,
        setIsPersonalWithdrawalModalOpen,
        personalWithdrawalAmount,
        setPersonalWithdrawalAmount,
        personalWithdrawalMethod: personalWithdrawalWalletChosen ? personalWithdrawalMethod : null,
        setPersonalWithdrawalMethod,
        personalWithdrawalDate,
        setPersonalWithdrawalDate,
        personalWithdrawalNote,
        setPersonalWithdrawalNote,
        personalWithdrawalMode,
        setPersonalWithdrawalMode,
        personalWithdrawalPreview,
        editingPersonalExpenseTx,
        personalExpenseToDelete,
        setPersonalExpenseToDelete,
        openEditPersonalExpense,
        openPersonalWithdrawalModal,
        closePersonalWithdrawalModal,
        handleSavePersonalWithdrawal,
        handleDeletePersonalExpense,
        managerAvailableProfit,
        managerCapitalInvested,
        managerExists: Boolean(managerInvestor),
        // Reconcile advance
        isReconcileAdvanceModalOpen,
        reconcileAdvanceTx,
        reconcileActualAmount,
        setReconcileActualAmount,
        reconcileSpentDescription,
        setReconcileSpentDescription,
        openReconcileAdvanceModal,
        closeReconcileAdvanceModal,
        handleReconcilePersonalAdvance
    };
}
