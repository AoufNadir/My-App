import React, { useState } from 'react';
import { Button } from '../ui/Button';
import { SearchableSelect } from '../ui/SearchableSelect';
import { useLanguage } from '../../contexts/LanguageContext';
import { cleanExitPlan, type ExitPlan, type ExitStatus } from '../../utils/investorExit';

// V28-1 (owner): « إيقاف المستثمر ». Before: one row that opens the stop window (what he is owed, an optional plan).
// After: what is paid and what is left, the next instalment, a button to pay one, and « close » once all is paid.

const fmt = (v: number) => Math.round(v).toLocaleString('fr-FR').replace(/ | /g, ' ');
const N = ({ v, u }: { v: number; u?: boolean }) => <bdi dir="ltr" className="whitespace-nowrap tabular-nums">{fmt(v)}{u ? " DZD" : ""}</bdi>;
const day = (ts: number) => { const d = new Date(ts); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };

const W = {
    ar: {
        stop: 'إيقاف المستثمر', stopHint: 'طلب سحب ماله: لا ربح ولا خسارة له بعد اليوم، ويُدفع له على فترات',
        title: 'إيقاف المستثمر', owed: 'ما له اليوم', capital: 'رأس المال', profit: 'أرباح لم يسحبها',
        rule: 'من لحظة الإيقاف لا يأخذ نصيباً من الأرباح ولا يتحمّل خسارة، ونصيبه يعود إلى بقية الشركاء. لا يمكن التراجع.',
        plan: 'خطة الدفع (اختيارية)', count: 'عدد الدفعات', every: 'كل كم يوماً', planLine: (n: number, d: number, each: number) => <>دفعة نحو <N v={each} u/> كل <bdi dir="ltr">{d}</bdi> يوماً، <bdi dir="ltr">{n}</bdi> مرات</>,
        badPlan: 'الخطة: من 1 إلى 24 دفعة، كل 1 إلى 365 يوماً، أو اتركها فارغة.',
        confirm: 'أوقفه', cancel: 'إلغاء',
        stoppedOn: (d: string) => `متوقف منذ ${d}`, paid: 'سُدّد', left: 'الباقي', of: 'من',
        next: (d: string) => `الدفعة التالية: ${d}`, behind: 'متأخر بـ', pay: 'سدّد دفعة', done: 'سُدّد كل ماله', close: 'أغلق حسابه وأرشفه',
        noPlan: 'بلا خطة: ادفع متى شئت',
    },
    fr: {
        stop: 'Arrêter l’investisseur', stopHint: 'Il reprend son argent : plus de gain ni de perte après aujourd’hui, remboursé par tranches',
        title: 'Arrêter l’investisseur', owed: 'Ce qui lui revient aujourd’hui', capital: 'Capital', profit: 'Bénéfices non retirés',
        rule: 'Dès l’arrêt, il ne prend plus de part des bénéfices et ne supporte aucune perte ; sa part revient aux autres associés. Irréversible.',
        plan: 'Plan de remboursement (facultatif)', count: 'Nombre de tranches', every: 'Tous les combien de jours', planLine: (n: number, d: number, each: number) => <>Environ <N v={each} u/> tous les <bdi dir="ltr">{d}</bdi> jours, <bdi dir="ltr">{n}</bdi> fois</>,
        badPlan: 'Plan : 1 à 24 tranches, tous les 1 à 365 jours, ou laissez vide.',
        confirm: 'Arrêter', cancel: 'Annuler',
        stoppedOn: (d: string) => `Arrêté depuis le ${d}`, paid: 'Remboursé', left: 'Reste', of: 'sur',
        next: (d: string) => `Prochaine tranche : ${d}`, behind: 'En retard de', pay: 'Payer une tranche', done: 'Tout lui a été remboursé', close: 'Clôturer et archiver',
        noPlan: 'Sans plan : payez quand vous voulez',
    },
};

