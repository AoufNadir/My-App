import { useMemo } from 'react';
import type { Investor, InvestorTransaction, TreasuryTx, Tx } from '../types';
import { addM, allocateRoundedDzd, distributeProportionally, roundM, subM, sumM } from '../utils/money';
import { buildInvestorCapitalReconciliation, calculateManagerOwnerCapital, calculatePersonalExpensesFundedByCapital, calculateTotalPersonalExpenses, isSyntheticInitialCapitalDeposit, splitManagerPersonalExpenses, type InvestorCapitalReconciliation, type ManagerOwnerCapitalBreakdown } from '../utils/managerCapital';
import { computePamLedger, type PamLedgerResult, type PamLedgerSellProfitRow } from '../utils/pamLedger';
import type { DebtWriteOff } from '../utils/debtWriteOffs';
export const LEGACY_MANAGER_FEE_PERCENTAGE = 30;
/** V13-6: the loss policy applies to losses from this moment (2026-11-10 00:00, Algiers). Older ones keep the old split. */
export const LOSS_POLICY_FROM_MS = Date.UTC(2026, 10, 9, 23, 0);
export type InvestorAccountingWarningCode = 'available_profit_negative' | 'withdrawals_exceed_derived_profit' | 'uncosted_quantity_sold' | 'negative_derived_profit';
export type InvestorAccountingWarningSeverity = 'info' | 'warning' | 'high';
export interface InvestorAccountingWarning {
    code: InvestorAccountingWarningCode;
    severity: InvestorAccountingWarningSeverity;
    message: string;
    investorId?: string;
    txId?: string;
    amount?: number;
}
export type DerivedInvestor = Investor & {
    entryTs: number;
    txs: InvestorTransaction[];
    hasCapitalMovements: boolean;
    reinvestedProfit: number;
    /** Profit withdrawals sent directly to the owner's account, excluding personal expenses. */
    profitWithdrawals: number;
    /** Settled personal expenses charged against the owner's profit. */
    personalExpenses: number;
    /** Personal expenses created after the expense-tracking flow was enabled. */
    currentPersonalExpenses: number;
    /** Historical plus current personal expenses. */
    totalPersonalExpenses: number;
    /** V17-4: the capital the next sale is split by (the weight behind sharePercentage). */
    shareCapital?: number;
    managerCapital?: ManagerOwnerCapitalBreakdown | null;
    accountingWarnings: InvestorAccountingWarning[];
    /** Presentation-only whole-DZD amount whose investor-list sum matches the rounded total. */
    displayAvailableProfit: number;
    /** Rendement cumulé = totalProfit / capitalInvested × 100. Null when capitalInvested is 0. */
    roi: number | null;
};
export interface InvestorEconomicsResult {
    derivedInvestors: DerivedInvestor[];
    warnings: InvestorAccountingWarning[];
    totals: {
        derivedProfit: number;
        managerShare: number;
        investorShare: number;
        reconciliationDifference: number;
        totalDeliveryExpenses: number;
        /** Client debts written off with Solder, charged like project expenses. */
        totalDebtWriteOffs: number;
        netDistributableProfit: number;
    };
}
export interface ManagerProfitBreakdown {
    managerFeePercentage: number;
    projectNetProfit: number;
    openingCapital: number;
    /** Capital reconstructed from the recorded owner movements and retained profit. */
    historicalOwnerCapital: number;
    /** Net owner capital from the current balance sheet (assets less external liabilities). */
    actualOwnerCapital: number;
    tradingOwnerProfit: number;
    serviceProfit: number;
    ideaShareProfit: number;
    personalCapitalProfit: number;
    ownerTotalProfit: number;
    externalInvestorsProfit: number;
    totalDeliveryExpenses: number;
    totalDebtWriteOffs?: number;
    profitWithdrawals: number;
    personalExpenses: number;
    currentPersonalExpenses: number;
    totalPersonalExpenses: number;
    withdrawnProfit: number;
    reinvestedProfit: number;
    availableProfit: number;
    /** Positive amount when withdrawals/reinvestment exceed the derived profit. */
    profitDeficit: number;
    /** Never negative; suitable for the primary UI balance. */
    displayAvailableProfit: number;
    retainedProfit: number;
    capitalAdditions: number;
    capitalWithdrawals: number;
    personalExpensesChargedToProfit: number;
    personalExpensesChargedToCapital: number;
    /** Part of the personal expenses already recorded as a withdrawal from the manager's capital. */
    personalExpensesFundedByCapital?: number;
    balanceSheetOwnerCapital: number;
    ownerCapitalReconciliationDifference: number;
}
export type ManagerProfitReconciliationInput = {
    breakdown: ManagerProfitBreakdown;
    openingCapital: number;
    actualOwnerCapital: number;
    serviceProfit?: number;
    preTrackingPersonalExpenses?: number;
};
export interface ManagerFeeHistoryEntry {
    id?: string;
    percentage: number;
    effectiveFrom: number;
    createdAt?: number;
}
export type ProfitAllocationDeltaAtTimestamp = {
    projectProfitDzd: number;
    managerProfitDeltaDzd: number;
    externalInvestorProfitsDeltaDzd: number;
    investorLiabilityDeltaDzd: number;
    managerFeePercentage: number;
    eligibleInvestorCapitalDzd: number;
};
type InvestorBase = Investor & {
    entryTs: number;
    txs: InvestorTransaction[];
    hasCapitalMovements: boolean;
    capitalBaseline: number;
    capitalMovements: InvestorTransaction[];
    capitalReconciliation: InvestorCapitalReconciliation;
    capitalInvested: number;
    withdrawnProfit: number;
    reinvestedProfit: number;
    profitWithdrawals: number;
    personalExpenses: number;
    currentPersonalExpenses: number;
    totalPersonalExpenses: number;
    managerCapital?: ManagerOwnerCapitalBreakdown | null;
};
type InvestorEconomicsInput = {
    investors: Investor[];
    investorTransactions: InvestorTransaction[];
    transactions: Tx[];
    managerFeePercentage: string;
    managerFeeHistory?: ManagerFeeHistoryEntry[];
    pamLedger?: PamLedgerResult;
    periodStartTs?: number | null;
    periodEndTs?: number | null;
    deliveryExpenses?: TreasuryTx[];
    /** Client debts written off (see utils/debtWriteOffs). */
    debtWriteOffs?: readonly Pick<DebtWriteOff, 'amountDzd' | 'timestamp'>[];
    treasuryTransactions?: TreasuryTx[];
    personalExpenses?: TreasuryTx[];
};
function toMs(value: unknown, fallback = 0): number {
    if (typeof value === 'number')
        return value;
    if (value && typeof (value as {
        toMillis?: () => number;
    }).toMillis === 'function') {
        return (value as {
            toMillis: () => number;
        }).toMillis();
    }
    const parsed = new Date(value as string).getTime();
    return Number.isFinite(parsed) ? parsed : fallback;
}
function isInPeriod(ts: number, startTs?: number | null, endTs?: number | null): boolean {
    if (startTs != null && ts < startTs)
        return false;
    if (endTs != null && ts > endTs)
        return false;
    return true;
}
function normalizeFeePercentage(value: unknown, fallback = 0): number {
    const parsed = typeof value === 'string' ? parseFloat(value) : Number(value);
    if (!Number.isFinite(parsed))
        return fallback;
    return Math.max(0, Math.min(100, parsed));
}
function normalizeManagerFeeHistory(history: ManagerFeeHistoryEntry[] | undefined): ManagerFeeHistoryEntry[] {
    return (history || [])
        .map((entry) => ({
        ...entry,
        percentage: normalizeFeePercentage(entry.percentage, Number.NaN),
        effectiveFrom: toMs(entry.effectiveFrom, Number.NaN),
    }))
        .filter((entry) => Number.isFinite(entry.percentage) && Number.isFinite(entry.effectiveFrom))
        .sort((a, b) => a.effectiveFrom - b.effectiveFrom);
}
export function getManagerFeeAt(timestamp: unknown, managerFeeHistory: ManagerFeeHistoryEntry[] = [], legacyPercentage = LEGACY_MANAGER_FEE_PERCENTAGE): number {
    const ts = toMs(timestamp);
    const sortedHistory = normalizeManagerFeeHistory(managerFeeHistory);
    let activePercentage = normalizeFeePercentage(legacyPercentage, LEGACY_MANAGER_FEE_PERCENTAGE);
    for (const entry of sortedHistory) {
        if (entry.effectiveFrom > ts)
            break;
        activePercentage = entry.percentage;
    }
    return activePercentage;
}
function createManagerFeeRatioResolver(input: InvestorEconomicsInput): (timestamp: unknown) => number {
    if (input.managerFeeHistory === undefined) {
        const staticRatio = normalizeFeePercentage(input.managerFeePercentage, 0) / 100;
        return () => staticRatio;
    }
    return (timestamp: unknown) => getManagerFeeAt(timestamp, input.managerFeeHistory) / 100;
}
function addWarning(allWarnings: InvestorAccountingWarning[], warningsByInvestor: Map<string, InvestorAccountingWarning[]>, warning: InvestorAccountingWarning): void {
    allWarnings.push(warning);
    if (!warning.investorId)
        return;
    const list = warningsByInvestor.get(warning.investorId) || [];
    list.push(warning);
    warningsByInvestor.set(warning.investorId, list);
}
type ProfitMovementKind = 'personal_expense' | 'profit_withdrawal' | 'ignored';

