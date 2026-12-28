import { useState, useCallback, useMemo } from 'react';
import { TreasuryTx, InvestorTransaction, Investor, PortfolioStats, Tx } from '../types';
import { EXTRA_CURRENCY_CODES } from '../currency/tradeCurrencies';
import { parseAndEvaluate, now } from '../utils';
import { computeProjectExpensePreview, isAssetWallet, getWalletRateToDzd, isCashWallet, assetWalletStats, isLegacyAssetWallet } from '../utils/digitalServiceAccounting';
import { roundM } from '../utils/money';
import { cashBalanceOf } from '../accounts/cashAccounts';
import { expenseWarning } from '../services/preSaveGuard';
import { db, type FirestoreDocumentReference } from '../firebase';
import { recordTreasuryShadow } from '../accounting/treasuryShadowDiagnostics';
import { recordPortfolioShadow } from '../accounting/portfolioShadowDiagnostics';
import { allocateProfitDeltaAtTimestamp, type ManagerFeeHistoryEntry } from './useInvestorEconomics';
import { mustPrepareWriterReadModelDelta } from '../readModels/preparedWriterDeltas';
import { commitLegacyWithReadModelDeltas } from '../readModels/productionSummaryWriter';
import { saveErrorAlert } from '../utils/stockLock';
import type { FinancialWallet } from '../utils/digitalServiceAccounting';
import type { PortfolioInventoryState } from '../accounting/portfolioShadow';
import type { createSecondPress } from '../services/preSaveGuard';

type PortfolioCurrency = 'USDT' | 'EUR';
type DeliveryExpenseMethod = FinancialWallet;
interface ProjectExpensesDeps {
    getPortfolioInventory: (currency: PortfolioCurrency) => PortfolioInventoryState;
    getPortfolioRemovalCost: (currency: PortfolioCurrency, quantity: number) => number;
    investorTransactions: InvestorTransaction[];
    investors: Investor[];
    isSaving: boolean;
    managerFeeHistory: ManagerFeeHistoryEntry[];
    managerFeePercentage: string | number;
    periodProfitDeltas: (timestamp: number, profitDzd: number, ownerProfitDzd: number, currency?: PortfolioCurrency, quantity?: number) => Record<string, number>;
    personalExpenses: TreasuryTx[];
    portfolioStats: PortfolioStats;
    secondPress: ReturnType<typeof createSecondPress>;
    setAlert: (msg: string) => void;
    setIsSaving: React.Dispatch<React.SetStateAction<boolean>>;
    transactions: Tx[];
    treasuryStats: { caisse: number; baridi: number; };
    treasuryTransactions: TreasuryTx[];
    userDocRef: FirestoreDocumentReference;
}

