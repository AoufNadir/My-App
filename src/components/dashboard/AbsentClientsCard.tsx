import { Fragment, useState } from 'react';
import { SectionCard } from '../cards';
import { Button } from '../ui/Button';
import { WhatsAppIcon } from '../icons/WhatsAppIcon';
import type { AbsentClient } from '../../services/goalAlerts';
import { clientReportLanguage } from '../reports/reportLanguage';
import { formatWaNumber, openWhatsAppChooser, openWhatsAppMessenger } from '../../utils/whatsapp';
import { absentClientMessage, markAbsentClientMessaged, snoozeAbsentClient, visibleAbsentClients } from '../../utils/absentClientMessage';

export type AbsentClientRow = AbsentClient & { name: string; phone?: string };

const n = (v: number) => <bdi dir="ltr" className="tabular-nums">{Math.round(v).toLocaleString('fr-FR').replace(/[  ]/g, ' ')}</bdi>;
const W = {
    ar: {
        title: '⭐ عملاء غابوا عنك',
        away: (d: number) => <>غائب منذ {n(d)} يوماً</>,
        usual: (g: number, q: number) => <>يشتري عادة كل {n(g)} أيام · {n(q)} USDT في الشهر</>,
        send: 'أرسل رسالة',
        later: 'لاحقاً',
        sent: '✓ راسلته اليوم',
    },
    fr: {
        title: '⭐ Clients qui ne passent plus',
        away: (d: number) => <>absent depuis {n(d)} jours</>,
        usual: (g: number, q: number) => <>achète d’habitude tous les {n(g)} jours · {n(q)} USDT par mois</>,
        send: 'Envoyer un message',
        later: 'Plus tard',
        sent: '✓ Contacté aujourd’hui',
    },
};

/**
 * V28-4: the busy clients who have been away for long, on the home page (not in the bell). A kind message opens
 * in WhatsApp in the client's language; « later » hides him 7 days on this phone. Read only: nothing is written.
 */
export function AbsentClientsCard({ clients, lang, onOpenClient }: { clients: readonly AbsentClientRow[]; lang: 'ar' | 'fr'; onOpenClient?: (id: string) => void }) {
    const [, redraw] = useState(0);
    const rows = visibleAbsentClients(clients);
    if (!rows.length) return null;
    const w = W[lang];
    const send = (c: AbsentClientRow) => {
        const text = absentClientMessage(c.name, clientReportLanguage(c.clientId));
        if (c.phone && formatWaNumber(c.phone)) openWhatsAppMessenger(c.phone, text);
        else openWhatsAppChooser(text);
        markAbsentClientMessaged(c.clientId);
        redraw((v) => v + 1);
    };
    const later = (id: string) => { snoozeAbsentClient(id); redraw((v) => v + 1); };
    return (<SectionCard title={w.title} flush>
      <ul className="divide-y divide-border">
        {rows.map((c) => (<Fragment key={c.clientId}>
          <li className="px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <button type="button" onClick={onOpenClient ? () => onOpenClient(c.clientId) : undefined} className="min-w-0 truncate text-start text-sm font-bold text-neutral-900">{c.name}</button>
              <span className="shrink-0 text-xs font-semibold text-financial-debt">{w.away(c.daysSince)}</span>
            </div>
            <p className="mt-0.5 text-xs text-neutral-500">{w.usual(c.usualGapDays, c.monthlyQty)}</p>
            <div className="mt-2 flex items-center gap-2">
              {c.messagedToday
                ? <span className="text-xs font-bold text-financial-profit">{w.sent}</span>
                : <Button type="button" size="sm" variant="success" onClick={() => send(c)}><WhatsAppIcon className="h-4 w-4"/>{w.send}</Button>}
              <Button type="button" size="sm" variant="ghost" onClick={() => later(c.clientId)}>{w.later}</Button>
            </div>
          </li>
        </Fragment>))}
      </ul>
    </SectionCard>);
}