function classifyProfitMovement(tx: InvestorTransaction, treasuryById: Map<string, TreasuryTx>): ProfitMovementKind {
    if (tx.origin === 'personal_expense') return 'personal_expense';
    if (tx.origin === 'profit_withdrawal') return 'profit_withdrawal';
    const linkedTreasury = tx.linkedTreasuryTxId ? treasuryById.get(tx.linkedTreasuryTxId) : undefined;
    if (linkedTreasury?.origin === 'personal_expense') return 'personal_expense';
    if (linkedTreasury?.origin === 'investor_profit_withdrawal') return 'profit_withdrawal';
    const notes = String(tx.notes || '').toLocaleLowerCase();
    if (notes.includes('dépense perso') || notes.includes('depense perso') || notes.includes('avance perso') || notes.includes('dépense personnelle') || notes.includes('depense personnelle')) {
        return 'personal_expense';
    }
    // Legacy rows without a link predate the personal-expense flow and should
    // not reduce the manager's current available profit.
    return 'ignored';
}

function buildInvestorsBase(investors: Investor[], investorTransactions: InvestorTransaction[], treasuryTransactions: TreasuryTx[] = [], periodStartTs?: number | null, periodEndTs?: number | null, personalExpenses?: TreasuryTx[]): InvestorBase[] {
    const txByInvestor = new Map<string, InvestorTransaction[]>();
    const treasuryById = new Map(treasuryTransactions.map((tx) => [tx.id, tx]));
    for (const tx of investorTransactions) {
        const list = txByInvestor.get(tx.investorId) || [];
        list.push(tx);
        txByInvestor.set(tx.investorId, list);
    }
    const managerPersonalExpenses = calculateTotalPersonalExpenses(personalExpenses || [], periodStartTs, periodEndTs);
    return investors.map((inv) => {
        const myTxs = txByInvestor.get(inv.id) || [];
        const orderedTxs = [...myTxs].sort((a, b) => toMs(a.timestamp) - toMs(b.timestamp));
        const capitalReconciliation = buildInvestorCapitalReconciliation(inv, orderedTxs, personalExpenses || []);
        // Capital actually in the business over time, used to weight profit shares. A personal
        // expense paid from the manager's capital leaves the business, so it reduces that weight.
        const movementTxs = orderedTxs.filter((tx) => tx.type === 'deposit_capital'
            || tx.type === 'reinvest_profit'
            || tx.type === 'withdraw_capital')
            .filter((tx) => !isSyntheticInitialCapitalDeposit(tx, inv));
        const capitalBaseline = capitalReconciliation.openingCapital;
        const currentCapitalFromMovements = capitalReconciliation.currentCapital;
        const periodTxs = myTxs.filter((tx) => isInPeriod(toMs(tx.timestamp), periodStartTs, periodEndTs));
        const transactionWithdrawnProfit = periodTxs
            .filter((tx) => tx.type === 'withdraw_profit')
            .reduce((sum, tx) => addM(sum, tx.amount), 0);
        const profitWithdrawals = periodTxs
            .filter((tx) => tx.type === 'withdraw_profit' && classifyProfitMovement(tx, treasuryById) === 'profit_withdrawal')
            .reduce((sum, tx) => addM(sum, tx.amount), 0);
        const personalExpenseTxs = periodTxs
            .filter((tx) => tx.type === 'withdraw_profit' && classifyProfitMovement(tx, treasuryById) === 'personal_expense');
        const historicalPersonalExpenseTxs = personalExpenseTxs
            .filter((tx) => treasuryById.get(tx.linkedTreasuryTxId || '')?.trackingPhase === 'historical');
        const currentPersonalExpenseTxs = personalExpenseTxs
            .filter((tx) => treasuryById.get(tx.linkedTreasuryTxId || '')?.trackingPhase !== 'historical');
        const historicalPersonalExpenses = historicalPersonalExpenseTxs
            .reduce((sum, tx) => addM(sum, tx.amount), 0);
        const currentPersonalExpenses = currentPersonalExpenseTxs
            .reduce((sum, tx) => addM(sum, tx.amount), 0);
        let finalPersonalExpenses = historicalPersonalExpenses;
        let finalCurrentPersonalExpenses = currentPersonalExpenses;
        const linkedPersonalExpenses = addM(finalPersonalExpenses, finalCurrentPersonalExpenses);
        if (inv.isManager && managerPersonalExpenses > linkedPersonalExpenses) {
            finalCurrentPersonalExpenses = addM(finalCurrentPersonalExpenses, subM(managerPersonalExpenses, linkedPersonalExpenses));
        }
        const totalPersonalExpenses = addM(finalPersonalExpenses, finalCurrentPersonalExpenses);
        const personalExpensesFundedByCapital = inv.isManager
            ? Math.min(totalPersonalExpenses, calculatePersonalExpensesFundedByCapital(periodTxs, personalExpenses || []))
            : 0;
        const transactionReinvestedProfit = periodTxs
            .filter((tx) => tx.type === 'reinvest_profit')
            .reduce((sum, tx) => addM(sum, tx.amount), 0);
        const withdrawnProfit = inv.isManager
            ? addM(profitWithdrawals, subM(totalPersonalExpenses, personalExpensesFundedByCapital))
            : transactionWithdrawnProfit;
        const reinvestedProfit = inv.isManager ? 0 : transactionReinvestedProfit;
        return {
            ...inv,
            entryTs: toMs(inv.entryDate, Number.MAX_SAFE_INTEGER),
            txs: myTxs,
            hasCapitalMovements: movementTxs.length > 0,
            capitalBaseline,
            capitalMovements: movementTxs,
            capitalReconciliation,
            capitalInvested: currentCapitalFromMovements,
            withdrawnProfit,
            reinvestedProfit,
            profitWithdrawals,
            personalExpenses: finalPersonalExpenses,
            currentPersonalExpenses: finalCurrentPersonalExpenses,
            totalPersonalExpenses,
        };
    });
}
function capitalAtTs(inv: InvestorBase, ts: number): number {
    // V28-1 (owner, choice أ): from the day an investor is stopped, his capital weighs nothing in the split:
    // no share of profit, expense or loss after it. What he is owed is paid back with ordinary withdrawals.
    if (!inv.isManager && Number(inv.stoppedAt) > 0 && ts >= Number(inv.stoppedAt))
        return 0;
    const movementsUntilTs = inv.capitalMovements
        .filter((tx) => toMs(tx.timestamp) <= ts);
    if (movementsUntilTs.length === 0) {
        return inv.capitalBaseline;
    }
    return movementsUntilTs.reduce((sum, tx) => {
        if (tx.type === 'withdraw_capital')
            return subM(sum, tx.amount);
        return addM(sum, tx.amount);
    }, inv.capitalBaseline);
}
export function allocateProfitDeltaAtTimestamp(input: {
    investors: Investor[];
    investorTransactions: InvestorTransaction[];
    treasuryTransactions?: TreasuryTx[];
    personalExpenses?: TreasuryTx[];
    managerFeeHistory?: ManagerFeeHistoryEntry[];
    managerFeePercentage?: string | number;
    projectProfitDzd: number;
    timestamp: number;
}): ProfitAllocationDeltaAtTimestamp {
    const timestamp = toMs(input.timestamp);
    const projectProfitDzd = roundM(input.projectProfitDzd);
    const investorsBase = buildInvestorsBase(
        input.investors,
        input.investorTransactions,
        input.treasuryTransactions || [],
        null,
        null,
        input.personalExpenses || [],
    );
    const managerFeePercentage = input.managerFeeHistory === undefined
        ? normalizeFeePercentage(input.managerFeePercentage, LEGACY_MANAGER_FEE_PERCENTAGE)
        : getManagerFeeAt(timestamp, input.managerFeeHistory);
    const managerFeeRatio = managerFeePercentage / 100;
    const eligible = investorsBase
        .filter((inv) => inv.entryTs <= timestamp)
        .map((inv) => ({ id: inv.id, isManager: inv.isManager === true, cap: Math.max(0, capitalAtTs(inv, timestamp)) }))
        .filter((item) => item.cap > 0);
    const eligibleInvestorCapitalDzd = roundM(eligible.reduce((sum, item) => sum + item.cap, 0));
    if (eligibleInvestorCapitalDzd <= 0) {
        return {
            projectProfitDzd,
            managerProfitDeltaDzd: projectProfitDzd,
            externalInvestorProfitsDeltaDzd: 0,
            investorLiabilityDeltaDzd: 0,
            managerFeePercentage,
            eligibleInvestorCapitalDzd,
        };
    }
    const investorPool = roundM(projectProfitDzd * (1 - managerFeeRatio));
    const shares = distributeProportionally(investorPool, eligible.map((item) => item.cap));
    const externalInvestorProfitsDeltaDzd = roundM(eligible.reduce((sum, item, index) => item.isManager ? sum : sum + shares[index], 0));
    const managerProfitDeltaDzd = roundM(projectProfitDzd - externalInvestorProfitsDeltaDzd);
    return {
        projectProfitDzd,
        managerProfitDeltaDzd,
        externalInvestorProfitsDeltaDzd,
        investorLiabilityDeltaDzd: externalInvestorProfitsDeltaDzd,
        managerFeePercentage,
        eligibleInvestorCapitalDzd,
    };
}
function chronologicalDerivedSells(pamLedger: PamLedgerResult): PamLedgerSellProfitRow[] {
    return [...pamLedger.sellProfitRows]
        .filter((row) => {
        if (!Number.isFinite(Number(row.derivedProfit)))
            return false;
        // FIX-3 (Q10): include zero-profit sells if they carry warning flags so investors
        // are notified about uncosted/oversell/legacy_fallback even when no profit is distributed.
        if (Number(row.derivedProfit || 0) !== 0)
            return true;
        return row.flags.uncostedQuantitySold || row.flags.oversell || row.flags.legacyFallback;
    })
        .sort((a, b) => toMs(a.timestamp) - toMs(b.timestamp));
}
export function deriveInvestorEconomics(input: InvestorEconomicsInput): InvestorEconomicsResult {
    const pamLedger = input.pamLedger || computePamLedger(input.transactions);
    const getManagerFeeRatioAt = createManagerFeeRatioResolver(input);
    const investorsBase = buildInvestorsBase(input.investors, input.investorTransactions, input.treasuryTransactions, input.periodStartTs, input.periodEndTs, input.personalExpenses);
    const distributedProfitByInvestor = new Map<string, number>();
    const warningsByInvestor = new Map<string, InvestorAccountingWarning[]>();
    const warnings: InvestorAccountingWarning[] = [];
    for (const inv of investorsBase) {
        distributedProfitByInvestor.set(inv.id, 0);
        warningsByInvestor.set(inv.id, []);
    }
    const managerInvestor = investorsBase.find((inv) => inv.isManager === true) || null;
    const creditManager = (amount: number) => {
        if (!managerInvestor || amount === 0) return;
        distributedProfitByInvestor.set(
            managerInvestor.id,
            addM(distributedProfitByInvestor.get(managerInvestor.id) || 0, amount)
        );
    };
    // V13-6: the most an investor (never the manager) can still lose at a moment: unwithdrawn profit + capital.
    const investorLossLimit = (investorId: string, cap: number, ts: number): number | null => {
        const inv = investorsBase.find((base) => base.id === investorId);
        if (!inv || inv.isManager) return null;
        const taken = inv.txs.filter((tx) => (tx.type === 'withdraw_profit' || tx.type === 'reinvest_profit') && toMs(tx.timestamp) <= ts)
            .reduce((sum, tx) => addM(sum, tx.amount), 0);
        return addM(cap, Math.max(0, subM(distributedProfitByInvestor.get(investorId) || 0, taken)));
    };
    let totalDerivedProfit = 0;
    let managerShare = 0;
    let investorShare = 0;
    for (const sellRow of chronologicalDerivedSells(pamLedger)) {
        const sellTs = toMs(sellRow.timestamp);
        if (!isInPeriod(sellTs, input.periodStartTs, input.periodEndTs))
            continue;
        const derivedProfit = roundM(sellRow.derivedProfit || 0);
        const managerFeeRatio = getManagerFeeRatioAt(sellTs);
        totalDerivedProfit = addM(totalDerivedProfit, derivedProfit);
        const eligible = investorsBase
            .filter((inv) => inv.entryTs <= sellTs)
            .map((inv) => ({ id: inv.id, cap: Math.max(0, capitalAtTs(inv, sellTs)) }))
            .filter((item) => item.cap > 0);
        const totalCapAtSell = eligible.reduce((sum, item) => sum + item.cap, 0);
        if (totalCapAtSell <= 0) {
            // Accounting rule: profit generated before any investor joined belongs
            // entirely to the manager (sole capital owner at that moment).
            managerShare = addM(managerShare, derivedProfit);
            creditManager(derivedProfit);
            continue;
        }
        if (derivedProfit < 0 && sellTs >= LOSS_POLICY_FROM_MS) {
            // V13-6 loss policy (owner's decision): no manager fee on a loss, it is shared by capital; an investor never
            // loses more than his unwithdrawn profit plus his capital, the rest falls on the manager; profit already
            // withdrawn is not taken back. Losses before this date keep the old split (closed months do not move).
            const lossShares = distributeProportionally(derivedProfit, eligible.map((item) => item.cap));
            let carried = 0;
            eligible.forEach((item, index) => {
                const limit = investorLossLimit(item.id, item.cap, sellTs);
                if (limit !== null && -lossShares[index] > limit) {
                    carried = addM(carried, subM(lossShares[index], -limit));
                    lossShares[index] = -limit;
                }
            });
            const managerIndex = eligible.findIndex((item) => item.id === managerInvestor?.id);
            if (managerIndex >= 0) lossShares[managerIndex] = addM(lossShares[managerIndex], carried);
            else { managerShare = addM(managerShare, carried); creditManager(carried); }
            investorShare = addM(investorShare, sumM(lossShares));
            eligible.forEach((item, index) => {
                distributedProfitByInvestor.set(item.id, addM(distributedProfitByInvestor.get(item.id) || 0, lossShares[index]));
            });
            continue;
        }
        const investorPool = roundM(derivedProfit * (1 - managerFeeRatio));
        const shares = distributeProportionally(investorPool, eligible.map((item) => item.cap));
        const distributedToInvestors = sumM(shares);
        const rowManagerShare = subM(derivedProfit, distributedToInvestors);
        managerShare = addM(managerShare, rowManagerShare);
        investorShare = addM(investorShare, distributedToInvestors);
        // H1 fix: manager's fee share is part of the manager's withdrawable profit.
        // Previously it accumulated in managerShare totals only and could never be
        // spent via withdraw_profit/personal_expense (which validate against availableProfit).
        creditManager(rowManagerShare);
        if (derivedProfit < 0) {
            for (const item of eligible) {
                addWarning(warnings, warningsByInvestor, {
                    code: 'negative_derived_profit',
                    severity: 'warning',
                    investorId: item.id,
                    txId: sellRow.txId,
                    amount: derivedProfit,
                    message: 'Derived PAM profit is negative; current behavior distributes the loss proportionally.',
                });
            }
        }
        if (sellRow.flags.uncostedQuantitySold) {
            for (const item of eligible) {
                addWarning(warnings, warningsByInvestor, {
                    code: 'uncosted_quantity_sold',
                    severity: sellRow.flags.oversell ? 'high' : 'warning',
                    investorId: item.id,
                    txId: sellRow.txId,
                    amount: sellRow.quantityWithoutCostBasis,
                    message: 'Investor profit includes a sell row with uncostedQuantitySold.',
                });
            }
        }
        eligible.forEach((item, index) => {
            distributedProfitByInvestor.set(item.id, addM(distributedProfitByInvestor.get(item.id) || 0, shares[index]));
        });
    }
    // Project expenses: shared operating cost. Subtract from gross profit BEFORE
    // manager fee, so manager bears their proportional share via the fee ratio,
    // and investors absorb the remainder allocated by capital-at-time-of-expense.
    const chargeProjectCost = (amount: number, expenseTs: number) => {
        const managerFeeRatio = getManagerFeeRatioAt(expenseTs);
        const eligible = investorsBase
            .filter((inv) => inv.entryTs <= expenseTs)
            .map((inv) => ({ id: inv.id, cap: Math.max(0, capitalAtTs(inv, expenseTs)) }))
            .filter((item) => item.cap > 0);
        const totalCapAtExpense = eligible.reduce((sum, item) => sum + item.cap, 0);
        if (totalCapAtExpense <= 0) {
            // If the expense predates all recorded capital, charge it to the
            // manager/owner bucket so totals still reconcile instead of leaving
            // a shared project cost floating unallocated.
            managerShare = subM(managerShare, amount);
            creditManager(-amount);
            return;
        }
        const investorBurden = roundM(amount * (1 - managerFeeRatio));
        const managerBurden = subM(amount, investorBurden);
        managerShare = subM(managerShare, managerBurden);
        investorShare = subM(investorShare, investorBurden);
        // H1 fix: mirror the manager fee accounting from sells — project expenses
        // reduce manager's distributable profit proportionally so personal expenses
        // / withdraw_profit validation reflects the true post-expense entitlement.
        creditManager(-managerBurden);
        const burdenShares = distributeProportionally(investorBurden, eligible.map((item) => item.cap));
        if (expenseTs >= LOSS_POLICY_FROM_MS) {
            // V13-6 (owner's decision): the same limit as a loss: an investor never carries more than his unwithdrawn
            // profit plus his capital; the rest falls on the manager.
            let carried = 0;
            eligible.forEach((item, index) => {
                const limit = investorLossLimit(item.id, item.cap, expenseTs);
                if (limit !== null && burdenShares[index] > limit) {
                    carried = addM(carried, subM(burdenShares[index], limit));
                    burdenShares[index] = limit;
                }
            });
            if (carried > 0) {
                investorShare = addM(investorShare, carried);
                managerShare = subM(managerShare, carried);
                creditManager(-carried);
            }
        }
        eligible.forEach((item, index) => {
            distributedProfitByInvestor.set(item.id, subM(distributedProfitByInvestor.get(item.id) || 0, burdenShares[index]));
        });
    };
    let totalDeliveryExpenses = 0;
    const sortedDeliveryExpenses = (input.deliveryExpenses || [])
        .map((tx) => ({ tx, amount: Number(tx.amountDzd ?? tx.amount ?? 0) }))
        .filter((row) => Number.isFinite(row.amount) && row.amount > 0)
        .map((row) => ({ ...row, ts: toMs(row.tx.timestamp) }))
        .filter((row) => isInPeriod(row.ts, input.periodStartTs, input.periodEndTs))
        .sort((a, b) => a.ts - b.ts);
    for (const { amount: rawAmount, ts: expenseTs } of sortedDeliveryExpenses) {
        const amount = roundM(rawAmount);
        if (amount <= 0)
            continue;
        totalDeliveryExpenses = addM(totalDeliveryExpenses, amount);
        chargeProjectCost(amount, expenseTs);
    }
    // A client debt written off is money the project will not receive: a loss shared
    // exactly like a project expense, at the time of the write-off.
    let totalDebtWriteOffs = 0;
    const sortedDebtWriteOffs = (input.debtWriteOffs || [])
        .map((row) => ({ amount: roundM(Number(row.amountDzd)), ts: toMs(row.timestamp) }))
        .filter((row) => Number.isFinite(row.amount) && row.amount > 0)
        .filter((row) => isInPeriod(row.ts, input.periodStartTs, input.periodEndTs))
        .sort((a, b) => a.ts - b.ts);
    for (const { amount, ts } of sortedDebtWriteOffs) {
        totalDebtWriteOffs = addM(totalDebtWriteOffs, amount);
        chargeProjectCost(amount, ts);
    }
    const investorDrafts = investorsBase.map((inv) => {
        const totalProfit = distributedProfitByInvestor.get(inv.id) || 0;
        const withdrawnAndReinvested = addM(inv.withdrawnProfit, inv.reinvestedProfit);
        const availableProfit = subM(totalProfit, withdrawnAndReinvested);
        if (availableProfit < -0.01) {
            addWarning(warnings, warningsByInvestor, {
                code: 'available_profit_negative',
                severity: 'high',
                investorId: inv.id,
                amount: availableProfit,
                message: 'Investor availableProfit is negative after derived PAM profit recalculation.',
            });
        }
        if (withdrawnAndReinvested > 0 && withdrawnAndReinvested > totalProfit + 0.01) {
            addWarning(warnings, warningsByInvestor, {
                code: 'withdrawals_exceed_derived_profit',
                severity: 'high',
                investorId: inv.id,
                amount: subM(withdrawnAndReinvested, totalProfit),
                message: 'Investor withdrawals plus reinvested profit exceed derived totalProfit.',
            });
        }
        const managerCapital = inv.isManager
            ? calculateManagerOwnerCapital({
                investor: { ...inv, totalProfit },
                investorTransactions: inv.txs,
                personalExpenses: input.personalExpenses || [],
                periodStartTs: input.periodStartTs,
                periodEndTs: input.periodEndTs,
                profitWithdrawals: inv.profitWithdrawals,
            })
            : null;
        const capitalInvested = managerCapital ? managerCapital.ownerCapital : inv.capitalInvested;
        const roi = capitalInvested > 0.005
            ? roundM((totalProfit / capitalInvested) * 100)
            : null;
        return { inv, totalProfit, availableProfit, capitalInvested, roi, managerCapital };
    });
    // "Part du capital" is the weight the next sale is split by, the same capital at that
    // moment as the loop above. The manager's displayed capital also holds his retained
    // profit, which the split does not count, so it cannot be the weight.
    const shareTs = input.periodEndTs ?? Number.MAX_SAFE_INTEGER;
    const shareWeightById = new Map(investorsBase
        .filter((inv) => inv.entryTs <= shareTs)
        .map((inv) => [inv.id, Math.max(0, capitalAtTs(inv, shareTs))] as const));
    const totalShareWeight = [...shareWeightById.values()].reduce((sum, weight) => sum + weight, 0);
    // Preserve cent-precision in availableProfit for accounting. This map is only
    // for whole-DZD display values, so every investor-facing aggregate agrees.
    const displayAvailableProfitByInvestor = allocateRoundedDzd(
        investorDrafts
            .filter((draft) => !draft.inv.isManager)
            .map((draft) => ({ id: draft.inv.id, value: draft.availableProfit }))
    );
    const derivedInvestors = investorDrafts.map((draft): DerivedInvestor => {
        const currentShare = totalShareWeight > 0
            ? (shareWeightById.get(draft.inv.id) || 0) / totalShareWeight
            : 0;
        return {
            ...draft.inv,
            capitalInvested: draft.capitalInvested,
            shareCapital: roundM(shareWeightById.get(draft.inv.id) || 0),
            sharePercentage: currentShare,
            totalProfit: draft.totalProfit,
            availableProfit: draft.availableProfit,
            displayAvailableProfit: draft.inv.isManager
                ? draft.availableProfit
                : displayAvailableProfitByInvestor.get(draft.inv.id) ?? draft.availableProfit,
            roi: draft.roi,
            profitWithdrawals: draft.inv.profitWithdrawals,
            personalExpenses: draft.inv.personalExpenses,
            currentPersonalExpenses: draft.inv.currentPersonalExpenses,
            totalPersonalExpenses: draft.inv.totalPersonalExpenses,
            managerCapital: draft.managerCapital,
            accountingWarnings: warningsByInvestor.get(draft.inv.id) || [],
        };
    });
    const netDistributableProfit = subM(subM(totalDerivedProfit, totalDeliveryExpenses), totalDebtWriteOffs);
    return {
        derivedInvestors,
        warnings,
        totals: {
            derivedProfit: totalDerivedProfit,
            managerShare,
            investorShare,
            reconciliationDifference: subM(netDistributableProfit, addM(managerShare, investorShare)),
            totalDeliveryExpenses,
            totalDebtWriteOffs,
            netDistributableProfit,
        },
    };
}
/**
 * Splits the manager's combined investor row into the two economic sources
 * that belong to the project owner: the manager fee and the owner's capital
 * share inside the investor pool.
 */
