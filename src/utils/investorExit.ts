import type { InvestorTransaction } from '../types';

// V28-1 (owner, choice أ): « Arrêt d'un investisseur ». He asked for his capital and profit back: from the stop day his
// capital weighs nothing in the split (no profit, no loss after that day, see capitalAtTs in useInvestorEconomics), and
// what he is owed (capital + available profit at that day) is paid back in instalments with the ordinary withdrawals.

export type ExitPlan = { installments: number; everyDays: number };
export type ExitInvestor = { id: string; name: string; stoppedAt?: number | null; exitPlan?: ExitPlan | null; capitalInvested?: number; availableProfit?: number; displayAvailableProfit?: number; isManager?: boolean; archived?: boolean };
export type ExitStatus = {
    investorId: string;
    name: string;
    stoppedAt: number;
    /** Paid back since the stop (capital and profit withdrawals). */
    paid: number;
    /** Still owed now: capital + available profit (never below zero). */
    remaining: number;
    /** What was owed at the stop: paid + remaining. */
    total: number;
    plan: ExitPlan | null;
    /** With a plan: the instalments due by now, how much should be paid by now, and the next due day. */
    dueCount: number;
    expectedPaid: number;
    behind: number;
    nextDueAt: number | null;
    done: boolean;
};

const DAY = 86_400_000;
const r2 = (v: number) => Math.round(v * 100) / 100;

export const isStopped = (inv: Pick<ExitInvestor, 'stoppedAt' | 'isManager'> | null | undefined): boolean =>
    Boolean(inv && !inv.isManager && Number(inv.stoppedAt) > 0);

/** A plan as typed: 1–24 instalments, one every 1–365 days; anything else is no plan. */
export function cleanExitPlan(installments: unknown, everyDays: unknown): ExitPlan | null {
    const n = Math.floor(Number(installments));
    const d = Math.floor(Number(everyDays));
    if (!(n >= 1 && n <= 24 && d >= 1 && d <= 365)) return null;
    return { installments: n, everyDays: d };
}

export function exitStatus(inv: ExitInvestor, transactions: readonly Pick<InvestorTransaction, 'investorId' | 'type' | 'amount' | 'timestamp'>[], now: number): ExitStatus | null {
    if (!isStopped(inv)) return null;
    const stoppedAt = Number(inv.stoppedAt);
    const paid = r2(transactions
        .filter((tx) => tx.investorId === inv.id && (tx.type === 'withdraw_capital' || tx.type === 'withdraw_profit') && Number(tx.timestamp) >= stoppedAt)
        .reduce((s, tx) => s + (Number(tx.amount) || 0), 0));
    const profit = Number(inv.displayAvailableProfit ?? inv.availableProfit ?? 0);
    const remaining = r2(Math.max(0, (Number(inv.capitalInvested) || 0) + Math.max(0, profit)));
    const total = r2(paid + remaining);
    const plan = inv.exitPlan ? cleanExitPlan(inv.exitPlan.installments, inv.exitPlan.everyDays) : null;
    let dueCount = 0, expectedPaid = 0, nextDueAt: number | null = null;
    if (plan) {
        // Instalment k (1…n) is due stoppedAt + k × everyDays.
        dueCount = Math.min(plan.installments, Math.max(0, Math.floor((now - stoppedAt) / (plan.everyDays * DAY))));
        expectedPaid = r2(total * dueCount / plan.installments);
        nextDueAt = dueCount < plan.installments ? stoppedAt + (dueCount + 1) * plan.everyDays * DAY : null;
    }
    const done = remaining < 1;
    return { investorId: inv.id, name: inv.name, stoppedAt, paid, remaining, total, plan, dueCount, expectedPaid, behind: done ? 0 : r2(Math.max(0, expectedPaid - paid)), nextDueAt, done };
}

/** The stopped investors with an instalment due and not paid (≥ 1 DZD behind), for the bell. */
export function exitReminders(investors: readonly ExitInvestor[], transactions: readonly Pick<InvestorTransaction, 'investorId' | 'type' | 'amount' | 'timestamp'>[], now: number): ExitStatus[] {
    return investors
        .filter((inv) => !inv.archived)
        .map((inv) => exitStatus(inv, transactions, now))
        .filter((s): s is ExitStatus => Boolean(s && s.behind >= 1));
}

// V28-3: undoing a move to the client account gives the investor his money back, so his account must be open again.
// V29-2: whatever the archive reason. « Close » pressed after the move used to replace 'moved_to_client' by 'exit_paid',
// and the undo then left him archived with money owed to him.
export function reopenAfterMoveUndone(investor: { archived?: boolean; archivedReason?: string | null }) {
    return investor.archived || investor.archivedReason === 'moved_to_client'
        ? { isActive: true, archived: false, archivedAt: null, archivedReason: null }
        : null;
}