/** V29-4 (moved from useTransactionHandlers, unchanged): « Frais du projet », new or edited. */
export function useProjectExpenses({
    getPortfolioInventory, getPortfolioRemovalCost, investorTransactions, investors, isSaving, managerFeeHistory, managerFeePercentage,
    periodProfitDeltas, personalExpenses, portfolioStats, secondPress, setAlert, setIsSaving, transactions, treasuryStats,
    treasuryTransactions, userDocRef,
}: ProjectExpensesDeps) {
    const [isDeliveryExpenseModalOpen, setIsDeliveryExpenseModalOpen] = useState(false);
    /** V14-6: the project expense being edited in its own window (null: a new one). */
    const [editingDeliveryExpense, setEditingDeliveryExpense] = useState<TreasuryTx | null>(null);
    const [deliveryExpenseAmount, setDeliveryExpenseAmount] = useState('');
    const [deliveryExpenseMethod, setDeliveryExpenseMethod] = useState<DeliveryExpenseMethod>('Caisse');
    // V13-5: the wallet is never chosen for the owner: none until he presses one (rule 11).
    const [deliveryExpenseWalletChosen, setDeliveryExpenseWalletChosen] = useState(false);
    const chooseDeliveryExpenseMethod = useCallback((wallet: DeliveryExpenseMethod) => {
        setDeliveryExpenseWalletChosen(true);
        setDeliveryExpenseMethod(wallet);
    }, []);
    const [deliveryExpenseDate, setDeliveryExpenseDate] = useState<string>('');
    const [deliveryExpenseNote, setDeliveryExpenseNote] = useState('');
    /** V12-12: who was paid (the supplier): no project expense without it */
    const [deliveryExpensePayee, setDeliveryExpensePayee] = useState('');
    const projectExpenseRates = useMemo(() => ({
        usdtPma: Number(portfolioStats.usdt.avgBuy || 0),
        eurPma: Number(portfolioStats.eur.avgBuy || 0),
        rmbPma: Number(portfolioStats.rmb?.avgBuy || 0),
        pmaByCurrency: Object.fromEntries(EXTRA_CURRENCY_CODES.map((code) => [code, Number((portfolioStats as Record<string, any>)[code.toLowerCase()]?.avgBuy || 0)])),
    }), [portfolioStats]);
    const deliveryExpensePreview = useMemo(() => {
        const amount = parseAndEvaluate(deliveryExpenseAmount);
        if (!Number.isFinite(amount)) return null;
        if (!deliveryExpenseWalletChosen) return null;
        return computeProjectExpensePreview({
            wallet: deliveryExpenseMethod,
            amount,
            rates: projectExpenseRates,
        });
    }, [deliveryExpenseAmount, deliveryExpenseMethod, projectExpenseRates, deliveryExpenseWalletChosen]);
    const isoDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    /** V14-6 (owner): a project expense opens its own window, filled with what was saved; its wallet stays as chosen then. */
    const openEditDeliveryExpense = (tx: TreasuryTx) => {
        const saved = tx as TreasuryTx & { expenseWallet?: DeliveryExpenseMethod; originalAmount?: number; payee?: string };
        setEditingDeliveryExpense(tx);
        setDeliveryExpenseAmount(String(saved.originalAmount ?? tx.amount ?? ''));
        setDeliveryExpenseMethod((saved.expenseWallet ?? tx.source ?? 'Caisse') as DeliveryExpenseMethod);
        setDeliveryExpenseWalletChosen(true);
        setDeliveryExpenseDate(isoDay(new Date(Number(tx.timestamp) || Date.now())));
        setDeliveryExpenseNote(tx.notes && tx.notes !== 'Frais du projet' ? tx.notes : '');
        setDeliveryExpensePayee(saved.payee ?? '');
        setIsDeliveryExpenseModalOpen(true);
    };
    const openDeliveryExpenseModal = () => {
        const isoToday = isoDay(new Date());
        setEditingDeliveryExpense(null);
        setDeliveryExpenseAmount('');
        setDeliveryExpenseMethod('Caisse');
        setDeliveryExpenseWalletChosen(false);
        setDeliveryExpenseDate(isoToday);
        setDeliveryExpenseNote('');
        setDeliveryExpensePayee('');
        setIsDeliveryExpenseModalOpen(true);
    };
    const closeDeliveryExpenseModal = () => {
        setIsDeliveryExpenseModalOpen(false);
        setEditingDeliveryExpense(null);
    };
    const handleSaveDeliveryExpense = async () => {
        if (!deliveryExpenseWalletChosen) {
            setAlert('⚠️ Choisissez le portefeuille.');
            return;
        }
        const amountNum = roundM(parseAndEvaluate(deliveryExpenseAmount));
        if (isNaN(amountNum) || amountNum <= 0) {
            setAlert('⚠️ Montant invalide.');
            return;
        }
        const payee = deliveryExpensePayee.trim();
        if (payee.length < 2)
            return;
        if (isAssetWallet(deliveryExpenseMethod)) {
            const rate = getWalletRateToDzd(deliveryExpenseMethod, projectExpenseRates);
            if (rate <= 0) {
                setAlert(`⚠️ PMA ${deliveryExpenseMethod} indisponible.`);
                return;
            }
        }
        const epsilon = 0.005;
        const availableBalance = isCashWallet(deliveryExpenseMethod)
            ? cashBalanceOf(treasuryStats, deliveryExpenseMethod) // V15-2c: any dinar account
            : isAssetWallet(deliveryExpenseMethod)
                    ? assetWalletStats(portfolioStats, deliveryExpenseMethod).available
                    : 0;
        const editedExpense = editingDeliveryExpense as (TreasuryTx & { expenseWallet?: string; originalAmount?: number; recordedAt?: number }) | null;
        // On an edit, what this expense already took from the same wallet comes back first.
        const givenBack = editedExpense && (editedExpense.expenseWallet ?? editedExpense.source) === deliveryExpenseMethod
            ? Number(editedExpense.originalAmount ?? editedExpense.amount ?? 0)
            : 0;
        if (amountNum > availableBalance + givenBack + epsilon) {
            setAlert(`⚠️ Solde ${deliveryExpenseMethod} insuffisant.`);
            return;
        }
        const preview = computeProjectExpensePreview({
            wallet: deliveryExpenseMethod,
            amount: amountNum,
            rates: projectExpenseRates,
        });
        const expenseWarn = expenseWarning({ origin: 'delivery_expense', amount: Number(preview.amountDzd) || amountNum, timestamp: Date.now(), history: treasuryTransactions.map((tx) => ({ id: tx.id, origin: tx.origin, amount: Number(tx.amount) || 0, timestamp: Number(tx.timestamp) || 0 })), editingId: editedExpense?.id });
        if (!secondPress.check(expenseWarn, `project|${amountNum}|${deliveryExpenseMethod}`, setAlert))
            return;
        if (isSaving)
            return;
        setIsSaving(true);
        try {
            let timestamp = Date.now();
            let dateStr = '';
            let timeStr = '';
            if (deliveryExpenseDate) {
                const [y, m, d] = deliveryExpenseDate.split('-').map(Number);
                if (y && m && d) {
                    const picked = new Date();
                    const isToday = picked.getFullYear() === y &&
                        picked.getMonth() + 1 === m &&
                        picked.getDate() === d;
                    if (isToday) {
                        const nowStamp = now();
                        timestamp = nowStamp.timestamp;
                        dateStr = nowStamp.date;
                        timeStr = nowStamp.time;
                    }
                    else {
                        const customDate = new Date(y, m - 1, d, 12, 0, 0);
                        timestamp = customDate.getTime();
                        dateStr = customDate.toLocaleDateString('fr-FR');
                        timeStr = customDate.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
                    }
                }
            }
            if (editedExpense && deliveryExpenseDate === isoDay(new Date(Number(editedExpense.timestamp) || 0))) {
                // V14-6: an edit keeps the expense's own moment when its day is not changed.
                timestamp = Number(editedExpense.timestamp);
                dateStr = editedExpense.date;
                timeStr = editedExpense.time;
            }
            if (!dateStr) {
                const nowStamp = now();
                timestamp = nowStamp.timestamp;
                dateStr = nowStamp.date;
                timeStr = nowStamp.time;
            }
            const expenseRef = editedExpense
                ? userDocRef.collection('treasury_txs').doc(editedExpense.id)
                : userDocRef.collection('treasury_txs').doc();
            const batch = db.batch();
            if (editedExpense) {
                // The old wallet leg (USDT, EUR, RMB…) goes, the new one is written below: one expense, one leg.
                for (const leg of transactions.filter((tx) => tx.linkedTxId === editedExpense.id && tx.origin === 'delivery_expense'))
                    batch.delete(userDocRef.collection('usdt_txs').doc(leg.id));
            }
            batch.set(expenseRef, {
                timestamp,
                date: dateStr,
                time: timeStr,
                type: 'Retrait',
                ...(isCashWallet(deliveryExpenseMethod) ? { source: deliveryExpenseMethod } : {}),
                amount: preview.amountDzd,
                notes: deliveryExpenseNote.trim() || 'Frais du projet',
                payee,
                recordedAt: editedExpense?.recordedAt ?? Date.now(),
                ...(editedExpense ? { editedAt: Date.now() } : {}),
                origin: 'delivery_expense',
                expenseWallet: deliveryExpenseMethod,
                expenseCurrency: preview.currency,
                originalAmount: amountNum,
                conversionRateToDzd: preview.rateToDzd,
                amountDzd: preview.amountDzd,
            });
            if (isAssetWallet(deliveryExpenseMethod)) {
                batch.set(userDocRef.collection('usdt_txs').doc(), {
                    timestamp,
                    date: dateStr,
                    time: timeStr,
                    type: 'Retrait Manuel',
                    currency: deliveryExpenseMethod,
                    quantity: amountNum,
                    price: preview.rateToDzd,
                    total: preview.amountDzd,
                    notes: deliveryExpenseNote.trim() || 'Frais du projet',
                    payee,
                    linkedTxId: expenseRef.id,
                    linkedProjectExpenseTxId: expenseRef.id,
                    origin: 'delivery_expense',
                });
            }
            if (editedExpense) {
                // The diagnostic shadows follow new operations only; an edit rewrites the saved rows.
            }
            else if (isCashWallet(deliveryExpenseMethod)) {
                recordTreasuryShadow({
                    operationId: `shadow:project-expense:${expenseRef.id}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'project_expense_cash',
                    wallet: deliveryExpenseMethod,
                    amountDzd: preview.amountDzd,
                }, [{ type: 'Retrait', source: deliveryExpenseMethod, amount: preview.amountDzd }]);
            }
            else if (isLegacyAssetWallet(deliveryExpenseMethod)) {
                const currency = deliveryExpenseMethod;
                recordPortfolioShadow({
                    operationId: `shadow:project-expense-asset:${expenseRef.id}`,
                    actorUid: userDocRef.id,
                    effectiveAt: timestamp,
                    kind: 'portfolio_project_expense_asset',
                    currency,
                    quantity: amountNum,
                    inventoryBefore: getPortfolioInventory(currency),
                }, {
                    quantityDeltas: { [currency]: -amountNum },
                    costBasisDeltasDzd: { [currency]: -getPortfolioRemovalCost(currency, amountNum) },
                });
            }
            const allocation = allocateProfitDeltaAtTimestamp({
                investors,
                investorTransactions,
                treasuryTransactions,
                personalExpenses,
                managerFeePercentage,
                managerFeeHistory,
                projectProfitDzd: -preview.amountDzd,
                timestamp,
            });
            const readModelDelta = mustPrepareWriterReadModelDelta('project.delivery-expense', {
                operationId: `legacy:project.delivery-expense:${expenseRef.id}`,
                effectiveAt: timestamp,
                payload: {
                    type: 'project_delivery_expense',
                    txId: expenseRef.id,
                    wallet: deliveryExpenseMethod,
                    originalAmount: amountNum,
                    amountDzd: preview.amountDzd,
                    allocation,
                },
                affectedSummaries: ['dashboard_summary', 'treasury_summary', 'portfolio_summary', 'investors_summary', 'financial_summary'],
                wallets: isCashWallet(deliveryExpenseMethod) ? { [deliveryExpenseMethod]: -preview.amountDzd } : undefined,
                portfolio: isLegacyAssetWallet(deliveryExpenseMethod)
                    ? { [deliveryExpenseMethod]: { quantityDelta: -amountNum, costBasisDeltaDzd: -getPortfolioRemovalCost(deliveryExpenseMethod, amountNum) } }
                    : undefined,
                deliveryExpensesDelta: preview.amountDzd,
                investors: {
                    externalInvestorProfitsDelta: allocation.externalInvestorProfitsDeltaDzd,
                    investorLiabilityDelta: allocation.investorLiabilityDeltaDzd,
                    managerTradingOwnerProfitDelta: allocation.managerProfitDeltaDzd,
                    managerActualOwnerCapitalDelta: allocation.managerProfitDeltaDzd,
                    globalNetProfitDelta: allocation.projectProfitDzd,
                },
                dashboardDaily: periodProfitDeltas(timestamp, 0, allocation.managerProfitDeltaDzd),
                recentOperation: {
                    operationId: `legacy:project.delivery-expense:${expenseRef.id}`,
                    source: 'legacy',
                    type: 'Frais du projet',
                    effectiveAt: timestamp,
                },
            });
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                // An edit rewrites the rows; the read models (off on the live site) are rebuilt from them.
                deltas: editedExpense ? [] : [readModelDelta],
            });
            setAlert(editedExpense ? '✅ Transaction mise à jour.' : '✅ Frais du projet enregistrés.');
            setIsDeliveryExpenseModalOpen(false);
            setEditingDeliveryExpense(null);
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors de l’enregistrement.'));
        }
        finally {
            setIsSaving(false);
        }
    };
    return {
        isDeliveryExpenseModalOpen, setIsDeliveryExpenseModalOpen, editingDeliveryExpense, deliveryExpenseAmount, setDeliveryExpenseAmount,
        deliveryExpenseMethod, deliveryExpenseWalletChosen, chooseDeliveryExpenseMethod, deliveryExpenseDate, setDeliveryExpenseDate,
        deliveryExpenseNote, setDeliveryExpenseNote, deliveryExpensePayee, setDeliveryExpensePayee, deliveryExpensePreview,
        openEditDeliveryExpense, openDeliveryExpenseModal, closeDeliveryExpenseModal, handleSaveDeliveryExpense,
    };
}