export function InvestorStopRow({ capital, profit, onStop }: { capital: number; profit: number; onStop: (plan: ExitPlan | null) => Promise<boolean> | boolean }) {
    const { lang } = useLanguage();
    const w = W[lang];
    const [open, setOpen] = useState(false);
    const [count, setCount] = useState('');
    const [every, setEvery] = useState('');
    const [busy, setBusy] = useState(false);
    const owed = Math.max(0, capital) + Math.max(0, profit);
    const typed = count.trim() !== '' || every.trim() !== '';
    const plan = typed ? cleanExitPlan(count, every) : null;
    const bad = typed && !plan;
    const input = 'mt-1 h-11 w-full rounded-button border border-border bg-surface px-3 text-sm text-neutral-900';
    return (<>
      <button type="button" data-testid="investor-stop" onClick={() => setOpen(true)} className="flex min-h-14 w-full items-center gap-3 border-t border-border px-4 py-3 text-start">
        <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-financial-loss-bg text-financial-loss">⏹</span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-financial-loss">{w.stop}</span><span className="block text-xs text-neutral-500">{w.stopHint}</span></span>
      </button>
      {open && (<div role="dialog" aria-modal="true" aria-label={w.title} className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={() => !busy && setOpen(false)}>
          <div data-testid="investor-stop-sheet" className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto rounded-t-card bg-surface p-4 sm:rounded-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-neutral-900">{w.title}</h3>
            <div className="rounded-card border border-border p-3">
              <div className="flex justify-between text-sm"><span className="text-neutral-600">{w.capital}</span><span className="font-semibold"><N v={Math.max(0, capital)} u/></span></div>
              <div className="mt-1 flex justify-between text-sm"><span className="text-neutral-600">{w.profit}</span><span className="font-semibold"><N v={Math.max(0, profit)} u/></span></div>
              <div className="mt-2 flex justify-between border-t border-border pt-2 text-sm font-bold"><span>{w.owed}</span><span><N v={owed} u/></span></div>
            </div>
            <p className="rounded-button bg-financial-debt-bg px-3 py-2 text-xs font-semibold text-financial-debt">{w.rule}</p>
            <p className="text-sm font-semibold text-neutral-800">{w.plan}</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="block"><span className="block text-xs text-neutral-600">{w.count}</span><input value={count} onChange={(e) => setCount(e.target.value)} inputMode="numeric" dir="ltr" placeholder="4" className={input}/></label>
              <label className="block"><span className="block text-xs text-neutral-600">{w.every}</span><input value={every} onChange={(e) => setEvery(e.target.value)} inputMode="numeric" dir="ltr" placeholder="30" className={input}/></label>
            </div>
            {plan && <p className="text-xs text-neutral-600">{w.planLine(plan.installments, plan.everyDays, owed / plan.installments)}</p>}
            {bad && <p role="alert" className="text-xs font-semibold text-financial-loss">{w.badPlan}</p>}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{w.cancel}</Button>
              <Button type="button" data-testid="investor-stop-confirm" disabled={busy || bad} onClick={async () => { setBusy(true); const ok = await onStop(plan); setBusy(false); if (ok) setOpen(false); }} className="bg-financial-loss font-bold text-white">{w.confirm}</Button>
            </div>
          </div>
        </div>)}
    </>);
}

export function InvestorExitCard({ status, onPay, onClose }: { status: ExitStatus; onPay: () => void; onClose: () => void }) {
    const { lang } = useLanguage();
    const w = W[lang];
    const pct = status.total > 0 ? Math.min(100, Math.round((status.paid / status.total) * 100)) : 100;
    return (<section data-testid="investor-exit" className="space-y-2 rounded-card border-2 border-financial-debt/40 bg-surface p-4">
      <p className="text-sm font-bold text-financial-debt">⏹ {w.stoppedOn(day(status.stoppedAt))}</p>
      <div className="flex items-end justify-between gap-2">
        <span className="text-xs text-neutral-600">{w.paid} <N v={status.paid}/> {w.of} <N v={status.total} u/></span>
        <span className="text-end"><span className="block text-xs text-neutral-500">{w.left}</span><span className="text-lg font-bold text-neutral-900"><N v={status.remaining} u/></span></span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-muted"><div className="h-full bg-financial-profit" style={{ width: `${pct}%` }}/></div>
      {status.done ? (<>
          <p className="text-sm font-semibold text-financial-profit">✓ {w.done}</p>
          <Button type="button" data-testid="investor-exit-close" onClick={onClose} className="w-full font-bold">{w.close}</Button>
        </>) : (<>
          <p className="text-xs text-neutral-600">{status.plan ? (status.nextDueAt ? w.next(day(status.nextDueAt)) : '') : w.noPlan}</p>
          {status.behind >= 1 && <p role="alert" className="text-xs font-bold text-financial-loss">{w.behind} <N v={status.behind} u/></p>}
          <Button type="button" data-testid="investor-exit-pay" onClick={onPay} className="w-full font-bold">{w.pay}</Button>
        </>)}
    </section>);
}

// V28-2 (owner): the same person as a client. Linked, the page shows what he is owed as an investor, what he owes as a
// client, and the net; « déduire » records the offset (no cash moves) only when the owner presses it.
const L = {
    ar: {
        link: 'اربطه بحسابه كعميل', linkHint: 'إن كان له حساب عميل عندك، يظهر الصافي بين الحسابين', choose: 'اختر العميل', search: 'ابحث عن العميل…', noResult: 'لا نتيجة', save: 'اربط', unlink: 'ألغِ الربط',
        title: (name: string) => `حسابه كعميل: ${name}`, owedInv: 'له كمستثمر', owesCli: 'عليه كعميل', hasCli: 'له كعميل', net: 'الصافي له', netOwes: 'الصافي عليه',
        offset: (v: React.ReactNode) => <>اخصم دَينه من ماله ({v})</>, offsetNote: 'تسجيل في الحسابين معاً، بلا أي حركة في الصندوق أو BaridiMob.', amount: 'المبلغ', confirm: 'أكّد الخصم', cancel: 'إلغاء', nothing: 'لا دَين عليه كعميل',
    },
    fr: {
        link: 'Lier à son compte client', linkHint: 'S’il a aussi un compte client, le net des deux comptes s’affiche', choose: 'Choisir le client', search: 'Rechercher un client…', noResult: 'Aucun résultat', save: 'Lier', unlink: 'Délier',
        title: (name: string) => `Son compte client : ${name}`, owedInv: 'Lui revient (investisseur)', owesCli: 'Il doit (client)', hasCli: 'Lui revient (client)', net: 'Net en sa faveur', netOwes: 'Net qu’il doit',
        offset: (v: React.ReactNode) => <>Déduire sa dette de son argent ({v})</>, offsetNote: 'Écrit dans les deux comptes, sans mouvement de caisse ni BaridiMob.', amount: 'Montant', confirm: 'Confirmer la déduction', cancel: 'Annuler', nothing: 'Aucune dette client',
    },
};

