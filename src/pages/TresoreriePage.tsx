import { EXTRA_CURRENCY_CODES, TRADE_CURRENCY_CODES, type TradeCurrencyCode } from '../currency/tradeCurrencies';
import { Fragment, lazy, Suspense, useMemo, useState } from 'react';
import { TreasuryCard, TreasuryTx } from '../types';
import { TreasurySummarySection } from '../components/treasury/TreasurySummarySection';
import { TreasuryCollectionsSection } from '../components/treasury/TreasuryCollectionsSection';
import { InventorySection } from '../components/treasury/InventorySection';
import { useInventoryChecks } from '../hooks/useInventoryChecks';
import { MovementReviewSection } from '../components/treasury/MovementReviewSection';
import { useMovementReasons } from '../hooks/useMovementReasons';
import { useDeliveries } from '../hooks/useDeliveries';
import { awaitedFromSuppliers, deliveryStates, operationQuantities, reservedForClients } from '../utils/deferredDelivery';
import type { ReviewRow } from '../utils/movementReason';
import { inventoryExpected, listBalanceCorrections, type InventoryRow } from '../utils/inventoryCheck';
import type { InvestigatorAction } from '../utils/inventoryInvestigator';
import { HeroCard, ListRow, SectionCard } from '../components/cards';
import { CurrencyAmount } from '../components/financial/CurrencyAmount';
import { ArrowDownLeftIcon } from '../components/icons/ArrowDownLeftIcon';
import { ReportButton } from '../components/reports/ReportButton';
import { ArrowUpRightIcon } from '../components/icons/ArrowUpRightIcon';
import { LandmarkIcon } from '../components/icons/LandmarkIcon';
import { BanknotesIcon } from '../components/icons/BanknotesIcon';
import { EmptyState } from '../components/ui/EmptyState';
import { useLanguage } from '../contexts/LanguageContext';
import type { CapitalSnapshot } from '../utils/capitalSnapshot';
const TreasuryReportDialog = lazy(() => import('../components/reports/documents/DocumentReportDialogs').then((module) => ({ default: module.TreasuryReportDialog })));

/** Mirrors the wallet resolution used for the Caisse/BaridiMob balances in useAppData. */
function isCashWalletMovement(tx: TreasuryTx): boolean {
    const raw = tx as TreasuryTx & { asset?: string };
    const source = String(raw.source || '').toLowerCase();
    return source.includes('caisse')
        || source.includes('baridi')
        || raw.asset === 'DZD-Caisse'
        || raw.asset === 'DZD-Baridi';
}

/** Rows of the treasury PDF: cash movements only, newest first, like the balances. */
export function treasuryPdfRows(treasuryTransactions: TreasuryTx[]) {
    return treasuryTransactions
        .filter((tx) => tx.type !== 'Transfer' && isCashWalletMovement(tx))
        .sort((a, b) => b.timestamp - a.timestamp)
        .map((tx) => ({
            date: tx.date,
            time: tx.time,
            type: tx.type,
            source: tx.source ?? '',
            amount: Number(tx.amount || 0),
            notes: tx.notes ?? '',
            origin: tx.origin,
            timestamp: tx.timestamp,
        }));
}

const isMoneyIn = (tx: TreasuryTx) => tx.type === 'Ajout' || tx.type === 'Adjustment (+)';
const MOVEMENT_LABEL_KEYS: Partial<Record<TreasuryTx['type'], string>> = {
    'Ajout': 'treasury.inShort',
    'Retrait': 'treasury.outShort',
    'Adjustment (+)': 'treasury.adjustmentIn',
    'Adjustment (-)': 'treasury.adjustmentOut',
};
const WALLET_LABEL_KEYS: Record<string, string> = { Caisse: 'transactions.cash', BaridiMob: 'transactions.baridi' };

const MOVEMENTS_SHOWN = 5;

