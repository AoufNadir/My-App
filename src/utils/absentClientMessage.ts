// V28-4 (owner, 2026-12-10): « remind me of my busy clients who have been away for long, with a kind message,
// on the home page and not as a notification ». The words are the owner's: ask how he is and why he is away,
// without drama, and never a debt, a price or any number. Nothing here is written to the database: « later »
// and « messaged today » are kept on this phone only.
import type { ReportSheetLang } from '../components/reports/ReportSheet';

const DAY = 86_400_000;
export const ABSENT_SNOOZE_DAYS = 7;
export const ABSENT_SNOOZE_KEY = 'app_absent_client_snooze';
export const ABSENT_SENT_KEY = 'app_absent_client_sent';

/** The message to the client, in the client's language. */
export function absentClientMessage(name: string, lang: ReportSheetLang): string {
    const who = name.trim();
    if (lang === 'fr')
        return [
            `Bonjour${who ? ` ${who}` : ''}, comment allez-vous ?`,
            'Ça fait un moment qu’on ne vous a pas vu, tout va bien ?',
            'Je reste à votre disposition si besoin.',
        ].join('\n');
    return [
        `السلام عليكم${who ? ` ${who}` : ''}، كيف حالك؟ إن شاء الله لاباس.`,
        'لاحظت أنك لم تمرّ علينا منذ مدة، هل كل شيء على ما يرام؟',
        'إن احتجت شيئاً فأنا في الخدمة.',
    ].join('\n');
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const browserStore = (): Store | null => {
    try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};
const readMap = (store: Store | null, key: string): Record<string, number> => {
    try {
        const parsed = JSON.parse(store?.getItem(key) || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'number' && Number.isFinite(v))) as Record<string, number>;
    } catch { return {}; }
};
/** Keeps only the entries that still matter, so the stored map never grows. */
const writeMap = (store: Store | null, key: string, map: Record<string, number>, keepAfter: number) => {
    try { store?.setItem(key, JSON.stringify(Object.fromEntries(Object.entries(map).filter(([, v]) => v > keepAfter)))); } catch { /* private mode: the card just shows again */ }
};
const startOfDay = (now: number) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** « Later »: the client leaves the card for 7 days. */
export function snoozeAbsentClient(clientId: string, now = Date.now(), store: Store | null = browserStore()) {
    const map = readMap(store, ABSENT_SNOOZE_KEY);
    map[clientId] = now + ABSENT_SNOOZE_DAYS * DAY;
    writeMap(store, ABSENT_SNOOZE_KEY, map, now);
}
/** After « send a message »: the mark « messaged today » until midnight. */
export function markAbsentClientMessaged(clientId: string, now = Date.now(), store: Store | null = browserStore()) {
    const map = readMap(store, ABSENT_SENT_KEY);
    map[clientId] = now;
    writeMap(store, ABSENT_SENT_KEY, map, startOfDay(now) - 1);
}
/** What the card shows: the clients not put off, each with whether he was messaged today. */
export function visibleAbsentClients<T extends { clientId: string }>(clients: readonly T[], now = Date.now(), store: Store | null = browserStore()): Array<T & { messagedToday: boolean }> {
    const snoozed = readMap(store, ABSENT_SNOOZE_KEY);
    const sent = readMap(store, ABSENT_SENT_KEY);
    const today = startOfDay(now);
    return clients
        .filter((c) => !((snoozed[c.clientId] ?? 0) > now))
        .map((c) => ({ ...c, messagedToday: (sent[c.clientId] ?? 0) >= today }));
}