export function getManagerProfitBreakdown(result: InvestorEconomicsResult, managerFeePercentage: string | number): ManagerProfitBreakdown {
    const manager = result.derivedInvestors.find((investor) => investor.isManager === true);
    const managerCapital = manager?.managerCapital || null;
    const ideaShareProfit = roundM(result.totals.managerShare);
    const tradingOwnerProfit = roundM(manager?.totalProfit ?? ideaShareProfit);
    const personalCapitalProfit = roundM(tradingOwnerProfit - ideaShareProfit);
    const externalInvestorsProfit = roundM(result.totals.investorShare - personalCapitalProfit);
    const retainedProfit = roundM(managerCapital?.retainedProfit ?? Math.max(0, manager?.availableProfit ?? tradingOwnerProfit));
    const historicalOwnerCapital = roundM(managerCapital?.ownerCapital || 0);
    return {
        managerFeePercentage: Math.max(0, Math.min(100, Number(managerFeePercentage) || 0)),
        projectNetProfit: roundM(result.totals.netDistributableProfit),
        openingCapital: roundM(managerCapital?.initialCapital || 0),
        historicalOwnerCapital,
        actualOwnerCapital: historicalOwnerCapital,
        tradingOwnerProfit,
        serviceProfit: 0,
        ideaShareProfit,
        personalCapitalProfit,
        ownerTotalProfit: tradingOwnerProfit,
        externalInvestorsProfit,
        totalDeliveryExpenses: roundM(result.totals.totalDeliveryExpenses),
        totalDebtWriteOffs: roundM(result.totals.totalDebtWriteOffs || 0),
        profitWithdrawals: roundM(manager?.profitWithdrawals || 0),
        personalExpenses: roundM(manager?.personalExpenses || 0),
        currentPersonalExpenses: roundM(manager?.currentPersonalExpenses || 0),
        totalPersonalExpenses: roundM(manager?.totalPersonalExpenses || 0),
        withdrawnProfit: roundM(manager?.withdrawnProfit || 0),
        reinvestedProfit: retainedProfit,
        availableProfit: roundM(manager?.availableProfit ?? tradingOwnerProfit),
        profitDeficit: roundM(Math.max(0, -(manager?.availableProfit ?? tradingOwnerProfit))),
        displayAvailableProfit: roundM(Math.max(0, manager?.availableProfit ?? tradingOwnerProfit)),
        retainedProfit,
        capitalAdditions: roundM(managerCapital?.capitalAdditions || 0),
        capitalWithdrawals: roundM(managerCapital?.capitalWithdrawals || 0),
        personalExpensesChargedToProfit: roundM(managerCapital?.personalExpensesChargedToProfit || 0),
        personalExpensesChargedToCapital: roundM(managerCapital?.personalExpensesChargedToCapital || 0),
        personalExpensesFundedByCapital: roundM(managerCapital?.personalExpensesFundedByCapital || 0),
        balanceSheetOwnerCapital: 0,
        ownerCapitalReconciliationDifference: 0,
    };
}