export function InvestorClientLink({ owed, client, clients, onLink, onOffset }: {
    owed: number;
    client: { id: string; name: string; balance: number } | null;
    clients: { id: string; name: string }[];
    onLink: (clientId: string | null) => Promise<boolean> | boolean;
    onOffset: (amount: number) => Promise<boolean> | boolean;
}) {
    const { lang } = useLanguage();
    const w = L[lang];
    const [picking, setPicking] = useState(false);
    const [chosen, setChosen] = useState('');
    const [offsetOpen, setOffsetOpen] = useState(false);
    const [amount, setAmount] = useState('');
    const [busy, setBusy] = useState(false);
    if (!client) {
        return (<section data-testid="investor-client-link" className="rounded-card border border-border bg-surface p-4">
          {!picking ? (<button type="button" onClick={() => setPicking(true)} className="w-full text-start">
              <span className="block text-sm font-semibold text-primary">🔗 {w.link}</span>
              <span className="block text-xs text-neutral-500">{w.linkHint}</span>
            </button>) : (<div className="space-y-2">
              <SearchableSelect value={chosen} onChange={setChosen} options={clients.map((c) => ({ value: c.id, label: c.name }))} fieldClassName="h-11 w-full rounded-button border border-border bg-surface px-3 text-sm" searchPlaceholder={w.search} emptyOptionLabel={w.choose} noResultsLabel={w.noResult}/>
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" variant="ghost" onClick={() => setPicking(false)}>{w.cancel}</Button>
                <Button type="button" disabled={!chosen || busy} onClick={async () => { setBusy(true); await onLink(chosen); setBusy(false); setPicking(false); }}>{w.save}</Button>
              </div>
            </div>)}
        </section>);
    }
    const debt = Math.max(0, -client.balance);
    const net = owed + client.balance;
    const maxOffset = Math.min(debt, owed);
    const typed = Number(amount.replace(/\s/g, '').replace(',', '.'));
    const valid = typed > 0 && typed <= maxOffset + 0.005;
    return (<section data-testid="investor-client-link" className="space-y-2 rounded-card border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold text-neutral-900">🔗 {w.title(client.name)}</p>
        <button type="button" onClick={() => onLink(null)} className="text-xs text-neutral-500 underline">{w.unlink}</button>
      </div>
      <div className="flex justify-between text-sm"><span className="text-neutral-600">{w.owedInv}</span><span className="font-semibold"><N v={owed} u/></span></div>
      <div className="flex justify-between text-sm"><span className="text-neutral-600">{client.balance < 0 ? w.owesCli : w.hasCli}</span><span className={`font-semibold ${client.balance < 0 ? 'text-financial-debt' : ''}`}><N v={Math.abs(client.balance)} u/></span></div>
      <div className="flex justify-between border-t border-border pt-2 text-sm font-bold"><span>{net >= 0 ? w.net : w.netOwes}</span><span><N v={Math.abs(net)} u/></span></div>
      {debt < 1 ? <p className="text-xs text-neutral-500">{w.nothing}</p> : !offsetOpen ? (
        <Button type="button" data-testid="investor-offset" onClick={() => { setAmount(String(Math.round(maxOffset * 100) / 100)); setOffsetOpen(true); }} className="w-full font-bold">{w.offset(<N v={maxOffset} u/>)}</Button>
      ) : (<div className="space-y-2">
          <label className="block"><span className="block text-xs text-neutral-600">{w.amount}</span>
            <div className="mt-1 flex gap-2">
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" dir="ltr" className="h-11 min-w-0 flex-1 rounded-button border border-border bg-surface px-3 text-sm"/>
              <button type="button" onClick={() => setAmount(String(Math.round(maxOffset * 100) / 100))} className="h-11 shrink-0 rounded-button border border-primary px-3 text-xs font-bold text-primary">MAX</button>
            </div></label>
          <p className="text-xs text-neutral-500">{w.offsetNote}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="ghost" onClick={() => setOffsetOpen(false)}>{w.cancel}</Button>
            <Button type="button" data-testid="investor-offset-confirm" disabled={!valid || busy} onClick={async () => { setBusy(true); const ok = await onOffset(typed); setBusy(false); if (ok) setOffsetOpen(false); }} className="font-bold">{w.confirm}</Button>
          </div>
        </div>)}
    </section>);
}
