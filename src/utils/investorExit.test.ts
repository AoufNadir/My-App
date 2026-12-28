import assert from 'node:assert/strict';
import { deriveInvestorEconomics } from '../hooks/useInvestorEconomics';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InvestorExitCard } from '../components/investor-details/InvestorExitSection';
import { LanguageProvider } from '../contexts/LanguageContext';
import { cleanExitPlan, exitReminders, exitStatus, reopenAfterMoveUndone } from './investorExit';
import type { Investor, InvestorTransaction, Tx } from '../types';

// V28-1: a stopped investor takes no share after the stop; before it, nothing changes. Fake figures only.
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const inv = (id: string, capital: number, extra: Partial<Investor> = {}): Investor => ({ id, name: id, entryDate: new Date(0).toISOString(), capitalInvested: capital, initialCapital: capital, sharePercentage: 0, totalProfit: 0, withdrawnProfit: 0, availableProfit: 0, isActive: true, ...extra } as Investor);
const tx = (id: string, type: 'buy' | 'sell', quantity: number, price: number, ts: number): Tx => ({ id, type, quantity, timestamp: ts, date: '', time: '', currency: 'USDT', ...(type === 'buy' ? { price, total: price * quantity } : { sell: price }) } as unknown as Tx);
const ops = [tx('b1', 'buy', 1000, 250, T0), tx('s1', 'sell', 100, 260, T0 + 10 * DAY), tx('s2', 'sell', 100, 260, T0 + 30 * DAY)];
const run = (stoppedAt?: number) => deriveInvestorEconomics({
    investors: [inv('M', 100_000, { isManager: true }), inv('A', 100_000, stoppedAt ? { stoppedAt } : {})],
    investorTransactions: [], transactions: ops, managerFeePercentage: '30',
});
const by = (r: ReturnType<typeof run>, id: string) => r.derivedInvestors.find((i) => i.id === id)!;

// Without a stop: A gets half of 70 % of each 1 000 profit = 350 + 350.
const before = run();
assert.equal(by(before, 'A').totalProfit, 700);
// Stopped between the two sales: the first share stays, the second goes to the manager.
const stopped = run(T0 + 20 * DAY);
assert.equal(by(stopped, 'A').totalProfit, 350);
assert.equal(by(stopped, 'A').sharePercentage, 0);
assert.equal(by(stopped, 'M').totalProfit + by(stopped, 'A').totalProfit, by(before, 'M').totalProfit + by(before, 'A').totalProfit, 'no dinar lost or created');
// Stopped after every sale: nothing changes.
assert.equal(by(run(T0 + 40 * DAY), 'A').totalProfit, 700);

// Status: owed 100 000 + 350, plan of 4 every 30 days.
const it: InvestorTransaction[] = [{ id: 'w1', investorId: 'A', type: 'withdraw_profit', amount: 350, timestamp: T0 + 25 * DAY, date: '', time: '' }];
const st = exitStatus({ id: 'A', name: 'A', stoppedAt: T0 + 20 * DAY, exitPlan: { installments: 4, everyDays: 30 }, capitalInvested: 100_000, availableProfit: 0 }, it, T0 + 85 * DAY)!;
assert.equal(st.paid, 350);
assert.equal(st.remaining, 100_000);
assert.equal(st.total, 100_350);
assert.equal(st.dueCount, 2);
assert.equal(st.behind, 50_175 - 350);
assert.equal(exitReminders([{ id: 'A', name: 'A', stoppedAt: T0 + 20 * DAY, exitPlan: { installments: 4, everyDays: 30 }, capitalInvested: 100_000 }], it, T0 + 85 * DAY).length, 1);
assert.equal(exitStatus({ id: 'A', name: 'A', stoppedAt: T0, capitalInvested: 0, availableProfit: 0 }, it, T0)!.done, true);
assert.equal(exitStatus({ id: 'A', name: 'A', capitalInvested: 5 }, [], T0), null);
assert.equal(exitStatus({ id: 'M', name: 'M', isManager: true, stoppedAt: T0 }, [], T0), null);
assert.equal(cleanExitPlan('0', '30'), null);
assert.deepEqual(cleanExitPlan('4', '30'), { installments: 4, everyDays: 30 });

// V29-2: undoing a move to the client account reopens him, also when « close » replaced the archive reason.
const open = { isActive: true, archived: false, archivedAt: null, archivedReason: null };
assert.deepEqual(reopenAfterMoveUndone({ archived: true, archivedReason: 'moved_to_client' }), open);
assert.deepEqual(reopenAfterMoveUndone({ archived: true, archivedReason: 'exit_paid' }), open);
assert.equal(reopenAfterMoveUndone({ archived: false }), null);
// …and an archived investor has no « close » button left; one who is paid but still open has it.
const done = { stoppedAt: T0, total: 100, paid: 100, remaining: 0, done: true, behind: 0, plan: null, nextDueAt: null } as never;
const card = (archived: boolean) => renderToStaticMarkup(createElement(LanguageProvider, null, createElement(InvestorExitCard, { status: done, archived, onPay: () => undefined, onClose: () => undefined })));
assert.ok(card(false).includes('investor-exit-close'));
assert.ok(!card(true).includes('investor-exit-close'));
console.log('investorExit ok');