export function reconcileManagerProfitBreakdown(input: ManagerProfitReconciliationInput): ManagerProfitBreakdown {
    const breakdown = input.breakdown;
    const openingCapital = Math.max(0, roundM(Number(input.openingCapital || 0)));
    const balanceSheetOwnerCapital = roundM(Number(input.actualOwnerCapital || 0));

    const serviceProfit = Math.max(0, roundM(Number(input.serviceProfit ?? breakdown.serviceProfit ?? 0)));
    const tradingOwnerProfit = roundM(breakdown.tradingOwnerProfit || breakdown.ownerTotalProfit);
    const ownerTotalProfit = roundM(tradingOwnerProfit + serviceProfit);
    const recordedPersonalExpenses = roundM(breakdown.currentPersonalExpenses);
    const explicitHistoricalExpenses = roundM(breakdown.personalExpenses);
    const inferredHistoricalExpenses = input.preTrackingPersonalExpenses == null ? 0 : Math.max(0, roundM(Number(input.preTrackingPersonalExpenses || 0)));
    const historicalPersonalExpenses = roundM(explicitHistoricalExpenses + inferredHistoricalExpenses);
    const totalPersonalExpenses = roundM(historicalPersonalExpenses + recordedPersonalExpenses);
    const profitWithdrawals = roundM(Math.max(0, Number(breakdown.profitWithdrawals || 0)));
    const split = splitManagerPersonalExpenses({
        totalProfit: ownerTotalProfit,
        profitWithdrawals,
        personalExpensesTotal: totalPersonalExpenses,
        personalExpensesFundedByCapital: breakdown.personalExpensesFundedByCapital,
    });
    const personalExpensesChargedToProfit = roundM(split.personalExpensesChargedToProfit);
    const personalExpensesChargedToCapital = roundM(split.personalExpensesChargedToCapital);
    const retainedProfit = roundM(split.retainedProfit);
    const capitalAdditions = roundM(breakdown.capitalAdditions || 0);
    const capitalWithdrawals = roundM(breakdown.capitalWithdrawals || 0);
    const historicalOwnerCapital = roundM(
        subM(
            subM(addM(addM(openingCapital, retainedProfit), capitalAdditions), capitalWithdrawals),
            personalExpensesChargedToCapital
        )
    );
    const availableProfit = roundM(Math.max(0, retainedProfit));

    return {
        ...breakdown,
        openingCapital,
        historicalOwnerCapital,
        // The balance sheet is the source of truth for the capital currently
        // owned by the manager. The reconstructed historical value remains
        // available for reconciliation and never changes profit allocation.
        actualOwnerCapital: balanceSheetOwnerCapital,
        tradingOwnerProfit,
        serviceProfit,
        ownerTotalProfit,
        personalExpenses: historicalPersonalExpenses,
        currentPersonalExpenses: recordedPersonalExpenses,
        totalPersonalExpenses,
        retainedProfit,
        reinvestedProfit: retainedProfit,
        capitalAdditions,
        capitalWithdrawals,
        personalExpensesChargedToProfit,
        personalExpensesChargedToCapital,
        availableProfit,
        profitDeficit: personalExpensesChargedToCapital,
        displayAvailableProfit: availableProfit,
        balanceSheetOwnerCapital,
        ownerCapitalReconciliationDifference: roundM(subM(balanceSheetOwnerCapital, historicalOwnerCapital)),
    };
}
export function useInvestorEconomics(investors: Investor[], investorTransactions: InvestorTransaction[], transactions: Tx[], managerFeePercentage: string, managerFeeHistory?: ManagerFeeHistoryEntry[], deliveryExpenses?: TreasuryTx[], treasuryTransactions?: TreasuryTx[], personalExpenses?: TreasuryTx[]) {
    return useMemo(() => deriveInvestorEconomics({ investors, investorTransactions, transactions, managerFeePercentage, managerFeeHistory, deliveryExpenses, treasuryTransactions, personalExpenses }), [investors, investorTransactions, transactions, managerFeePercentage, managerFeeHistory, deliveryExpenses, treasuryTransactions, personalExpenses]);
}
