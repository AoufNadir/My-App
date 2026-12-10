import assert from 'node:assert/strict';
import { goalAlertRows } from '../components/dashboard/goalAlertRows';
import { ABSENT_SNOOZE_DAYS, absentClientMessage, markAbsentClientMessaged, snoozeAbsentClient, visibleAbsentClients } from './absentClientMessage';

// V28-4: the absent good clients on the home page, with a kind message. Fake names only.
const ar = absentClientMessage('Client Un', 'ar');
assert.match(ar, /^السلام عليكم Client Un، كيف حالك؟/);
assert.match(ar, /منذ مدة، هل كل شيء على ما يرام؟/);
const fr = absentClientMessage('Client Un', 'fr');
assert.match(fr, /^Bonjour Client Un, comment allez-vous \?/);
assert.match(fr, /tout va bien \?/);
for (const text of [ar, fr]) assert.doesNotMatch(text, /\d|DZD|USDT|دين|dette/, 'no number, no debt, no price');
assert.match(absentClientMessage('  ', 'ar'), /^السلام عليكم، كيف حالك؟/, 'no name: no blank');

// The phone memory: « later » for 7 days, « messaged today » until midnight.
const mem = new Map<string, string>();
const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
const DAY = 86_400_000;
const now = new Date(2026, 11, 10, 15, 0).getTime();
const clients = [{ clientId: 'a' }, { clientId: 'b' }, { clientId: 'c' }];
assert.deepEqual(visibleAbsentClients(clients, now, store).map((c) => [c.clientId, c.messagedToday]), [['a', false], ['b', false], ['c', false]]);
snoozeAbsentClient('b', now, store);
markAbsentClientMessaged('c', now, store);
assert.deepEqual(visibleAbsentClients(clients, now, store).map((c) => [c.clientId, c.messagedToday]), [['a', false], ['c', true]]);
assert.deepEqual(visibleAbsentClients(clients, now + (ABSENT_SNOOZE_DAYS - 1) * DAY, store).map((c) => c.clientId), ['a', 'c'], 'still put off on day 6');
assert.deepEqual(visibleAbsentClients(clients, now + ABSENT_SNOOZE_DAYS * DAY + 1, store).map((c) => c.clientId), ['a', 'b', 'c'], 'back after 7 days');
assert.equal(visibleAbsentClients(clients, now + DAY, store).find((c) => c.clientId === 'c')?.messagedToday, false, 'the mark ends at midnight');
mem.set('app_absent_client_snooze', 'not json');
assert.equal(visibleAbsentClients(clients, now, store).length, 3, 'a broken memory shows everyone');
assert.equal(visibleAbsentClients(clients, now, null).length, 3, 'no storage at all');

// The bell no longer lists the absent clients (they live on the home page), and still shows the rest.
const rows = goalAlertRows({ absent: [{ clientId: 'a', name: 'Client Un', monthlyQty: 2500, daysSince: 12, usualGapDays: 4 }], stock: { needed: 3000, stock: 1000 }, lastWeek: null }, 'ar', { client: null, stock: null, week: null });
assert.deepEqual(rows.map((r) => r.item.id), ['goal-stock']);
console.log('absent client message tests passed');