type TresoreriePageProps = {
    caisseBalance: number;
    /** V15-2c: the owner's other dinar accounts, by id */
    otherCashBalances?: Record<string, number>;
    baridiBalance: number;
    investorBreakdown?: { capital: number; profits: number; total: number };
    capitalSnapshot: CapitalSnapshot;
    openTreasuryModal: () => void;
    treasuryCards: TreasuryCard[];
    openTreasuryCardModal: (card?: TreasuryCard) => void;
    setTreasuryCardToDelete: (card: TreasuryCard | null) => void;
    openTreasuryBalanceEditModal: (asset: 'Caisse' | 'BaridiMob') => void;
    openDeliveryExpenseModal?: () => void;
    treasuryTransactions?: TreasuryTx[];
    /** Inventory (V5-2): the user document, to save counts. Without it the section is not shown. */
    userDocRef?: any;
    setAlert?: (message: string) => void;
    portfolioStats?: { usdt?: { available?: number; locked?: number }; eur?: { available?: number; locked?: number }; rmb?: { available?: number } };
    /** Portfolio (USDT/EUR) operations, whose balance corrections the monthly list shows */
    transactions?: any[];
    /** False while the figures come from the phone's cache */
    inventoryReady?: boolean;
    /** Opens the existing balance correction window, prefilled for this gap */
    onCorrectInventory?: (row: InventoryRow) => void;
    /** V5-3: a button of the investigator asks the app to open a window, filled in */
    onInvestigate?: (action: InvestigatorAction) => void;
    /** V7-2: the client rows (to tell which movements already reach a client) and what attaching a movement to a client opens */
    clientTransactionsDzd?: Array<{ linkedTxId?: string }>;
    onLinkMovementToClient?: (tx: TreasuryTx) => void;
    /** V30-3: the capital is on the investors page; one row leads there */
    onOpenInvestors?: () => void;
    /** Tests only: opens the list of movements */
    initialShowAllMovements?: boolean;
    [key: string]: any;
};
export function TresoreriePage({ caisseBalance, baridiBalance, otherCashBalances, capitalSnapshot, treasuryCards, openTreasuryCardModal, setTreasuryCardToDelete, openTreasuryBalanceEditModal, openDeliveryExpenseModal, treasuryTransactions = [], userDocRef, setAlert, portfolioStats, transactions = [], inventoryReady = true, onCorrectInventory, onInvestigate, clientTransactionsDzd = [], onLinkMovementToClient, onOpenInvestors, initialShowAllMovements = false }: TresoreriePageProps) {
    const { t } = useLanguage();
    const weekdays = t('common.weekdaysNarrow') as unknown as string[];

    // Last 7 days cash flow
    const weeklyFlow = useMemo(() => {
        const now = new Date();
        const result = Array.from({ length: 7 }, (_, i) => {
            const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (6 - i));
            d.setHours(0, 0, 0, 0);
            const dayStart = d.getTime();
            const dayEnd = dayStart + 86_400_000 - 1;
            const dow = d.getDay();
            return { dayStart, dayEnd, weekday: dow === 0 ? 6 : dow - 1, isToday: i === 6, cashIn: 0, cashOut: 0 };
        });
        for (const tx of treasuryTransactions) {
            if (!tx.timestamp) continue;
            const slot = result.find((r) => tx.timestamp >= r.dayStart && tx.timestamp <= r.dayEnd);
            if (!slot) continue;
            // Only movements of the Caisse/BaridiMob wallets are cash flow; personal
            // expenses paid from the USDT/EUR wallets carry no cash source.
            if (!isCashWalletMovement(tx)) continue;
            const amount = Number(tx.amount || 0);
            if (tx.type === 'Ajout' || tx.type === 'Adjustment (+)') slot.cashIn += amount;
            else if (tx.type === 'Retrait' || tx.type === 'Adjustment (-)') slot.cashOut += amount;
        }
        const maxVal = Math.max(...result.flatMap((r) => [r.cashIn, r.cashOut]), 1);
        return { days: result, maxVal, totalIn: result.reduce((s, r) => s + r.cashIn, 0), totalOut: result.reduce((s, r) => s + r.cashOut, 0) };
    }, [treasuryTransactions]);
    const recentTxs = useMemo(() => {
        return [...treasuryTransactions]
            .filter((tx) => tx.type !== 'Transfer' && isCashWalletMovement(tx) && !tx.origin?.startsWith('investor') && !tx.origin?.startsWith('personal'))
            .sort((a, b) => b.timestamp - a.timestamp)
            .slice(0, 12);
    }, [treasuryTransactions]);

    // Inventory (V5-2): what the books say, the saved counts, and the corrections already made.
    const inventoryEnabled = Boolean(userDocRef && onCorrectInventory);
    const { checks: inventoryChecks, saveCheck: saveInventoryCheck, deleteCheck: deleteInventoryCheck } = useInventoryChecks(
        userDocRef, inventoryEnabled, () => setAlert?.(t('inventory.saveFailed') as string));
    // V12-2: USDT/EUR sold and not sent yet are still in the wallet: the count expects them too.
    const { docs: deliveryDocs } = useDeliveries(userDocRef, inventoryEnabled);
    const reserved = useMemo(() => {
        const ids = operationQuantities(transactions ?? []);
        const states = deliveryStates(deliveryDocs, ids);
        const owed = reservedForClients(states);
        const awaited = awaitedFromSuppliers(states);
        // Owed to clients is still in the wallet (+); awaited from suppliers is in the books, not yet in the wallet (−).
        return Object.fromEntries(TRADE_CURRENCY_CODES.map((code) => [code, (owed[code] ?? 0) - (awaited[code] ?? 0)])) as Record<TradeCurrencyCode, number>;
    }, [deliveryDocs, transactions]);
    const inventoryExpectedNow = useMemo(() => inventoryExpected({
        caisse: caisseBalance,
        baridi: baridiBalance,
        usdtAvailable: (portfolioStats?.usdt?.available ?? 0) + reserved.USDT,
        usdtLocked: portfolioStats?.usdt?.locked ?? 0,
        eurAvailable: (portfolioStats?.eur?.available ?? 0) + reserved.EUR,
        eurLocked: portfolioStats?.eur?.locked ?? 0,
        extraAvailable: Object.fromEntries(EXTRA_CURRENCY_CODES.map((code) => [code, Number((portfolioStats as Record<string, { available?: number } | undefined> | undefined)?.[code.toLowerCase()]?.available ?? 0) + reserved[code]])),
        otherCash: otherCashBalances,
    }), [caisseBalance, baridiBalance, portfolioStats, reserved, otherCashBalances]);
    // Money movements typed by hand that nothing explains (V7-2).
    const movementReviewEnabled = Boolean(userDocRef && onLinkMovementToClient);
    const { reasons: movementReasons, saveReason: saveMovementReason } = useMovementReasons(
        userDocRef, movementReviewEnabled, () => setAlert?.(t('movementReview.saveFailed') as string));
    const linkMovementToClient = (row: ReviewRow) => {
        const tx = treasuryTransactions.find((candidate) => candidate.id === row.id);
        if (tx)
            onLinkMovementToClient?.(tx);
    };
    const balanceCorrections = useMemo(() => listBalanceCorrections(treasuryTransactions, transactions), [treasuryTransactions, transactions]);

    // V30-3: the five latest first, the others on request.
    const [showAllMovements, setShowAllMovements] = useState(initialShowAllMovements);
    const shownTxs = showAllMovements ? recentTxs : recentTxs.slice(0, MOVEMENTS_SHOWN);

    // The treasury report: its movements and balances are fixed when the window opens.
    const [report, setReport] = useState<{ rows: ReturnType<typeof treasuryPdfRows>; balances: { caisse: number; baridi: number; accounts?: Record<string, number> } } | null>(null);
    const exportPdf = () => setReport({ rows: treasuryPdfRows(treasuryTransactions), balances: { caisse: caisseBalance, baridi: baridiBalance, accounts: otherCashBalances } });

    return (<div className="anim-page-in flex flex-col gap-3">
      {/* V30-3: the money first. The capital is on the investors page. */}
      <HeroCard label={t('finance.liquidity')} value={capitalSnapshot.cashTotal}/>
      <TreasurySummarySection caisseBalance={caisseBalance} baridiBalance={baridiBalance} otherCashBalances={otherCashBalances} dettesAbs={capitalSnapshot.receivables} totalAvances={capitalSnapshot.clientAdvances} openDeliveryExpenseModal={openDeliveryExpenseModal} deliveryExpenseLabel={t('delivery.addExpense') as string}/>

      {inventoryEnabled && (<div id="inventory" className="scroll-mt-20"><InventorySection expected={inventoryExpectedNow} checks={inventoryChecks} corrections={balanceCorrections} ready={inventoryReady} onSave={(data) => { saveInventoryCheck(data); }} onDelete={deleteInventoryCheck} onCorrect={(row) => onCorrectInventory?.(row)} treasuryTransactions={treasuryTransactions} portfolioTransactions={transactions} onInvestigate={onInvestigate}/></div>)}

      {movementReviewEnabled && (<div id="movement-review" className="scroll-mt-20"><MovementReviewSection treasuryTransactions={treasuryTransactions} portfolioTransactions={transactions} clientRows={clientTransactionsDzd} reasons={movementReasons} ready={inventoryReady} onWriteReason={saveMovementReason} onLinkClient={linkMovementToClient}/></div>)}

      <SectionCard title={t('treasury.recentMovements')} flush actions={recentTxs.length > 0 ? <ReportButton variant="section" onClick={exportPdf}/> : undefined}>
        {recentTxs.length === 0 ? (<EmptyState icon={<BanknotesIcon className="w-5 h-5"/>} title={t('emptyStates.mouvement.title')} subtitle={t('emptyStates.mouvement.subtitle')}/>) : shownTxs.map((tx) => {
            const isIn = isMoneyIn(tx);
            const amount = Number(tx.amount || 0);
            const labelKey = MOVEMENT_LABEL_KEYS[tx.type];
            const walletKey = tx.source ? WALLET_LABEL_KEYS[tx.source] : undefined;
            const wallet = walletKey ? t(walletKey) : (tx.source ?? '—');
            return (<Fragment key={tx.id}>
                <ListRow icon={isIn ? <ArrowDownLeftIcon className="h-5 w-5"/> : <ArrowUpRightIcon className="h-5 w-5"/>} tone={isIn ? 'profit' : 'loss'} title={labelKey ? t(labelKey) : tx.type} subtitle={`${wallet} · ${tx.date}${tx.notes ? ` · ${tx.notes}` : ''}`} wrapSubtitle trailing={<CurrencyAmount value={isIn ? amount : -amount} currency="DZD" semantic="auto" size="md" decimals={0} showSign/>}/>
              </Fragment>);
        })}
        {recentTxs.length > MOVEMENTS_SHOWN && (<button type="button" onClick={() => setShowAllMovements((all) => !all)} className="flex min-h-touch w-full items-center justify-center border-t border-border text-sm font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary dark:text-primary-light">
            {showAllMovements ? t('treasury.showLess') : (t('treasury.showAllMovements') as string).replace('{n}', String(recentTxs.length))}
          </button>)}
      </SectionCard>

      {weeklyFlow.days.some((d) => d.cashIn > 0 || d.cashOut > 0) && (<SectionCard title={t('treasury.flow7Days')}>
          <div aria-hidden="true" className="flex h-20 items-end gap-1">
            {weeklyFlow.days.map((day) => {
                const inH = day.cashIn > 0 ? Math.max(6, (day.cashIn / weeklyFlow.maxVal) * 64) : 0;
                const outH = day.cashOut > 0 ? Math.max(6, (day.cashOut / weeklyFlow.maxVal) * 64) : 0;
                return (<div key={day.dayStart} className="flex h-full flex-1 flex-col items-center gap-1">
                  <div className="flex w-full flex-1 items-end justify-center gap-0.5">
                    {inH > 0 && <div className={`w-[38%] max-w-[12px] rounded-t-sm ${day.isToday ? 'bg-financial-profit' : 'bg-financial-profit/60'}`} style={{ height: `${inH}px` }}/>}
                    {outH > 0 && <div className={`w-[38%] max-w-[12px] rounded-t-sm ${day.isToday ? 'bg-financial-loss' : 'bg-financial-loss/60'}`} style={{ height: `${outH}px` }}/>}
                  </div>
                  <span className={`text-xs font-semibold leading-none ${day.isToday ? 'text-primary dark:text-primary-light' : 'text-neutral-500'}`}>{weekdays[day.weekday]}</span>
                </div>);
            })}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-neutral-500"><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-financial-profit"/>{t('treasury.flowIn')}</p>
              <CurrencyAmount value={weeklyFlow.totalIn} currency="DZD" size="md" decimals={0} className="mt-0.5 block"/>
            </div>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-neutral-500"><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-financial-loss"/>{t('treasury.flowOut')}</p>
              <CurrencyAmount value={weeklyFlow.totalOut} currency="DZD" size="md" decimals={0} className="mt-0.5 block"/>
            </div>
          </div>
        </SectionCard>)}

      <TreasuryCollectionsSection treasuryCards={treasuryCards} openTreasuryCardModal={openTreasuryCardModal} setTreasuryCardToDelete={setTreasuryCardToDelete}/>

      {onOpenInvestors && (<ListRow standalone icon={<LandmarkIcon className="h-5 w-5"/>} tone="primary" title={t('treasury.capitalElsewhere') as string} subtitle={t('treasury.capitalElsewhereHint') as string} wrapSubtitle onClick={onOpenInvestors}/>)}

      {report && (<Suspense fallback={null}>
          <TreasuryReportDialog onClose={() => setReport(null)} rows={report.rows} balances={report.balances}/>
        </Suspense>)}
    </div>);
}
