import { registerStockHistory } from './utils/stockGuard';
import { CASH_ACCOUNTS, SHOWN_CASH_ACCOUNTS, isAccountShown, adjustmentAssetForWallet, cashAccount, isCustomCashAccount } from './accounts/cashAccounts';
import { registerStockLock, saveErrorAlert } from './utils/stockLock';
import { useStockLockSeq } from './hooks/useStockLockSeq';
import { inventoryFixFor } from './utils/inventoryCheck';
import { useMovementReasons } from './hooks/useMovementReasons';
import { useSubscriptions } from './hooks/useSubscriptions';
import { dueSubscriptions, eveningCountDue, lateRecordingsThisMonth, monthKey, smallExpensesThisMonth, type Subscription } from './utils/habits';
import { readSmallBudget } from './utils/smallBudget';
import { useDeliveries } from './hooks/useDeliveries';
import { awaitedFromSuppliers, deliveryStates, isLate, operationQuantities, operationTimes, reservedForClients } from './utils/deferredDelivery';
import { buildMovementReview } from './utils/movementReason';
import React, { Suspense, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Tx, ClientDzd, ClientTransactionDzd, TreasuryTx, InvestorTransaction, DigitalServiceTransaction } from './types';
import { useLanguage } from './contexts/LanguageContext';
import { signOut } from 'firebase/auth';
import { auth, type AppUser } from './firebaseAuth';
import { db, setFinancialWriteGate } from './firebase';
import { setEditLogSource } from './utils/editLog';
import { useEditLog } from './hooks/useEditLog';
import { recordClientShadow } from './accounting/clientShadowDiagnostics';
import { clientPositionFromLegacyRows } from './accounting/clientShadowLegacyAdapter';
import { reconcileLegacyClientsToShadow } from './accounting/clientShadowReadReconciliation';
import { reconcileLegacyInvestorsToShadow } from './accounting/investorShadowReadReconciliation';
import { reconcileLegacyServicesToShadow } from './accounting/serviceShadowReadReconciliation';
import { AppBottomNav } from './components/main/AppNavigation';
import { useHiddenCurrencies } from './hooks/useHiddenCurrencies';
import { EXTRA_CURRENCY_CODES, TRADE_CURRENCIES, isExtraCurrency, type TradeCurrencyCode } from './currency/tradeCurrencies';
import { buildDayClose } from './utils/dayClose';
type ExtraStock = { quantity: number; avgBuy: number; value: number };
import { isRmbOperation } from './utils/rmbTrade';
import { CurrencyVisibilityProvider } from './contexts/CurrencyVisibilityContext';
import { NewTransactionMenuDialog } from './components/transactions/NewTransactionMenuDialog';
import { MainHeaderBar } from './components/main/MainHeaderBar';
import { MainContentArea } from './components/main/MainContentArea';
import type { TransactionFilterMode } from './components/transactions/transactionsTypes';
import { fromDateInputValue, toDateInputValue } from './utils/dateInput';
import { OfflineBanner } from './components/ui/OfflineBanner';
import { useMonthlyRecap } from './hooks/useMonthlyRecap';
import { useNotifications } from './hooks/useNotifications';
import { setAppBadgeCount } from './utils/notificationPrefs';
import { useWeeklyRecap } from './hooks/useWeeklyRecap';
import { useInvestorTerms } from './hooks/useInvestorTerms';
import { exitReminders } from './utils/investorExit';
import { useInventoryReminder } from './hooks/useInventoryReminder';
// Custom Hooks
import { useAppData } from './hooks/useAppData';
import { useDashboardSummaryReadModel } from './hooks/useDashboardSummaryReadModel';
import { useSettings } from './hooks/useSettings';
import { usePeriodLock } from './hooks/usePeriodLock';
import { useSmartPricingPlan } from './hooks/useSmartPricingPlan';
import { useTransactionHandlers, type PrefillSell } from './hooks/useTransactionHandlers';
import { useDigitalServiceHandlers } from './hooks/useDigitalServiceHandlers';
import { useClientHandlers } from './hooks/useClientHandlers';
import { useGlobalSearch } from './hooks/useGlobalSearch';
import { useInvestorHandlers } from './hooks/useInvestorHandlers';
import { deriveInvestorEconomics, getManagerProfitBreakdown, reconcileManagerProfitBreakdown, type InvestorEconomicsResult } from './hooks/useInvestorEconomics';
import { useMainNavigation } from './hooks/useMainNavigation';
import { useBackHandler } from './hooks/useBackHandler';
import { closeTopOverlay } from './components/ui/overlayStack';
import { useOverdueDebtClients } from './hooks/useOverdueDebtClients';
import { useReportExports } from './hooks/useReportExports';
// Shared Utils
import { now, parseAndEvaluate } from './utils';
import { computePamLedger } from './utils/pamLedger';
import { type InventoryRow } from './utils/inventoryCheck';
import type { InvestigatorAction } from './utils/inventoryInvestigator';
import type { AdjustmentReason } from './utils/movementReason';
import type { ClientTransferRequest } from './components/clients/ClientConfirmation';
import { collectDebtWriteOffs } from './utils/debtWriteOffs';
import { withAdjustmentChannels } from './utils/clientRowChannels';
import { findPeriodLockViolation, formatLockDate, isInLockedPeriod, savedTimestampFrom } from './utils/periodLock';
import { calculateInvestorLiability, calculateInvestorBreakdown, calculateServicesCapitalImpact, computeCapitalSnapshot, heldStockValue } from './utils/capitalSnapshot';
import { summarizePersonalExpenseTotals } from './utils/financialAudit';
import { buildDashboardReadModelShadowFromLegacy, getReadModelsMode, reconcileDashboardReadModelsWithLegacy, type DashboardReadModelShadowDiagnostic } from './readModels/dashboardReadModels';
import { shouldUseDashboardSummaryForView } from './readModels/readModelActivation';
import { commitLegacyWithReadModelDeltas } from './readModels/productionSummaryWriter';
import { HISTORICAL_CLOSING_BASELINE_DZD } from './accounting/closure';
const TransactionsPage = React.lazy(() => import('./pages/TransactionsPage').then((module) => ({ default: module.TransactionsPage })));
const PortfolioPage = React.lazy(() => import('./pages/PortfolioPage').then((module) => ({ default: module.PortfolioPage })));
const AnalyticsPage = React.lazy(() => import('./pages/AnalyticsPage').then((module) => ({ default: module.AnalyticsPage })));
const PersonalExpensesPage = React.lazy(() => import('./pages/PersonalExpensesPage').then((module) => ({ default: module.PersonalExpensesPage })));
const ClientsPage = React.lazy(() => import('./pages/ClientsPage').then((module) => ({ default: module.ClientsPage })));
const TresoreriePage = React.lazy(() => import('./pages/TresoreriePage').then((module) => ({ default: module.TresoreriePage })));
const InvestorsPage = React.lazy(() => import('./pages/InvestorsPage').then((module) => ({ default: module.InvestorsPage })));
const InvestorDetailsPage = React.lazy(() => import('./pages/InvestorDetailsPage').then((module) => ({ default: module.InvestorDetailsPage })));
const InvestorDashboardPage = React.lazy(() => import('./pages/InvestorDashboardPage').then((module) => ({ default: module.InvestorDashboardPage })));
// V24-1: the Home page is the first one shown: its download starts with MainApp's, not after it (one wait less).
const dashboardPageImport = import('./pages/DashboardPage');
const DashboardPage = React.lazy(() => dashboardPageImport.then((module) => ({ default: module.DashboardPage })));
const GlobalSearchDialog = React.lazy(() => import('./components/main/MainDialogs').then((module) => ({ default: module.GlobalSearchDialog })));
const MainAppDialogs = React.lazy(() => import('./components/main/MainAppDialogs').then((module) => ({ default: module.MainAppDialogs })));
const MonthPlanSheet = React.lazy(() => import('./components/calculator/MonthPlanSheet').then((module) => ({ default: module.MonthPlanSheet })));
const MonthlyReportDialog = React.lazy(() => import('./components/reports/documents/DocumentReportDialogs').then((module) => ({ default: module.MonthlyReportDialog })));
const ExpensesReportDialog = React.lazy(() => import('./components/reports/documents/DocumentReportDialogs').then((module) => ({ default: module.ExpensesReportDialog })));
// V29-3: windows that are not on screen at opening come in their own files, fetched while the app is idle (see preload).
const loadRmbTradeDialog = () => import('./components/main/RmbTradeDialog');
const loadDayCloseSheet = () => import('./components/dashboard/DayCloseSheet');
const RmbTradeDialog = React.lazy(() => loadRmbTradeDialog().then((module) => ({ default: module.RmbTradeDialog })));
const DayCloseSheet = React.lazy(() => loadDayCloseSheet().then((module) => ({ default: module.DayCloseSheet })));
const OnboardingFlow = React.lazy(() => import('./components/onboarding/OnboardingFlow').then((module) => ({ default: module.OnboardingFlow })));
const EMPTY_TRANSACTIONS: Tx[] = [];
// The old Services page's assets and their clients are no longer read; the read-model builders still take them.
const EMPTY_CLIENTS_DZD: ClientDzd[] = [];
const EMPTY_CLIENT_TRANSACTIONS_DZD: ClientTransactionDzd[] = [];
const EMPTY_TREASURY_TRANSACTIONS: TreasuryTx[] = [];
const EMPTY_PROFIT_BY_TX_ID = new Map<string, number>();
const CORE_DATA_KEYS = ['transactions', 'clients', 'clientTransactions', 'treasuryTransactions', 'digitalServiceTransactions'] as const;
const OWNER_OPENING_CAPITAL = 2_000_000;
// Historical accounting closure: 365 350 - 3 062 = 362 288 DZD.
// This is a locked baseline, never an automatic reconciliation bucket.
const OWNER_PRE_TRACKING_EXPENSES = HISTORICAL_CLOSING_BASELINE_DZD;
const EMPTY_INVESTOR_ECONOMICS: InvestorEconomicsResult = {
    derivedInvestors: [],
    warnings: [],
    totals: {
        derivedProfit: 0,
        managerShare: 0,
        investorShare: 0,
        reconciliationDifference: 0,
        totalDeliveryExpenses: 0,
        totalDebtWriteOffs: 0,
        netDistributableProfit: 0,
    },
};
type ClientSortMode = 'all' | 'advances' | 'debts' | 'debts_oldest_highest' | 'zero_balance';
import { reorderClientName, nameMatchesQuery } from './utils/nameUtils';
import { clientNameKey, clientPhoneKey, isClientActive, selectableClients } from './utils/clientRegistry';
import { buildCustomerProfiles, buildPricingContext, quoteSale, type SmartSaleSnapshot } from './services/smartPricingEngine';
import { alertToastDurationMs, detectAlertTone } from './utils/alertTone';
import { AppToast } from './components/ui/AppToast';
import { translateAlert } from './utils/alertMessages';
import { AccountUsageContext, type AccountUsage } from './accounts/AccountUsageContext';
import { cashBalanceOf } from './accounts/cashAccounts';
import { monthlyProfitSeries, suggestGoal, weekOfMonth } from './services/flexibleGoal';
import { buildGoalCoach } from './services/goalCoach';
import { useGoalHistory } from './hooks/useGoalHistory';
import { goalHistoryRows } from './services/goalHistory';
import { absentClients, lastWeekSummary, stockForGoal } from './services/goalAlerts';
import { guardFindings } from './services/guardChecks';
import { buildFullBackup, daysSinceBackup, LAST_BACKUP_KEY } from './utils/fullBackup';
import { ErrorBoundary } from './components/ErrorBoundary';
import { openingWrites, type OpeningInput } from './utils/openingBalances';
import { useSubscribers } from './hooks/useAccess';
import { isOwnerUid } from './config/orderSystem';
import { useSetupDone } from './hooks/useSetupDone';
import { shouldShowOnboarding } from './utils/onboarding';
import { useDailyOverview } from './hooks/useDailyOverview';
import { useTreasuryCards } from './hooks/useTreasuryCards';
import { useBalanceEdits } from './hooks/useBalanceEdits';
import { useWalletTransfers } from './hooks/useWalletTransfers';
import { useExtraCurrencyTrades } from './hooks/useExtraCurrencyTrades';
import { useDeleteConfirms } from './hooks/useDeleteConfirms';

/** True from the first render where `value` is true, and stays true afterwards. */
function useLatchedFlag(value: boolean): boolean {
    const [latched, setLatched] = useState(value);
    if (value && !latched)
        setLatched(true);
    return latched || value;
}
function getClientDisplayName(client: ClientDzd) {
    const raw = client.fullName || (client.prenom ? `${client.nom} ${client.prenom}` : client.nom) || '';
    return reorderClientName(raw);
}
export default function MainApp({ user }: {
    user: AppUser;
}) {
    // PWA Install Prompt
    const [installPrompt, setInstallPrompt] = useState<any>(null);
    useEffect(() => {
        const handler = (e: Event) => {
            e.preventDefault();
            setInstallPrompt(e);
        };
        window.addEventListener('beforeinstallprompt', handler);
        return () => window.removeEventListener('beforeinstallprompt', handler);
    }, []);
    const handleInstallClick = () => {
        if (!installPrompt)
            return;
        installPrompt.prompt();
        installPrompt.userChoice.then((choiceResult: {
            outcome: string;
        }) => {
            setInstallPrompt(null);
        });
    };
    // --- 1. CORE DATA & SETTINGS ---
    const { t, lang } = useLanguage();
    const readModelsMode = getReadModelsMode();
    // The shadow comparisons below recompute the whole dashboard, the PAM ledger
    // and the investor economics a second time purely for console diagnostics.
    // Run them only when explicitly requested with VITE_READ_MODELS_MODE=shadow.
    const shadowDiagnosticsEnabled = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_READ_MODELS_MODE === 'shadow';
    const [refreshKey, setRefreshKey] = useState(0);
    const [alert, setAlert] = useState('');
    // The undo offered with a message belongs to that message only: a newer message drops it.
    const [alertUndo, setAlertUndo] = useState<{ message: string; run: () => void; label?: 'send'; name?: string } | null>(null);
    const notifyWithUndo = useCallback((message: string, run: () => void) => {
        setAlertUndo({ message, run });
        setAlert(message);
    }, []);
    const [summaryClient, setSummaryClient] = useState<ClientDzd | null>(null);
    // V23-1: after a sale to a client, the success message offers « Envoyer au client » (his summary picture).
    // V26-1: after a transfer between two clients, the second one is offered as soon as the first one's window closes.
    const sendQueueRef = useRef<ClientDzd[]>([]);
    const offerSendToClient = useCallback((message: string, client: ClientDzd, then: ClientDzd[] = []) => {
        sendQueueRef.current = then;
        setAlertUndo({ message, run: () => setSummaryClient(client), label: 'send', name: client.fullName || client.nom || '' });
        setAlert(message);
    }, []);
    const closeClientSummary = useCallback((next: ClientDzd | null) => {
        setSummaryClient(next);
        if (next !== null) return;
        const following = sendQueueRef.current.shift();
        if (following) offerSendToClient(lang === 'ar' ? '✅ أرسل الآن ملخص العميل الثاني.' : '✅ Envoyez maintenant le résumé du second client.', following, sendQueueRef.current);
    }, [offerSendToClient, lang]);
    const { investorIdFromUrl, isInvestorRoute, navigateToView, selectedClientId, setSelectedClientId, setView, view } = useMainNavigation();
    const shouldUseDashboardReadModel = shouldUseDashboardSummaryForView({ readModelsMode, view });
    const shouldSubscribeInvestors = view === 'investors' || view === 'dashboard' || view === 'tresorerie' || view === 'dzd' || view === 'transactions' || view === 'expenses' || isInvestorRoute;
    const shouldSubscribeTreasuryCards = view === 'dashboard' || view === 'investors' || view === 'tresorerie' || view === 'transactions';
    // Once a collection has been subscribed, keep its listener for the whole
    // session. Dropping it on page change threw the data away, and coming back
    // re-downloaded it and blocked the page until the server answered again.
    const keepInvestorsSubscribed = useLatchedFlag(shouldSubscribeInvestors);
    const keepTreasuryCardsSubscribed = useLatchedFlag(shouldSubscribeTreasuryCards);
    const shouldRequireInvestors = view === 'investors' || view === 'expenses' || view === 'tresorerie' || isInvestorRoute;
    const shouldRequireTreasuryCards = view === 'tresorerie';
    // 1.1 App Data (Provides userDocRef)
    const { userDocRef, transactions, clientsDzd, clientTransactionsDzd, treasuryTransactions, digitalServiceTransactions, treasuryCards, manualAssetTransactions, treasuryStats, clientBalances, totals, investorTransactions, investors, isDataLoaded, dataStatus } = useAppData(user, refreshKey, {
        subscribeCoreFinancial: !shouldUseDashboardReadModel,
        // The Services page is gone: the assets and their clients are no longer read, but the operations still are, so the
        // revenue of the old manual services stays in the owner's profit (a profit already earned, spent or reinvested).
        subscribeManualServices: !shouldUseDashboardReadModel,
        subscribeInvestors: !shouldUseDashboardReadModel && keepInvestorsSubscribed,
        subscribeTreasuryCards: !shouldUseDashboardReadModel && keepTreasuryCardsSubscribed,
        requireManualServices: !shouldUseDashboardReadModel,
        requireInvestors: shouldRequireInvestors,
        requireTreasuryCards: shouldRequireTreasuryCards
    });
    const dashboardSummaryRead = useDashboardSummaryReadModel(userDocRef, readModelsMode);
    // 1.2 Settings
    const { managerFeePercentage, managerFeeHistory, saveManagerFeePercentage, isSettingsLoaded } = useSettings(userDocRef);
    const stockLockSeq = useStockLockSeq(userDocRef);
    const stockLockSeqRef = useRef(stockLockSeq);
    // V18: a render with the listener's older number must not undo the number this tab has just written.
    const committedSeqRef = useRef<number | null>(null);
    stockLockSeqRef.current = stockLockSeq !== null && committedSeqRef.current !== null && committedSeqRef.current > stockLockSeq ? committedSeqRef.current : stockLockSeq;
    // V14-5: every save that touches stock (expenses, withdrawals, services, edits, deletes) goes through the lock.
    useEffect(() => registerStockLock({
        db,
        expected: () => stockLockSeqRef.current,
        // V18: the number this tab just wrote (the listener follows later; a larger number from another tab wins).
        committed: (seq) => { committedSeqRef.current = seq; if (stockLockSeqRef.current !== null && stockLockSeqRef.current !== undefined && seq > stockLockSeqRef.current) stockLockSeqRef.current = seq; },
    }), []);
    const stockHistoryRef = useRef(transactions);
    stockHistoryRef.current = transactions;
    useEffect(() => registerStockHistory(() => stockHistoryRef.current), []);
    // Closed months (utils/periodLock): their operations can be neither edited nor deleted.
    const periodLock = usePeriodLock(userDocRef);
    const periodLockRef = useRef(periodLock);
    periodLockRef.current = periodLock;
    const tRef = useRef(t);
    tRef.current = t;
    const savedOperationsRef = useRef<Record<string, readonly { id: string; timestamp?: unknown }[]>>({});
    savedOperationsRef.current = {
        usdt_txs: transactions,
        dzd_client_txs: clientTransactionsDzd,
        treasury_txs: treasuryTransactions,
        digital_service_txs: digitalServiceTransactions,
        actifTransactions: manualAssetTransactions,
        investor_transactions: investorTransactions,
    };
    const periodLockRefusal = (timestamp: number, lockedThrough: number) => String(tRef.current('periodLock.refused'))
        .replace('{date}', formatLockDate(timestamp))
        .replace('{lockedThrough}', formatLockDate(lockedThrough));
    // Refuses right away to open an edit or delete of an operation in a closed month. The
    // write gate below refuses the save anyway; this only spares filling a form for nothing.
    const refuseIfClosedMonth = (timestamp: unknown): boolean => {
        const { lockedThrough } = periodLockRef.current;
        if (lockedThrough === null || !isInLockedPeriod(timestamp, lockedThrough))
            return false;
        setAlert(periodLockRefusal(Number(timestamp), lockedThrough));
        return true;
    };
    const periodLockProps = useMemo(() => ({
        lockedThrough: periodLock.lockedThrough,
        reason: periodLock.reason,
        updatedAt: periodLock.updatedAt,
        isLoaded: periodLock.isLoaded,
        saveLockedThrough: periodLock.saveLockedThrough,
    }), [periodLock.lockedThrough, periodLock.reason, periodLock.updatedAt, periodLock.isLoaded, periodLock.saveLockedThrough]);
    const pricingPlanSync = useSmartPricingPlan(userDocRef);
    // V13-2: EUR hidden in the settings leaves the buy / sell windows and the portfolio page; nothing else changes.
    const hiddenCurrencies = useHiddenCurrencies(userDocRef as never);
    // V21-1: the operator sees new activation requests in the bell.
    const accessRequests = useSubscribers(isOwnerUid(userDocRef?.id));
    const setup = useSetupDone(userDocRef as never);
    // V20-1: « Ce que vous avez aujourd'hui »: the opening capital, written in one batch (all or nothing), then the setup is done.
    const finishOnboarding = async (opening: OpeningInput) => {
        if (userDocRef) {
            const writes = openingWrites(opening, now(), () => userDocRef.collection('investors').doc().id);
            if (writes.length > 0) {
                const batch = db.batch();
                writes.forEach((w) => batch.set(userDocRef.collection(w.collection).doc(w.id), w.data));
                await commitLegacyWithReadModelDeltas({ userDocRef, batch });
            }
        }
        await setup.finishSetup();
    };
    const showOnboarding = shouldShowOnboarding({ setupDone: setup.setupDone, isDataLoaded, counts: [transactions.length, clientsDzd.length, treasuryTransactions.length, (investors ?? []).length] });
    // V15-4: what each dinar account holds and whether a movement used it, for hiding or deleting it in the settings.
    const accountUsage = useMemo<AccountUsage>(() => {
        const used = new Set<string>();
        treasuryTransactions.forEach((tx) => { const row = tx as { source?: unknown; destination?: unknown }; [row.source, row.destination].forEach((v) => { if (typeof v === 'string') used.add(v); }); });
        return { ready: isDataLoaded && dataStatus.hasServerSynced, byId: Object.fromEntries(CASH_ACCOUNTS.map((a) => [a.id, { balance: cashBalanceOf(treasuryStats, a.id), used: used.has(a.id) }])) };
    }, [treasuryTransactions, treasuryStats, isDataLoaded, dataStatus.hasServerSynced]);
    const showEur = !hiddenCurrencies.isHidden('EUR');
    const showRmb = !hiddenCurrencies.isHidden('RMB');
    const showUsdt = !hiddenCurrencies.isHidden('USDT');
    // Open instantly from the IndexedDB cache when it holds a previous session's
    // data. An empty cache (first open on this device) still waits for the
    // server, so the app never flashes zero balances.
    const hasUsableLocalCache = isDataLoaded && transactions.length > 0;
    const canUseFinancialData = shouldUseDashboardReadModel
        ? (dashboardSummaryRead.hasServerSynced
            || (dashboardSummaryRead.isDashboardSummaryReady && typeof navigator !== 'undefined' && navigator.onLine === false))
        : (dataStatus.hasServerSynced
            || (isDataLoaded && typeof navigator !== 'undefined' && navigator.onLine === false)
            || hasUsableLocalCache);
    const isFinancialDataReady = canUseFinancialData && isSettingsLoaded;
    // Load the Opérations page code while the app is idle, so the first tap on it does not wait
    // for the download (after an update the phone has not fetched it yet). Offline, or if the
    // download fails, nothing changes: opening the page imports it as before.
    useEffect(() => {
        if (!isFinancialDataReady || typeof window === 'undefined' || navigator.onLine === false)
            return;
        // V18: the report fonts too, so the first client picture or PDF opens without waiting for them.
        const preload = () => { import('./pages/TransactionsPage').catch(() => { });
            // V29-3: the windows of every day (sale, purchase, client operation), so the first tap opens them at once.
            [loadRmbTradeDialog, loadDayCloseSheet, () => import('./components/main/MainAppDialogs'), () => import('./components/main/MainTransactionDialog'), () => import('./components/main/MainClientOperationsDialogs')].forEach((load) => { load().catch(() => { }); });
            import('./components/reports/reportPdf').then((m) => m.prewarmReportFonts()).catch(() => { }); };
        if (typeof window.requestIdleCallback === 'function') {
            const idleId = window.requestIdleCallback(preload, { timeout: 5000 });
            return () => window.cancelIdleCallback(idleId);
        }
        const timeoutId = window.setTimeout(preload, 2000);
        return () => window.clearTimeout(timeoutId);
    }, [isFinancialDataReady]);
    // Figures come from the phone's cache until the server has answered once;
    // financial writes stay locked during that window (see setFinancialWriteGate).
    const isAwaitingServerSync = !shouldUseDashboardReadModel && isFinancialDataReady && !dataStatus.hasServerSynced
        && !(typeof navigator !== 'undefined' && navigator.onLine === false);
    const isAwaitingServerSyncRef = useRef(isAwaitingServerSync);
    isAwaitingServerSyncRef.current = isAwaitingServerSync;
    useEffect(() => {
        setFinancialWriteGate({
            // Also wait for the closed months, so a write cannot slip into one before they are known.
            blockedReason: () => (isAwaitingServerSyncRef.current || !periodLockRef.current.isLoaded
                ? '⏳ Synchronisation en cours. Réessayez dans un instant.'
                : null),
            refusedWritesReason: (writes) => {
                const { lockedThrough } = periodLockRef.current;
                const violation = findPeriodLockViolation({
                    lockedThrough,
                    writes,
                    savedTimestamp: savedTimestampFrom(savedOperationsRef.current),
                });
                return violation && lockedThrough !== null ? periodLockRefusal(violation.timestamp, lockedThrough) : null;
            },
            onBlocked: (reason) => setAlert(reason),
        });
        return () => setFinancialWriteGate(null);
    }, []);
    // V17-3: the edit log reads the « before » of a change from what is already in memory (no extra read).
    const editLogCollectionsRef = useRef<Record<string, ReadonlyArray<{ id?: string }>>>({});
    editLogCollectionsRef.current = {
        usdt_txs: transactions, dzd_clients: clientsDzd, dzd_client_txs: clientTransactionsDzd, treasury_txs: treasuryTransactions,
        treasury_cards: treasuryCards, digital_service_txs: digitalServiceTransactions, actifTransactions: manualAssetTransactions,
        investors, investor_transactions: investorTransactions,
    } as Record<string, ReadonlyArray<{ id?: string }>>;
    useEffect(() => {
        setEditLogSource((collection, docId) => (editLogCollectionsRef.current[collection] || []).find((row) => row.id === docId) as Record<string, unknown> | undefined);
        return () => setEditLogSource(null);
    }, []);
    const clientShadowReadReconciliation = useMemo(() => {
        if (!shadowDiagnosticsEnabled || !isFinancialDataReady || shouldUseDashboardReadModel) return null;
        return reconcileLegacyClientsToShadow(clientTransactionsDzd, clientsDzd.map((client) => client.id));
    }, [isFinancialDataReady, shouldUseDashboardReadModel, clientTransactionsDzd, clientsDzd]);
    const clientShadowReconciliationFingerprint = useRef('');
    useEffect(() => {
        if (!clientShadowReadReconciliation) return;
        const fingerprint = JSON.stringify({
            clients: clientShadowReadReconciliation.clientCount,
            transactions: clientShadowReadReconciliation.transactionCount,
            differences: clientShadowReadReconciliation.differences,
            mismatchCount: clientShadowReadReconciliation.mismatches.length,
        });
        if (clientShadowReconciliationFingerprint.current === fingerprint) return;
        clientShadowReconciliationFingerprint.current = fingerprint;
        const label = '[clientsV2 read reconciliation]';
        if (clientShadowReadReconciliation.ok) console.info(label, clientShadowReadReconciliation);
        else console.warn(label, clientShadowReadReconciliation);
    }, [clientShadowReadReconciliation]);
    // 1.3 Derived Data
    // Keep one canonical ledger result. Deferring it made financial cards render
    // an older snapshot for a frame before switching to the current values.
    const coreCollectionStates = dataStatus.collectionState;
    const hasCurrentCoreData = CORE_DATA_KEYS
        .every((key) => coreCollectionStates[key]?.serverSynced)
        || ((hasUsableLocalCache || (typeof navigator !== 'undefined' && navigator.onLine === false))
            && CORE_DATA_KEYS.every((key) => coreCollectionStates[key]?.received));
    const ledgerTransactions = hasCurrentCoreData ? transactions : EMPTY_TRANSACTIONS;
    // 24h-locked buys become available at `lockedUntil`. The ledger only reads
    // the clock when it recomputes, so schedule a recompute at the next unlock;
    // otherwise the stock stays "locked" until some unrelated transaction arrives.
    const [lockReleaseTick, setLockReleaseTick] = useState(0);
    const pamLedger = useMemo(() => computePamLedger(ledgerTransactions), [ledgerTransactions, lockReleaseTick]);
    // V12-2: USDT/EUR sold and not sent yet, for the bell, the portfolio and the client pages.
    const homeDeliveries = useDeliveries(userDocRef as never, isFinancialDataReady);
    const pendingDeliveries = useMemo(() => {
        const saleIds = operationQuantities((transactions ?? []) as ReadonlyArray<{ id?: string; type?: string; quantity?: number }>);
        const allOpen = deliveryStates(homeDeliveries.docs, saleIds, operationTimes(transactions as ReadonlyArray<{ id?: string; type?: string; timestamp?: number }>)).filter((state) => state.remaining > 0);
        const open = allOpen.filter((state) => state.direction === 'to_client');
        const nowMs = Date.now();
        const nameOf = (id: string) => {
            const client = clientsDzd.find((item) => item.id === id);
            return client ? (client.fullName || client.nom || '').trim() || id : id;
        };
        // One line per client and currency, the longest waiting first: for the portfolio card and the clients list.
        const list = open
            .map((state) => ({ clientId: state.clientId, name: nameOf(state.clientId), currency: state.currency, remaining: state.remaining, since: state.since, late: isLate(state, nowMs) }))
            .sort((a, b) => a.since - b.since);
        const suppliers = allOpen.filter((state) => state.direction === 'from_supplier');
        const supplierList = suppliers.map((state) => ({ clientId: state.clientId, name: nameOf(state.clientId), currency: state.currency, remaining: state.remaining, since: state.since, late: isLate(state, nowMs) })).sort((a, b) => a.since - b.since);
        return { clients: new Set(open.map((state) => state.clientId)).size, late: new Set(open.filter((state) => isLate(state, nowMs)).map((state) => state.clientId)).size, ...reservedForClients(open), list, awaited: awaitedFromSuppliers(suppliers), supplierList };
    }, [homeDeliveries.docs, transactions, clientsDzd]);
    useEffect(() => {
        const nowMs = Date.now();
        const nextUnlock = [...pamLedger.portfolioStats.usdt.lockedBatches, ...pamLedger.portfolioStats.eur.lockedBatches]
            .map((batch) => Number(batch.lockedUntil))
            .filter((lockedUntil) => Number.isFinite(lockedUntil) && lockedUntil > nowMs)
            .reduce((min, lockedUntil) => Math.min(min, lockedUntil), Number.POSITIVE_INFINITY);
        if (!Number.isFinite(nextUnlock))
            return;
        // setTimeout overflows above ~24.8 days; re-arm in steps if needed.
        const timer = window.setTimeout(() => setLockReleaseTick((tick) => tick + 1), Math.min(nextUnlock - nowMs + 1000, 2_000_000_000));
        return () => window.clearTimeout(timer);
    }, [pamLedger]);
    const portfolioStats = pamLedger.portfolioStats;
    // V13-3 / V14-4: every extra currency of the list (RMB and the next ones): its stock and what it is worth at its
    // average price, counted in the capital.
    const extraStocks = useMemo<Record<string, ExtraStock>>(() => Object.fromEntries(EXTRA_CURRENCY_CODES.map((code) => {
        const holding = (pamLedger.holdings as Record<string, { available: number; locked: number; avgBuy: number; costBasis: number; purchasedQty: number }> | undefined)?.[code];
        const quantity = holding ? holding.available + (holding.locked || 0) : 0;
        return [code, { quantity, avgBuy: holding?.avgBuy ?? 0, value: holding ? Math.round(heldStockValue(holding) * 100) / 100 : 0 }];
    })) as Record<string, ExtraStock>, [pamLedger]);
    const rmbStock: ExtraStock = extraStocks.RMB ?? { quantity: 0, avgBuy: 0, value: 0 };
    const extraStockValue: number = (Object.values(extraStocks) as ExtraStock[]).reduce((sum, stock) => sum + stock.value, 0);
    // V13-5 / V14-4: the stats the money windows read (expense, withdrawal, digital service): USDT and EUR as always,
    // and each extra currency under its lower-case code.
    const walletPortfolioStats = useMemo(() => ({ ...portfolioStats, ...Object.fromEntries((Object.entries(extraStocks) as Array<[string, ExtraStock]>).map(([code, stock]) => [code.toLowerCase(), { available: stock.quantity, avgBuy: stock.avgBuy }])) }), [portfolioStats, extraStocks]);
    const deliveryExpenses = useMemo(() => treasuryTransactions.filter((tx) => tx.origin === 'delivery_expense'), [treasuryTransactions]);
    // V17-2: the personal expenses as the guard before saving reads them.
    const personalExpenseHistory = useMemo(() => treasuryTransactions.filter((tx) => tx.origin === 'personal_expense').map((tx) => ({ id: tx.id, origin: tx.origin, amount: Number(tx.amount) || 0, timestamp: Number(tx.timestamp) || 0 })), [treasuryTransactions]);
    const personalExpenses = useMemo(() => treasuryTransactions.filter((tx) => tx.origin === 'personal_expense'), [treasuryTransactions]);
    // V23-1: « Clôture du jour », computed only while it is open.
    const [isDayCloseOpen, setIsDayCloseOpen] = useState(false);
    const openDayClose = useCallback(() => setIsDayCloseOpen(true), []);
    const dayClose = useMemo(() => isDayCloseOpen ? buildDayClose({ transactions, profitByTxId: pamLedger.profitByTxId, treasury: treasuryTransactions, now: Date.now() }) : null, [isDayCloseOpen, transactions, pamLedger, treasuryTransactions]);
    const dayCloseAccountName = (id: string) => (id === 'Caisse' ? (lang === 'ar' ? 'الصندوق' : 'Caisse') : cashAccount(id).name);
    const dayCloseWallets = isDayCloseOpen ? [
        ...SHOWN_CASH_ACCOUNTS.map((a) => ({ id: a.id, name: dayCloseAccountName(a.id), amount: cashBalanceOf(treasuryStats, a.id), unit: 'DZD' })),
        ...TRADE_CURRENCIES.filter((c) => !hiddenCurrencies.isHidden(c.code) || Number((walletPortfolioStats as Record<string, { available?: number }>)[c.code.toLowerCase()]?.available || 0) > 0)
            .map((c) => ({ id: c.code, name: c.code, amount: Number((walletPortfolioStats as Record<string, { available?: number }>)[c.code.toLowerCase()]?.available || 0), unit: c.code })),
    ] : [];
    const debtWriteOffs = useMemo(() => collectDebtWriteOffs(clientTransactionsDzd), [clientTransactionsDzd]);
    // The client rows as the client reports read them: payments recorded from the treasury adjustment window get their channel back (V7-1).
    const reportClientRows = useMemo(() => withAdjustmentChannels(clientTransactionsDzd, treasuryTransactions), [clientTransactionsDzd, treasuryTransactions]);
    const investorEconomics = useMemo(() => {
        if (!isFinancialDataReady)
            return EMPTY_INVESTOR_ECONOMICS;
        return deriveInvestorEconomics({
            investors,
            investorTransactions,
            transactions,
            managerFeePercentage,
            managerFeeHistory,
            pamLedger,
            deliveryExpenses,
            debtWriteOffs,
            treasuryTransactions,
            personalExpenses
        });
    }, [isFinancialDataReady, investors, investorTransactions, managerFeePercentage, managerFeeHistory, transactions, pamLedger, deliveryExpenses, debtWriteOffs, treasuryTransactions, personalExpenses]);
    const derivedInvestors = investorEconomics.derivedInvestors;
    // Quarterly investor terms (utils/investorTerms): read only once the investors and their whole
    // history are in, since a missing history would show every term as still to decide.
    const investorCollections = dataStatus.collectionState;
    const investorTermsReady = isFinancialDataReady
        && Boolean(investorCollections.investors?.received && investorCollections.investorTransactions?.received);
    const investorTermsSynced = investorTermsReady
        && Boolean(investorCollections.investors?.serverSynced && investorCollections.investorTransactions?.serverSynced);
    const investorTerms = useInvestorTerms(derivedInvestors, investorTransactions, investorTermsReady);
    // V28-1: stopped investors with an instalment due and not paid.
    const investorExits = React.useMemo(() => exitReminders(derivedInvestors, investorTransactions, Date.now()), [derivedInvestors, investorTransactions]);
    // Daily reminder to count the cash (utils/inventoryReminder): it reads only when the last inventory was saved.
    const inventoryReminder = useInventoryReminder(userDocRef, isFinancialDataReady);
    const investorShadowReadReconciliation = useMemo(() => {
        if (!shadowDiagnosticsEnabled || !isFinancialDataReady || shouldUseDashboardReadModel) return null;
        return reconcileLegacyInvestorsToShadow({
            investors,
            investorTransactions,
            transactions,
            deliveryExpenses,
            debtWriteOffs,
            treasuryTransactions,
            personalExpenses,
            managerFeeHistory,
            legacyDerivedInvestors: derivedInvestors,
            legacyManagerShareDzd: investorEconomics.totals.managerShare,
        });
    }, [isFinancialDataReady, shouldUseDashboardReadModel, investors, investorTransactions, transactions, deliveryExpenses, debtWriteOffs, treasuryTransactions, personalExpenses, managerFeeHistory, derivedInvestors, investorEconomics.totals.managerShare]);
    const investorShadowReconciliationFingerprint = useRef('');
    useEffect(() => {
        if (!investorShadowReadReconciliation) return;
        const fingerprint = JSON.stringify({
            investors: investorShadowReadReconciliation.investorCount,
            events: investorShadowReadReconciliation.allocationEventCount,
            errors: investorShadowReadReconciliation.errors,
            differences: investorShadowReadReconciliation.totals,
        });
        if (investorShadowReconciliationFingerprint.current === fingerprint) return;
        investorShadowReconciliationFingerprint.current = fingerprint;
        const label = '[investorsV2 read reconciliation]';
        if (investorShadowReadReconciliation.ok) console.info(label, investorShadowReadReconciliation);
        else console.warn(label, investorShadowReadReconciliation);
    }, [investorShadowReadReconciliation]);
    const serviceShadowReadReconciliation = useMemo(() => {
        if (!shadowDiagnosticsEnabled || !isFinancialDataReady || shouldUseDashboardReadModel) return null;
        return reconcileLegacyServicesToShadow(digitalServiceTransactions);
    }, [isFinancialDataReady, shouldUseDashboardReadModel, digitalServiceTransactions]);
    const serviceShadowReconciliationFingerprint = useRef('');
    useEffect(() => {
        if (!serviceShadowReadReconciliation) return;
        const fingerprint = JSON.stringify({
            transactions: serviceShadowReadReconciliation.transactionCount,
            differences: serviceShadowReadReconciliation.differences,
            mismatchCount: serviceShadowReadReconciliation.mismatches.length,
        });
        if (serviceShadowReconciliationFingerprint.current === fingerprint) return;
        serviceShadowReconciliationFingerprint.current = fingerprint;
        const label = '[servicesV2 read reconciliation]';
        if (serviceShadowReadReconciliation.ok) console.info(label, serviceShadowReadReconciliation);
        else console.warn(label, serviceShadowReadReconciliation);
    }, [serviceShadowReadReconciliation]);

    const monthlyGoalState = pricingPlanSync.plan.monthlyGoal;
    const minimumGoalState = pricingPlanSync.plan.minimumGoal;
    const tierThresholds = React.useMemo(() => ({
        vip: pricingPlanSync.policy.vipVolumeThreshold,
        regular: pricingPlanSync.policy.regularVolumeThreshold,
        petit: pricingPlanSync.policy.smallVolumeThreshold,
    }), [pricingPlanSync.policy.vipVolumeThreshold, pricingPlanSync.policy.regularVolumeThreshold, pricingPlanSync.policy.smallVolumeThreshold]);

    // Rolling history normalized by the actual observed calendar span. Short
    // histories stay low-confidence and are not extrapolated into a fake plan.
    // P2: the proposed monthly goal (median of the last six months, +5 %, season), from every currency's sales.
    const goalSuggestion = React.useMemo(() => suggestGoal(monthlyProfitSeries(pamLedger.sellProfitRows, Date.now()), Date.now()), [pamLedger]);
    // P3: « keep my goal » / an accepted raise closes the proposal for the rest of the week (on this phone).
    const goalWeekKey = `app_goal_week_${new Date().getFullYear()}-${new Date().getMonth() + 1}`;
    const [goalDecidedWeek, setGoalDecidedWeek] = useState<number | null>(() => { try { const v = Number(localStorage.getItem(goalWeekKey)); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; } });
    const decideGoalThisWeek = useCallback(() => { const week = weekOfMonth(new Date().getDate()); setGoalDecidedWeek(week); try { localStorage.setItem(goalWeekKey, String(week)); } catch { /* private mode */ } }, [goalWeekKey]);
    const goalCoach = React.useMemo(() => {
        const target = Number(pricingPlanSync.plan.monthlyGoal) || 0;
        if (target <= 0) return null;
        const minimum = Number(pricingPlanSync.plan.minimumGoal) > 0 ? Number(pricingPlanSync.plan.minimumGoal) : Math.round(target * 0.81 / 1000) * 1000;
        return { coach: buildGoalCoach({ rows: pamLedger.sellProfitRows, goal: { minimum, target, stretch: Math.round(target * 1.15) }, now: Date.now(), raisedInWeek: goalDecidedWeek }), minimum };
    }, [pamLedger, pricingPlanSync.plan.monthlyGoal, pricingPlanSync.plan.minimumGoal, goalDecidedWeek]);
    // V16-2: when the last full backup was taken on this phone (for the bell reminder after 7 days).
    const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => { try { return localStorage.getItem(LAST_BACKUP_KEY); } catch { return null; } });
    const backupAgeDays = daysSinceBackup(lastBackupAt);
    // P6: the goal of each month and what it made, for Analyse.
    const savedGoals = useGoalHistory(userDocRef as never);
    const goalHistory = React.useMemo(() => goalHistoryRows(savedGoals, pamLedger.sellProfitRows, Date.now()), [savedGoals, pamLedger]);
    // P5: the bell's goal alerts.
    const goalAlerts = React.useMemo(() => {
        const now = Date.now();
        const names = new Map(clientsDzd.map((c) => [c.id, (c.fullName || c.nom || '').trim() || '—']));
        const phones = new Map(clientsDzd.map((c) => [c.id, c.phone || '']));
        // V16: the clients the pricing engine ranks VIP or good (monthly volume, regularity, payment).
        const profiles = buildCustomerProfiles(transactions, pricingPlanSync.policy.vipVolumeThreshold, now, undefined, 'USDT', clientTransactionsDzd);
        const good = new Set([...profiles.values()].filter((p) => p.segment === 'vip' || p.segment === 'good').map((p) => p.clientId));
        const absent = absentClients(pamLedger.sellProfitRows as never, now, good).filter((c) => names.has(c.clientId)).map((c) => ({ ...c, name: names.get(c.clientId)!, phone: phones.get(c.clientId) || undefined }));
        const coach = goalCoach?.coach;
        const target = Number(pricingPlanSync.plan.monthlyGoal) || 0;
        const stock = coach ? stockForGoal({ remainingProfit: target - coach.review.profitSoFar, marginPerUnit: coach.marginUsual || coach.marginNow, stock: Number(portfolioStats.usdt.available) || 0 }) : null;
        const week = coach ? lastWeekSummary({ rows: pamLedger.sellProfitRows, target, now }) : null;
        return { absent, stock, lastWeek: week && coach ? { ...week, advice: coach.advice } : null };
    }, [pamLedger, clientsDzd, goalCoach, pricingPlanSync.plan.monthlyGoal, portfolioStats.usdt.available, transactions, clientTransactionsDzd, pricingPlanSync.policy.vipVolumeThreshold]);
    // V17-3: the newest lines of the edit log (the guard watches big edits and deletes; the settings list them).
    const editLog = useEditLog(userDocRef as never, Boolean(userDocRef));
    // V17-1: the guard: what looks like a mistake in what is recorded (read only).
    const guardAlerts = React.useMemo(() => {
        const names = new Map(CASH_ACCOUNTS.map((a) => [a.id, a.name]));
        const wallets = Object.fromEntries(Object.entries(treasuryStats.accounts || {}).map(([id, balance]) => [names.get(id) || id, Number(balance) || 0]));
        return guardFindings({
            now: Date.now(),
            expenses: treasuryTransactions.map((tx) => ({ id: tx.id, origin: tx.origin, amount: Number(tx.amount) || 0, timestamp: Number(tx.timestamp) || 0, advanceState: tx.advanceState ?? null })),
            operations: transactions.map((tx) => ({ id: tx.id, type: tx.type, currency: tx.currency, quantity: Number(tx.quantity) || 0, price: tx.price, sell: tx.sell, timestamp: Number(tx.timestamp) || 0, linkedClientId: tx.linkedClientId })),
            sales: pamLedger.sellProfitRows.map((r) => ({ txId: r.txId, currency: r.currency, quantity: r.quantity, timestamp: r.timestamp, derivedProfit: r.derivedProfit, sellPrice: r.sellPrice, historicalAvgBuy: r.historicalAvgBuy })),
            wallets,
            feeHistory: managerFeeHistory || [],
            edits: editLog,
        });
    }, [treasuryTransactions, transactions, pamLedger, treasuryStats.accounts, managerFeeHistory, editLog]);
    const salesHistory90 = React.useMemo(() => {
        const ninetyDaysAgo = Date.now() - 90 * 86_400_000;
        const rows = pamLedger.sellProfitRows
            .filter((row) => row.timestamp >= ninetyDaysAgo && row.currency === 'USDT')
            .sort((a, b) => a.timestamp - b.timestamp);
        let totalProfit = 0;
        let totalQty = 0;
        for (const row of rows) {
            totalProfit += row.derivedProfit || 0;
            totalQty    += Number(row.quantity || 0);
        }
        const observedDays = rows.length > 0
            ? Math.min(90, Math.max(1, Math.ceil((Date.now() - rows[0].timestamp) / 86_400_000)))
            : 0;
        const daysInMonth = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
        const historyReady = observedDays >= pricingPlanSync.policy.minHistoryDays
            && rows.length >= pricingPlanSync.policy.minHistoryDeals;
        return {
            avgMonthlyVol: historyReady ? totalQty / observedDays * daysInMonth : 0,
            avgMonthlyProfit: historyReady ? totalProfit / observedDays * daysInMonth : 0,
            observedDays,
            dealCount: rows.length,
        };
    }, [pamLedger, pricingPlanSync.policy.minHistoryDays, pricingPlanSync.policy.minHistoryDeals]);

    // Client tier by rolling 30-day USDT sell volume (via transaction.linkedClientId)
    const earlyClientLoyaltyMap = React.useMemo<Map<string, 'vip' | 'regular' | 'petit' | 'new' | 'inactive' | 'fournisseur'>>(() => {
        const now = new Date();
        const rollingStart  = now.getTime() - 30 * 86_400_000; // last 30 days
        const inactifCutoff = now.getTime() - 45 * 86_400_000; // 45 days = inactive

        const volumeByClient = new Map<string, number>();
        for (const tx of transactions) {
            if (tx.type !== 'sell' || tx.currency !== 'USDT') continue;
            if (!tx.linkedClientId) continue;
            if (tx.timestamp < rollingStart) continue;
            volumeByClient.set(tx.linkedClientId, (volumeByClient.get(tx.linkedClientId) || 0) + Number(tx.quantity || 0));
        }

        const lastActivityByClient = new Map<string, number>();
        for (const tx of clientTransactionsDzd) {
            const prev = lastActivityByClient.get(tx.clientId) || 0;
            if (tx.timestamp > prev) lastActivityByClient.set(tx.clientId, tx.timestamp);
        }

        const everSoldClients = new Set<string>();
        const everBoughtFromClients = new Set<string>();
        for (const tx of transactions) {
            if (tx.type === 'sell' && tx.linkedClientId) everSoldClients.add(tx.linkedClientId);
            if (tx.type === 'buy'  && tx.linkedClientId) everBoughtFromClients.add(tx.linkedClientId);
        }

        const result = new Map<string, 'vip' | 'regular' | 'petit' | 'new' | 'inactive' | 'fournisseur'>();
        for (const client of clientsDzd) {
            const lastActivity = lastActivityByClient.get(client.id) || 0;
            const volume = volumeByClient.get(client.id) || 0;
            const everSold = everSoldClients.has(client.id);
            // Auto-detect supplier: linked to buy transactions but never to sell transactions
            // Manual fournisseur flag overrides all classification
            if ((client as any).isFournisseur) { result.set(client.id, 'fournisseur'); continue; }
            // Auto-detect: linked to buy transactions but never to sell transactions
            if (everBoughtFromClients.has(client.id) && !everSold) { result.set(client.id, 'fournisseur'); continue; }

            // No history at all → Nouveau
            if (!everSold && lastActivity === 0) { result.set(client.id, 'new'); continue; }
            // No activity in 45 days → Inactif (treated as Nouveau for pricing)
            if (lastActivity < inactifCutoff && lastActivity > 0) { result.set(client.id, 'inactive'); continue; }
            // Classify by previous month volume (user-editable thresholds)
            if (volume >= tierThresholds.vip)     { result.set(client.id, 'vip');     continue; }
            if (volume >= tierThresholds.regular) { result.set(client.id, 'regular'); continue; }
            if (volume >= tierThresholds.petit)   { result.set(client.id, 'petit');   continue; }
            // Had some history but not in previous month
            result.set(client.id, 'inactive');
        }
        return result;
    }, [transactions, clientTransactionsDzd, clientsDzd, tierThresholds]);

    // Rolling 30-day USDT volume sold per client (for client card display)
    const earlyClientPrevMonthVolumeMap = React.useMemo(() => {
        const rollingStart = Date.now() - 30 * 86_400_000;
        const map = new Map<string, number>();
        for (const tx of transactions) {
            if (tx.type !== 'sell' || tx.currency !== 'USDT' || !tx.linkedClientId) continue;
            if (tx.timestamp < rollingStart) continue;
            map.set(tx.linkedClientId, (map.get(tx.linkedClientId) || 0) + Number(tx.quantity || 0));
        }
        return map;
    }, [transactions]);

    const monthPlanClients = React.useMemo(
        () => clientsDzd
            .filter((client) => isClientActive(client) && earlyClientLoyaltyMap.get(client.id) !== 'fournisseur')
            .map((client) => ({ id: client.id, name: getClientDisplayName(client) })),
        [clientsDzd, earlyClientLoyaltyMap],
    );

    // Last USDT sell date per client
    const earlyClientLastSellDateMap = React.useMemo(() => {
        const map = new Map<string, number>();
        for (const tx of transactions) {
            if (tx.type !== 'sell' || !tx.linkedClientId) continue;
            const prev = map.get(tx.linkedClientId) || 0;
            if (tx.timestamp > prev) map.set(tx.linkedClientId, tx.timestamp);
        }
        return map;
    }, [transactions]);

    // --- 2. BUSINESS LOGIC HOOKS ---
    // Live smart-pricing quote of the open sell form — persisted on the Tx
    // by handleSell as the sp* snapshot (negotiation-loss tracking).
    const smartQuoteRef = React.useRef<SmartSaleSnapshot | null>(null);
    const { isSaving, setIsSaving, mode, setMode, editingTx, setEditingTx, isTotalManual, setIsTotalManual, buyUsdtAmount, setBuyUsdtAmount, buyUsdtPrice, setBuyUsdtPrice, buyUsdtTotal, setBuyUsdtTotal, buyEurAmount, setBuyEurAmount, buyEurPrice, setBuyEurPrice, buyEurTotal, setBuyEurTotal, sellAmount, setSellAmount, sellPrice, setSellPrice, sellTotal, setSellTotal, sellSettlementCurrency, setSellSettlementCurrency, sellEurToDzdRate, setSellEurToDzdRate, buyUsdtMode, setBuyUsdtMode, buyEurForUsdtAmount, setBuyEurForUsdtAmount, eurDzdPrice, setEurDzdPrice, eurUsdtRate, setEurUsdtRate, linkedClientId, setLinkedClientId, linkedClientDzdId, setLinkedClientDzdId, clientPaymentStatus, setClientPaymentStatus, setPaymentStatusChosen, creditDueDate, setCreditDueDate, pendingCreditRisk, confirmCreditRisk, cancelCreditRisk, notes, setNotes, txTags, setTxTags, profitPercent, setProfitPercent, isAdjustmentModalOpen, setIsAdjustmentModalOpen, adjustmentTab, setAdjustmentTab, adjustmentTabChosen, setAdjustmentTabChosen, adjustmentAssetChosen, setAdjustmentAssetChosen, adjustmentAsset, setAdjustmentAsset, adjustmentAmount, setAdjustmentAmount, adjustmentPrice, setAdjustmentPrice, adjustmentNote, setAdjustmentNote, adjustmentClientId, setAdjustmentClientId, adjustmentReason, setAdjustmentReason, editingTreasuryTx, usdtFromEurCalc, formValidation, openForm, closeForm, handleBuy, handleSell, handleGlobalAdjustment, handleDeleteTx, openAdjustmentModal, isDeliveryExpenseModalOpen, deliveryExpenseAmount, setDeliveryExpenseAmount, deliveryExpenseMethod, setDeliveryExpenseMethod, deliveryExpenseDate, setDeliveryExpenseDate, deliveryExpenseNote, setDeliveryExpenseNote, deliveryExpensePayee, setDeliveryExpensePayee, editingDeliveryExpense, openEditDeliveryExpense, deliveryExpensePreview, openDeliveryExpenseModal, closeDeliveryExpenseModal, handleSaveDeliveryExpense, txToDelete, setTxToDelete, handleConfirmDeleteTx, isTransferModalOpen, setIsTransferModalOpen, transferAmount, setTransferAmount, transferFromClientId, setTransferFromClientId, transferToClientId, setTransferToClientId, transferNotes, setTransferNotes, transferDate, setTransferDate, transferTime, setTransferTime, editingTransferTx, openTransferModal, closeTransferModal, handleSaveTransfer, handleApplyLock24hToRecentBuys, buyRestriction, setBuyRestriction, realPurchaseTime, setRealPurchaseTime, sellDate, setSellDate, deliveryPending, setDeliveryPending, receiptPending, setReceiptPending, sellTime, setSellTime, saleDatePlan } = useTransactionHandlers({
        userDocRef, portfolioStats: walletPortfolioStats, transactions, clientsDzd, clientTransactionsDzd,
        investors, investorTransactions, managerFeePercentage, managerFeeHistory, treasuryTransactions, personalExpenses, treasuryStats,
        periodLockedThrough: periodLock.lockedThrough, stockLockSeq,
        setAlert, notifyWithUndo, offerSendToClient, setSelectedClientId: (id: string | null) => setSelectedClientId(id), setView: (v: string) => setView(v),
        smartQuoteRef,
    });
    const { isDigitalServiceModalOpen, isDigitalServiceSaving, editingDigitalServiceTx, digitalServiceClientId, setDigitalServiceClientId, digitalServiceSupplierId, setDigitalServiceSupplierId, digitalServiceName, setDigitalServiceName, digitalServicePurchaseWallet, setDigitalServicePurchaseWallet, digitalServicePurchaseAmount, setDigitalServicePurchaseAmount, digitalServiceSaleWallet, setDigitalServiceSaleWallet, digitalServiceSaleAmount, setDigitalServiceSaleAmount, digitalServiceDate, setDigitalServiceDate, digitalServiceNote, setDigitalServiceNote, digitalServicePreview, openDigitalServiceModal, closeDigitalServiceModal, handleSaveDigitalService, handleDeleteDigitalService } = useDigitalServiceHandlers({
        userDocRef,
        clientsDzd,
        clientTransactionsDzd,
        portfolioStats: walletPortfolioStats,
        treasuryStats,
        setAlert, offerSendToClient,
    });
    const { isSaving: isClientSaving, isClientModalOpen, setIsClientModalOpen, editingClient, setEditingClient, clientToDelete, clientDeleteMode, clientFullName, setClientFullName, clientPhone, setClientPhone, initialBalance, setInitialBalance, clientRedotpayId, setClientRedotpayId, clientBinanceEmail, setClientBinanceEmail, clientWallets, setClientWallets, clientNotes, setClientNotes, clientCreditLimit, setClientCreditLimit, clientGroup, setClientGroup, clientUsualChannel, setClientUsualChannel, clientIsFournisseur, setClientIsFournisseur, clientIsP2P, setClientIsP2P, clientIsAgent, setClientIsAgent, openClientModal, closeClientModal, requestClientDelete, closeClientDeleteDialog, handleSaveClient, clientDuplicateMatches, confirmSaveClientDespiteDuplicates, cancelClientDuplicateWarning, restoreArchivedClient, handleDeleteClient, handleZeroOutBalance, isClientTxModalOpen, setIsClientTxModalOpen, editingClientTx, setEditingClientTx, clientTxToDelete, setClientTxToDelete, clientTxAmount, setClientTxAmount, clientTxType, setClientTxType, clientTxNotes, setClientTxNotes, clientTxSource, setClientTxSource, clientPaymentStatus: clientTxPaymentStatus, setClientPaymentStatus: setClientTxPaymentStatus, linkedClientId: clientTxLinkedClientId, clientTxReceiverClientId, setClientTxReceiverClientId, openClientTxModal, handleSaveClientTx, handleDeleteClientTx, clientTxUsdtAmount, setClientTxUsdtAmount, clientTxSellPrice, setClientTxSellPrice, clientTxEurAmount, setClientTxEurAmount, clientTxEurPrice, setClientTxEurPrice, handleClientToClientTransfer, getClientTransferableAmount, collectFromAgent } = useClientHandlers(userDocRef, clientsDzd, clientTransactionsDzd, clientBalances, treasuryTransactions, treasuryStats, investors, setAlert, { investorTransactions, managerFeePercentage, managerFeeHistory }, notifyWithUndo, offerSendToClient);
    const { isInvestorModalOpen, setIsInvestorModalOpen, editingInvestor, setEditingInvestor, investorToDelete, setInvestorToDelete, isInvestorTxModalOpen, setIsInvestorTxModalOpen, investorName, setInvestorName, investorInitialCapital, setInvestorInitialCapital, investorInitialCapitalSource, setInvestorInitialCapitalSource, investorNotes, setInvestorNotes, isManager, setIsManager, investorTxType, setInvestorTxType, investorTxAmount, setInvestorTxAmount, investorTxNotes, setInvestorTxNotes, investorTxPaymentSource, setInvestorTxPaymentSource, investorTxToDelete, setInvestorTxToDelete, isReinvestModalOpen, setIsReinvestModalOpen, reinvestInput, setReinvestInput, selectedInvestorId, setSelectedInvestorId, handleSaveInvestor, handleSaveInvestorTx, handleReinvestProfit, handleDeleteInvestor, openInvestorModal, closeInvestorModal, handleStopInvestor, handleCloseStoppedInvestor, handleLinkInvestorClient, handleTransferInvestorToClient,
    // Personal withdrawal (manager's daily personal expense)
    isPersonalWithdrawalModalOpen, setIsPersonalWithdrawalModalOpen, personalWithdrawalAmount, setPersonalWithdrawalAmount, personalWithdrawalMethod, setPersonalWithdrawalMethod, personalWithdrawalDate, setPersonalWithdrawalDate, personalWithdrawalNote, setPersonalWithdrawalNote, personalWithdrawalMode, setPersonalWithdrawalMode, personalWithdrawalPreview, editingPersonalExpenseTx, personalExpenseToDelete, setPersonalExpenseToDelete, openEditPersonalExpense, openPersonalWithdrawalModal, closePersonalWithdrawalModal, handleSavePersonalWithdrawal, handleDeletePersonalExpense, managerAvailableProfit, managerCapitalInvested, managerExists,
    // Reconcile advance
    isReconcileAdvanceModalOpen, reconcileAdvanceTx, reconcileActualAmount, setReconcileActualAmount, reconcileSpentDescription, setReconcileSpentDescription, openReconcileAdvanceModal, closeReconcileAdvanceModal, handleReconcilePersonalAdvance } = useInvestorHandlers(userDocRef, derivedInvestors, treasuryStats, walletPortfolioStats, setAlert, personalExpenseHistory);
    // --- 3. LOCAL UI STATE ---
    const [isNewOperationMenuOpen, setIsNewOperationMenuOpen] = useState(false);
    const {
        tradeWin, setTradeWin, openExtraTrade, switchTradeWindow, saveRmbTrade,
    } = useExtraCurrencyTrades({
        clientsDzd, closeForm, offerSendToClient, openForm, setAlert, setSelectedClientId, setView, stockLockSeqRef, treasuryStats,
        userDocRef,
    });
    const [isMonthPlanOpen, setIsMonthPlanOpen] = useState(false);
    const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
    // Stable, so the memoized header and bottom bar don't re-render with every page update.
    const openNewOperationMenu = useCallback(() => setIsNewOperationMenuOpen(true), []);
    const closeNewOperationMenu = useCallback(() => setIsNewOperationMenuOpen(false), []);
    const openSettingsModal = useCallback(() => setIsSettingsModalOpen(true), []);
    const handleSignOut = useCallback(() => { void signOut(auth); }, []);
    const [isResetModalOpen, setIsResetModalOpen] = useState(false);
    const {
        isTreasuryCardModalOpen, setIsTreasuryCardModalOpen, editingTreasuryCard, treasuryCardName, setTreasuryCardName, treasuryCardValue,
        setTreasuryCardValue, treasuryCardNotes, setTreasuryCardNotes, treasuryCardToDelete, setTreasuryCardToDelete,
        openTreasuryCardModal, handleSaveTreasuryCard, handleDeleteTreasuryCard,
    } = useTreasuryCards({
        setAlert, setIsSaving, t, userDocRef,
    });
    const [statsView, setStatsView] = useState<'overview' | 'historical' | 'simulator' | 'dzd' | 'investors'>('overview');
    const [selectedHeatmapDay, setSelectedHeatmapDay] = useState<{
        day: number;
        profit: number;
    } | null>(null);
    const [isDateFilterModalOpen, setIsDateFilterModalOpen] = useState(false);
    const [dateRange, setDateRange] = useState<{
        start: Date | null;
        end: Date | null;
    }>({ start: null, end: null });
    const [tempStartDate, setTempStartDate] = useState('');
    const [tempEndDate, setTempEndDate] = useState('');
    const [filterMode, setFilterMode] = useState<TransactionFilterMode>('all');
    const [clientSearchQuery, setClientSearchQuery] = useState('');
    const [clientSortMode, setClientSortMode] = useState<ClientSortMode>('all');
    const [copiedValue, setCopiedValue] = useState<string | null>(null);
    const touchTimer = useRef<any>(null);
    // --- 4. DERIVATIONS ---
    const getClientFullName = getClientDisplayName;
    const { closeGlobalSearch, globalSearchQuery, globalSearchResults, handleOpenGlobalSearch, handleSelectGlobalSearchResult, isGlobalSearchOpen, setGlobalSearchQuery } = useGlobalSearch({
        clientTransactionsDzd,
        clientsDzd,
        getClientFullName,
        setDateRange,
        setFilterMode,
        setSelectedClientId,
        setView,
        t,
        transactions,
        treasuryTransactions,
        investors: derivedInvestors,
        setSelectedInvestorId,
    });
    const { prepareInvestorReport, reportWindow, closeReportWindow, handleExportPersonalExpensesReport, handleExportUsdtReport, reportClient, reportMonth, reportMonthNames, reportYear, setReportClient, setReportMonth, setReportYear, setUsdtReportMonth, setUsdtReportYear, usdtReportMonth, usdtReportYear } = useReportExports({
        clientTransactionsDzd,
        clientsDzd,
        derivedInvestors,
        getClientFullName,
        investorTransactions,
        managerFeePercentage,
        managerFeeHistory,
        portfolioStats: walletPortfolioStats,
        pamLedger,
        t,
        transactions,
        deliveryExpenses,
        debtWriteOffs,
        personalExpenses
    });
    const findClientTransferCounterpartInState = (tx: ClientTransactionDzd | null) => {
        if (!tx || (tx.type !== 'Transfert Sortant' && tx.type !== 'Transfert Entrant'))
            return null;
        const counterpartType = tx.type === 'Transfert Sortant' ? 'Transfert Entrant' : 'Transfert Sortant';
        const counterpartAmount = -tx.montant;
        return clientTransactionsDzd.find((candidate) => candidate.id !== tx.id
            && candidate.clientId !== tx.clientId
            && candidate.type === counterpartType
            && candidate.date === tx.date
            && candidate.time === tx.time
            && Math.abs(candidate.montant - counterpartAmount) <= 0.01
            && Math.abs(candidate.timestamp - tx.timestamp) <= 1) || null;
    };
    const {
        treasuryTxToDelete, setTreasuryTxToDelete, handleDeleteTreasuryTxConfirm, handleDeleteClientTxConfirm, handleDeleteInvestorTx,
    } = useDeleteConfirms({
        clientTransactionsDzd, clientTxToDelete, findClientTransferCounterpartInState, handleDeleteTx, investorTransactions,
        investorTxToDelete, investors, setAlert, setClientTxToDelete, setInvestorTxToDelete, setIsSaving, userDocRef,
    });
    const getEditableClientTransferBalance = (clientId: string) => {
        let balance = clientBalances.get(clientId) || 0;
        if (!editingTransferTx)
            return balance;
        const counterpart = findClientTransferCounterpartInState(editingTransferTx);
        if (editingTransferTx.clientId === clientId)
            balance -= editingTransferTx.montant;
        if (counterpart?.clientId === clientId)
            balance -= counterpart.montant;
        return balance;
    };
    const transferFromBalance = useMemo(() => (transferFromClientId ? getEditableClientTransferBalance(transferFromClientId) : 0), [clientBalances, clientTransactionsDzd, editingTransferTx, transferFromClientId]);
    const transferToBalance = useMemo(() => (transferToClientId ? getEditableClientTransferBalance(transferToClientId) : 0), [clientBalances, clientTransactionsDzd, editingTransferTx, transferToClientId]);
    const shouldComputeClientDerivations = view === 'dzd' || selectedClientId !== null;
    const deferredClientSearchQuery = React.useDeferredValue(clientSearchQuery);
    // Active clients matching the search; the Clients page counts its filter chips on this list.
    const searchedClientsDzd = useMemo(() => {
        if (!shouldComputeClientDerivations)
            return clientsDzd;
        let list = clientsDzd.filter(isClientActive);
        const normalizedQuery = deferredClientSearchQuery.trim().toLowerCase();
        if (normalizedQuery) {
            list = list.filter(c =>
                nameMatchesQuery(getClientDisplayName(c), normalizedQuery) ||
                (c.phone && c.phone.includes(normalizedQuery))
            );
        }
        return list;
    }, [shouldComputeClientDerivations, clientsDzd, deferredClientSearchQuery]);
    const filteredClientsDzd = useMemo(() => {
        if (!shouldComputeClientDerivations)
            return clientsDzd;
        // A copy: the list is sorted in place below.
        let list = searchedClientsDzd.slice();
        const ZERO_EPSILON = 0.005;
        let oldestDebtByClientId: Map<string, {
            oldestTimestamp: number;
            amount: number;
        }> | null = null;
        if (clientSortMode === 'debts_oldest_highest') {
            const txByClient = new Map<string, ClientTransactionDzd[]>();
            clientTransactionsDzd.forEach((tx) => {
                if (tx.affectsBalance === false)
                    return;
                const rows = txByClient.get(tx.clientId) || [];
                rows.push(tx);
                txByClient.set(tx.clientId, rows);
            });
            oldestDebtByClientId = new Map();
            txByClient.forEach((clientTxs, clientId) => {
                const debtQueue: Array<{
                    timestamp: number;
                    remaining: number;
                }> = [];
                let availableCredit = 0;
                clientTxs
                    .slice()
                    .sort((a, b) => a.timestamp - b.timestamp)
                    .forEach((tx) => {
                    const amount = Number(tx.montant || 0);
                    if (!Number.isFinite(amount) || Math.abs(amount) <= ZERO_EPSILON)
                        return;
                    if (amount < 0) {
                        let incomingDebt = Math.abs(amount);
                        if (availableCredit > ZERO_EPSILON) {
                            const consumedCredit = Math.min(availableCredit, incomingDebt);
                            availableCredit -= consumedCredit;
                            incomingDebt -= consumedCredit;
                        }
                        if (incomingDebt > ZERO_EPSILON) {
                            debtQueue.push({ timestamp: tx.timestamp, remaining: incomingDebt });
                        }
                        return;
                    }
                    let remainingPayment = amount;
                    while (remainingPayment > ZERO_EPSILON && debtQueue.length > 0) {
                        const oldestDebt = debtQueue[0];
                        const consumed = Math.min(remainingPayment, oldestDebt.remaining);
                        oldestDebt.remaining -= consumed;
                        remainingPayment -= consumed;
                        if (oldestDebt.remaining <= ZERO_EPSILON)
                            debtQueue.shift();
                    }
                    if (remainingPayment > ZERO_EPSILON) {
                        availableCredit += remainingPayment;
                    }
                });
                const openDebtLots = debtQueue.filter((lot) => lot.remaining > ZERO_EPSILON);
                if (openDebtLots.length === 0)
                    return;
                oldestDebtByClientId!.set(clientId, {
                    oldestTimestamp: openDebtLots[0].timestamp,
                    amount: openDebtLots.reduce((sum, lot) => sum + lot.remaining, 0)
                });
            });
        }
        if (clientSortMode === 'advances') {
            list = list.filter(c => (clientBalances.get(c.id) || 0) > ZERO_EPSILON);
        }
        else if (clientSortMode === 'debts' || clientSortMode === 'debts_oldest_highest') {
            list = list.filter(c => (clientBalances.get(c.id) || 0) < -ZERO_EPSILON);
        }
        else if (clientSortMode === 'zero_balance') {
            list = list.filter(c => Math.abs(clientBalances.get(c.id) || 0) <= ZERO_EPSILON);
        }
        if (clientSortMode === 'zero_balance') {
            list.sort((a, b) => getClientDisplayName(a).localeCompare(getClientDisplayName(b)));
        }
        else if (clientSortMode === 'debts_oldest_highest') {
            list.sort((a, b) => {
                const aMeta = oldestDebtByClientId?.get(a.id);
                const bMeta = oldestDebtByClientId?.get(b.id);
                const byOldest = (aMeta?.oldestTimestamp ?? Number.MAX_SAFE_INTEGER) - (bMeta?.oldestTimestamp ?? Number.MAX_SAFE_INTEGER);
                if (Math.abs(byOldest) > 1)
                    return byOldest;
                const byDebtAmount = Math.abs(clientBalances.get(b.id) || 0) - Math.abs(clientBalances.get(a.id) || 0);
                if (Math.abs(byDebtAmount) > ZERO_EPSILON)
                    return byDebtAmount;
                return getClientDisplayName(a).localeCompare(getClientDisplayName(b));
            });
        }
        else {
            list.sort((a, b) => {
                const aBalance = clientBalances.get(a.id) || 0;
                const bBalance = clientBalances.get(b.id) || 0;
                const byMagnitude = Math.abs(bBalance) - Math.abs(aBalance);
                if (Math.abs(byMagnitude) > ZERO_EPSILON)
                    return byMagnitude;
                const byValue = bBalance - aBalance;
                if (Math.abs(byValue) > ZERO_EPSILON)
                    return byValue;
                return getClientDisplayName(a).localeCompare(getClientDisplayName(b));
            });
        }
        return list;
    }, [shouldComputeClientDerivations, clientsDzd, searchedClientsDzd, clientSortMode, clientBalances, clientTransactionsDzd]);
    const selectedClient = useMemo(() => shouldComputeClientDerivations ? (clientsDzd.find(c => c.id === selectedClientId) || null) : null, [shouldComputeClientDerivations, clientsDzd, selectedClientId]);
    const selectedClientTransactions = useMemo(() => shouldComputeClientDerivations
        ? clientTransactionsDzd.filter(tx => tx.clientId === selectedClientId).sort((a, b) => b.timestamp - a.timestamp)
        : [], [shouldComputeClientDerivations, clientTransactionsDzd, selectedClientId]);
    const overdueDebtClients = useOverdueDebtClients({
        clients: shouldComputeClientDerivations ? clientsDzd : [],
        clientTransactions: shouldComputeClientDerivations ? clientTransactionsDzd : [],
        clientBalances,
        getClientFullName: getClientDisplayName,
        minDays: 7
    });
    const dashboardDebtClients = useOverdueDebtClients({
        clients: clientsDzd,
        clientTransactions: clientTransactionsDzd,
        clientBalances,
        getClientFullName: getClientDisplayName,
        minDays: -1
    });
    // M2: previously this was pamLedger.totals.derivedProfit (gross trading profit
    // before shared project expenses). The Dashboard label says "Net", so use the
    // post-expense netDistributableProfit from investorEconomics for honesty.
    const globalNetProfit = Number(investorEconomics.totals.netDistributableProfit || pamLedger.totals.derivedProfit || 0);
    const investorLiability = useMemo(() => calculateInvestorLiability(derivedInvestors), [derivedInvestors]);
    const investorBreakdown = useMemo(() => calculateInvestorBreakdown(derivedInvestors), [derivedInvestors]);
    const baseManagerProfitBreakdown = useMemo(() => getManagerProfitBreakdown(investorEconomics, managerFeePercentage), [investorEconomics, managerFeePercentage]);
    const {
        dailyOverview,
    } = useDailyOverview({
        baseManagerProfitBreakdown, clientTransactionsDzd, debtWriteOffs, deliveryExpenses, digitalServiceTransactions,
        investorTransactions, investors, managerFeeHistory, managerFeePercentage, manualAssetTransactions, pamLedger, transactions,
        treasuryStats, treasuryTransactions,
    });
    const pricingMtdProfit = useMemo(() => {
        const d = new Date();
        const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
        const byCurrency = { USDT: 0, EUR: 0 };
        for (const row of pamLedger.sellProfitRows) {
            if (row.timestamp < monthStart) continue;
            byCurrency[row.currency] += Number(row.derivedProfit || 0);
        }
        return byCurrency;
    }, [pamLedger]);
    const derivedProfitLookup = useMemo(() => pamLedger.profitByTxId, [pamLedger]);
    // One canonical context per currency. V1 exposes USDT in the month-plan UI;
    // EUR keeps baseline pricing for the existing direct-sale flow.
    const smartPricingByCurrency = useMemo(() => ({
        USDT: buildPricingContext({
            transactions,
            clients: clientsDzd,
            clientTransactions: clientTransactionsDzd,
            currency: 'USDT',
            pam: portfolioStats.usdt.avgBuy,
            available: portfolioStats.usdt.available,
            plan: pricingPlanSync.plan,
            mtdProfit: pricingMtdProfit.USDT,
            policy: pricingPlanSync.policy,
            overrides: pricingPlanSync.overrides,
            derivedProfits: derivedProfitLookup,
        }),
        EUR: buildPricingContext({
            transactions,
            clients: clientsDzd,
            clientTransactions: clientTransactionsDzd,
            currency: 'EUR',
            pam: portfolioStats.eur.avgBuy,
            available: portfolioStats.eur.available,
            plan: {
                ...pricingPlanSync.plan,
                monthlyGoal: 0,
                minimumGoal: 0,
            },
            mtdProfit: pricingMtdProfit.EUR,
            policy: pricingPlanSync.policy,
            overrides: pricingPlanSync.overrides,
            derivedProfits: derivedProfitLookup,
        }),
    }), [transactions, clientsDzd, clientTransactionsDzd, portfolioStats.usdt.avgBuy, portfolioStats.usdt.available, portfolioStats.eur.avgBuy, portfolioStats.eur.available, pricingPlanSync.plan, pricingPlanSync.policy, pricingPlanSync.overrides, pricingMtdProfit, derivedProfitLookup]);
    const smartPricingCtx = smartPricingByCurrency.USDT;
    const servicesSummary = useMemo(() => {
        // V9-5: what the old services clients owed or paid in advance no longer counts in the capital (the Services page is gone).
        const amountToReceive = 0;
        const clientAdvances = 0;
        const cashReceived = manualAssetTransactions.reduce((sum, tx) => sum + (tx.type === 'payment_received' ? Math.abs(Number(tx.amount || 0)) : 0), 0);
        const manualServiceRevenue = manualAssetTransactions.reduce((sum, tx) => sum + ((tx.type === 'service' || tx.type === 'invoice') ? Math.abs(Number(tx.amount || 0)) : 0), 0);
        const digitalServiceProfit = digitalServiceTransactions.reduce((sum, tx) => {
            const amount = Number(tx.profitDzd || 0);
            return Number.isFinite(amount) ? sum + amount : sum;
        }, 0);
        const serviceRevenue = manualServiceRevenue + digitalServiceProfit;
        const { servicesCapitalImpact } = calculateServicesCapitalImpact({ amountToReceive, clientAdvances });
        return {
            amountToReceive,
            clientAdvances,
            cashReceived,
            serviceRevenue,
            manualServiceRevenue,
            digitalServiceProfit,
            netCapitalImpact: servicesCapitalImpact
        };
    }, [manualAssetTransactions, digitalServiceTransactions]);
    const managerPendingAdvances = useMemo(
        () => personalExpenses
            .filter((tx) => tx.advanceState === 'pending')
            .reduce((sum, tx) => sum + Math.max(0, Number(tx.amount || 0)), 0),
        [personalExpenses]
    );
    const capitalSnapshot = useMemo(() => computeCapitalSnapshot({
        caisseBalance: treasuryStats.caisse,
        baridiBalance: treasuryStats.baridi,
        portfolioStats,
        totalDettes: totals.totalDettes,
        totalAvances: totals.totalAvances,
        treasuryCards,
        investorLiability,
        services: servicesSummary,
        managerPendingAdvances,
        otherHoldingsValue: extraStockValue,
        // V15-2: the owner's other dinar accounts count in the cash like the Caisse and BaridiMob.
        otherCashBalance: (Object.entries(treasuryStats.accounts ?? {}) as Array<[string, number]>).reduce((sum, [id, value]) => (id === 'Caisse' || id === 'BaridiMob' ? sum : sum + value), 0),
    }), [treasuryStats, portfolioStats, totals, treasuryCards, investorLiability, servicesSummary, managerPendingAdvances, extraStockValue]);
    const managerProfitBreakdown = useMemo(() => reconcileManagerProfitBreakdown({
        breakdown: baseManagerProfitBreakdown,
        openingCapital: OWNER_OPENING_CAPITAL,
        actualOwnerCapital: capitalSnapshot.netOwnedCapital,
        serviceProfit: servicesSummary.serviceRevenue,
        preTrackingPersonalExpenses: OWNER_PRE_TRACKING_EXPENSES,
    }), [baseManagerProfitBreakdown, capitalSnapshot.netOwnedCapital, servicesSummary.serviceRevenue]);
    const financialAudit = useMemo(() => {
        const personalExpenseTotals = summarizePersonalExpenseTotals(treasuryTransactions);
        return {
            openingCapital: OWNER_OPENING_CAPITAL,
            tradingOwnerProfit: managerProfitBreakdown.tradingOwnerProfit,
            serviceProfit: managerProfitBreakdown.serviceProfit,
            historicalPersonalExpenses: managerProfitBreakdown.personalExpenses,
            currentPersonalExpenses: personalExpenseTotals.current,
            totalPersonalExpenses: managerProfitBreakdown.totalPersonalExpenses,
            deliveryExpensesSinceStart: deliveryExpenses
                .filter((tx) => tx.timestamp <= Date.now())
                .reduce((sum, tx) => sum + Math.max(0, Number(tx.amountDzd ?? tx.amount ?? 0)), 0),
            actualOwnerCapital: managerProfitBreakdown.actualOwnerCapital,
        };
    }, [treasuryTransactions, deliveryExpenses, managerProfitBreakdown]);
    const readModelShadowDiagnostic = useMemo<DashboardReadModelShadowDiagnostic | null>(() => {
        if (!shadowDiagnosticsEnabled || readModelsMode !== 'shadow' || !isFinancialDataReady)
            return null;
        const readModels = buildDashboardReadModelShadowFromLegacy({
            transactions,
            clientsDzd,
            clientTransactionsDzd,
            treasuryTransactions,
            treasuryCards,
            manualAssetTransactions,
            digitalServiceTransactions,
            investors,
            investorTransactions,
            managerFeePercentage,
            managerFeeHistory,
            ownerOpeningCapital: OWNER_OPENING_CAPITAL,
            preTrackingPersonalExpenses: OWNER_PRE_TRACKING_EXPENSES,
            getClientFullName,
        });
        const reconciliation = reconcileDashboardReadModelsWithLegacy(readModels, {
            treasuryStats,
            portfolioStats,
            totals,
            investorBreakdown,
            investorLiability,
            capitalSnapshot,
            servicesSummary: { ...servicesSummary, servicesCount: 0, clientsCount: 0 },
            dailyOverview,
            globalNetProfit,
            managerProfitBreakdown,
            financialAudit,
        });
        readModels.financial.reconciliationStatus = reconciliation.ok ? 'OK' : 'MISMATCH';
        return { mode: 'shadow', readModels, reconciliation };
    }, [
        readModelsMode,
        isFinancialDataReady,
        transactions,
        clientsDzd,
        clientTransactionsDzd,
        treasuryTransactions,
        treasuryCards,
        manualAssetTransactions,
        digitalServiceTransactions,
        investors,
        investorTransactions,
        managerFeePercentage,
        managerFeeHistory,
        treasuryStats,
        portfolioStats,
        totals,
        investorBreakdown,
        investorLiability,
        capitalSnapshot,
        servicesSummary,
        dailyOverview,
        globalNetProfit,
        managerProfitBreakdown,
        financialAudit,
    ]);
    useEffect(() => {
        if (typeof window === 'undefined')
            return;
        if (!readModelShadowDiagnostic) {
            delete window.__PRO_DIGITAL_READ_MODELS_SHADOW__;
            return;
        }
        window.__PRO_DIGITAL_READ_MODELS_SHADOW__ = readModelShadowDiagnostic;
        if (!readModelShadowDiagnostic.reconciliation.ok) {
            console.warn('Read Models shadow reconciliation mismatch', readModelShadowDiagnostic.reconciliation);
        }
    }, [readModelShadowDiagnostic]);
    // --- 5. UI HANDLERS ---
    const handleTouchStart = (c: ClientDzd) => { touchTimer.current = setTimeout(() => setSummaryClient(c), 800); };
    const handleTouchEnd = () => { if (touchTimer.current) {
        clearTimeout(touchTimer.current);
        touchTimer.current = null;
    } };
    const handleCopy = (val: string) => { navigator.clipboard.writeText(val); setCopiedValue(val); setTimeout(() => setCopiedValue(null), 2000); };
    const openDateFilterModal = () => { setTempStartDate(dateRange.start ? toDateInputValue(dateRange.start) : ''); setTempEndDate(dateRange.end ? toDateInputValue(dateRange.end) : ''); setIsDateFilterModalOpen(true); };
    const handleApplyDateFilter = () => { if (tempStartDate && tempEndDate) {
        const s = fromDateInputValue(tempStartDate);
        s.setHours(0, 0, 0, 0);
        const e = fromDateInputValue(tempEndDate);
        e.setHours(23, 59, 59, 999);
        setDateRange({ start: s, end: e });
        setIsDateFilterModalOpen(false);
    }
    else
        setAlert('⚠️ Dates incomplètes.'); };
    const handleClearDateFilter = () => { setDateRange({ start: null, end: null }); setIsDateFilterModalOpen(false); };
    // Inventory (V5-2): a gap found by the count is fixed with the existing « edit balance » windows,
    // opened with the amount and the reason already filled in. Nothing is saved from here: the user
    // still presses Save in that window, and its own handler does the writing.
    // V12-11: a gap is never fixed without someone behind it (see inventoryFixFor).
    const openInventoryCorrection = (row: InventoryRow) => {
        const fix = inventoryFixFor(row);
        const custom = isCustomCashAccount(row.account) ? row.account : null; // V15-2c: another dinar account
        const dzd = row.account === 'caisse' || row.account === 'baridi' || Boolean(custom);
        const amount = dzd ? String(Math.round(Math.abs(row.gap))) : Math.abs(row.gap).toFixed(2);
        if (fix === 'personal_expense' || fix === 'investigate') {
            openPersonalWithdrawalModal();
            setPersonalWithdrawalMethod(row.account === 'caisse' ? 'Caisse' : row.account === 'baridi' ? 'BaridiMob' : custom ? custom as never : row.account.toUpperCase() as TradeCurrencyCode);
            setPersonalWithdrawalAmount(amount);
            // V30-4: a large shortfall not found yet is kept pending: an advance to settle, for the exact gap. The button said so.
            if (fix === 'investigate') {
                setPersonalWithdrawalMode('advance');
                setPersonalWithdrawalAmount(String(Math.round(Math.abs(row.gap) * 100) / 100));
                setPersonalWithdrawalNote(String(t('inventory.pendingNote')).replace('{date}', now().date));
            }
            return;
        }
        if (fix === 'forgotten_entry') {
            openAdjustmentModal('add');
            setAdjustmentAsset(row.account === 'caisse' ? 'DZD-Caisse' : row.account === 'baridi' ? 'DZD-Baridi' : custom ? adjustmentAssetForWallet(custom) : row.account.toUpperCase());
            // the inventory row says which wallet and that money is missing from the books: both known
            setAdjustmentTabChosen(true);
            setAdjustmentAssetChosen(true);
            setAdjustmentAmount(amount);
        }
    };
    const getRelativeDateLabel = (dateStr: string) => dateStr === now().date ? t('transactions.today') : dateStr;
    const handleEditClientTx = (tx: ClientTransactionDzd) => { if (tx.linkedTxId) {
        const l = transactions.find(t => t.id === tx.linkedTxId);
        if (l)
            openForm(l.type === 'buy' ? (l.currency === 'USDT' ? 'buy_usdt' : 'buy_eur') : (l.currency === 'USDT' ? 'sell_usdt' : 'sell_eur'), l);
        else
            openClientTxModal(tx);
    }
    else
        openClientTxModal(tx); };
    const handleDeleteClientTxClick = (tx: ClientTransactionDzd) => { if (tx.linkedTxId) {
        const l = transactions.find(t => t.id === tx.linkedTxId);
        if (l)
            setTxToDelete(l);
        else {
            setClientTxToDelete(tx);
        }
    }
    else
        setClientTxToDelete(tx); };
    const findLinkedParentTxForClientActions = (tx: ClientTransactionDzd): Tx | TreasuryTx | null => {
        if (!tx.linkedTxId)
            return null;
        if (tx.origin === 'adjustment') {
            return treasuryTransactions.find(t => t.id === tx.linkedTxId) ?? null;
        }
        return transactions.find(t => t.id === tx.linkedTxId) ?? null;
    };
    // V28-2: an offset row belongs to the investor: it is deleted from there (both sides together), never edited.
    const offsetInvestorRow = (tx: ClientTransactionDzd) => {
        const offsetId = (tx as { offsetId?: string }).offsetId;
        return offsetId ? investorTransactions.find((row) => row.offsetId === offsetId) ?? null : null;
    };
    const handleEditLinkedClientTx = (tx: ClientTransactionDzd) => {
        if (refuseIfClosedMonth(tx.timestamp))
            return;
        if ((tx as { offsetId?: string }).offsetId) {
            setAlert('⚠️ Compensation : supprimez-la depuis la page de l’investisseur.');
            return;
        }
        if (tx.type === 'Transfert Sortant' || tx.type === 'Transfert Entrant') {
            openTransferModal(tx);
            return;
        }
        const linkedTx = findLinkedParentTxForClientActions(tx);
        if (!linkedTx) {
            openClientTxModal(tx);
            return;
        }
        if ('currency' in linkedTx) {
            openForm(linkedTx.type === 'buy'
                ? (linkedTx.currency === 'USDT' ? 'buy_usdt' : 'buy_eur')
                : (linkedTx.currency === 'USDT' ? 'sell_usdt' : 'sell_eur'), linkedTx);
            return;
        }
        openAdjustmentModal(linkedTx.type === 'Retrait' ? 'subtract' : 'add', linkedTx);
    };
    const handleDeleteLinkedClientTxClick = (tx: ClientTransactionDzd) => {
        if (refuseIfClosedMonth(tx.timestamp))
            return;
        const offsetRow = offsetInvestorRow(tx);
        if (offsetRow) {
            setInvestorTxToDelete(offsetRow);
            return;
        }
        if (tx.type === 'Transfert Sortant' || tx.type === 'Transfert Entrant') {
            setClientTxToDelete(tx);
            return;
        }
        const linkedTx = findLinkedParentTxForClientActions(tx);
        if (!linkedTx) {
            setClientTxToDelete(tx);
            return;
        }
        if ('currency' in linkedTx) {
            setTxToDelete(linkedTx);
            return;
        }
        setTreasuryTxToDelete(linkedTx);
    };
    const handleEditPortfolioTx = (tx: Tx) => {
        if (refuseIfClosedMonth(tx.timestamp))
            return;
        if (tx.linkedTxId) {
            const parentTx = transactions.find(t => t.id === tx.linkedTxId);
            if (parentTx) {
                handleEditPortfolioTx(parentTx);
                return;
            }
        }
        // V13-3: an RMB operation (or a conversion made from the RMB window) is not opened in the USDT / EUR window,
        // which would rewrite it as USDT or EUR: it is deleted and recorded again.
        if (isRmbOperation(tx)) {
            setAlert('ℹ️ Pour modifier une opération RMB ou une conversion : supprimez-la puis enregistrez-la à nouveau.');
            return;
        }
        if (tx.type === 'Ajout Manuel' || tx.type === 'Retrait Manuel') {
            openPortfolioBalanceEditModal(tx.currency, tx);
            return;
        }
        openForm(tx.type === 'buy'
            ? (tx.currency === 'USDT' ? 'buy_usdt' : 'buy_eur')
            : (tx.currency === 'USDT' ? 'sell_usdt' : 'sell_eur'), tx);
    };
    const handleEditTreasuryTx = (tx: TreasuryTx) => {
        if (refuseIfClosedMonth(tx.timestamp))
            return;
        if (tx.type === 'Transfer') {
            openWalletTransferModal(tx);
            return;
        }
        if (tx.origin === 'balance_edit') {
            openTreasuryBalanceEditModal(tx.source === 'BaridiMob' ? 'BaridiMob' : 'Caisse', tx);
            return;
        }
        if (tx.origin === 'client_tx' && tx.linkedTxId) {
            const linkedClientTx = clientTransactionsDzd.find((clientTx) => clientTx.id === tx.linkedTxId);
            if (linkedClientTx) {
                handleEditLinkedClientTx(linkedClientTx);
            }
            else {
                setAlert("⚠️ Transaction cliente introuvable.");
            }
            return;
        }
        // V13-7 (audit): a project expense or a personal expense never opens the cash adjustment (which asked
        // « I paid a client »): the personal one opens its own window; the project one is deleted and entered again.
        if (tx.origin === 'personal_expense') {
            openEditPersonalExpense(tx);
            return;
        }
        if (tx.origin === 'delivery_expense') {
            // V14-6: its own window, filled with what was saved.
            openEditDeliveryExpense(tx);
            return;
        }
        if (tx.origin === 'manual_asset') {
            // The Services page is gone: this movement came from it and has no window to open it in.
            setAlert(t('common.legacyServicesMovement') as string);
            return;
        }
        if (tx.linkedTxId) {
            const linkedPortfolioTx = transactions.find((portfolioTx) => portfolioTx.id === tx.linkedTxId);
            if (linkedPortfolioTx) {
                handleEditPortfolioTx(linkedPortfolioTx);
                return;
            }
        }
        openAdjustmentModal(tx.type === 'Retrait' ? 'subtract' : 'add', tx);
    };
    // V7-2: « attach it to a client » on a movement of the review list opens the adjustment window on it,
    // where a reason (the client) is chosen; the closed-month rule is the one of every other edit.
    const openMovementForClient = (tx: TreasuryTx) => {
        if (refuseIfClosedMonth(tx.timestamp))
            return;
        openAdjustmentModal(tx.type === 'Retrait' || tx.type === 'Adjustment (-)' ? 'subtract' : 'add', tx);
    };
    // V7-2: the treasury adjustment window gives way to the window that already exists for the chosen
    // reason, opened on the same wallet with the amount typed so far. Nothing is saved by this step.
    const onAdjustmentRedirect = ({ reason, asset, direction, amount }: { reason: AdjustmentReason; asset: string; direction: 'add' | 'subtract'; amount: string }) => {
        const wallet = asset === 'DZD-Caisse' ? 'Caisse' : asset === 'DZD-Baridi' ? 'BaridiMob' : asset as TradeCurrencyCode;
        setIsAdjustmentModalOpen(false);
        window.setTimeout(() => {
            if (reason === 'wallet_transfer') {
                const other = wallet === 'Caisse' ? 'BaridiMob' : 'Caisse';
                openWalletTransferModal(null, {
                    amount,
                    source: direction === 'subtract' ? (wallet === 'BaridiMob' ? 'BaridiMob' : 'Caisse') : other,
                    destination: direction === 'subtract' ? other : (wallet === 'BaridiMob' ? 'BaridiMob' : 'Caisse'),
                    notes: '',
                });
            }
            else if (reason === 'personal_withdrawal') {
                openPersonalWithdrawalModal();
                setPersonalWithdrawalMethod(wallet);
                setPersonalWithdrawalAmount(amount);
            }
            else if (reason === 'project_expense') {
                openDeliveryExpenseModal();
                setDeliveryExpenseMethod(wallet);
                setDeliveryExpenseAmount(amount);
            }
            else if ((reason === 'buy' || reason === 'sell') && isExtraCurrency(asset)) {
                setTradeWin({ kind: reason, currency: asset as TradeCurrencyCode, source: null });
            }
            else if (reason === 'buy' || reason === 'sell') {
                openForm(`${reason}_${asset === 'EUR' ? 'eur' : 'usdt'}`);
            }
        }, 80);
    };
    // V5-3: the inventory investigator only suggests. Each button opens a window that already exists,
    // filled in; the user still checks it and presses Save there, and that window's own handler writes.
    const openInventoryAction = (action: InvestigatorAction) => {
        if (action.kind === 'editOperation') {
            if (action.source === 'treasury') {
                const treasuryTx = treasuryTransactions.find((candidate) => candidate.id === action.id);
                if (treasuryTx)
                    handleEditTreasuryTx(treasuryTx);
            }
            else {
                const portfolioTx = transactions.find((candidate) => candidate.id === action.id);
                if (portfolioTx)
                    handleEditPortfolioTx(portfolioTx);
            }
            return;
        }
        if (action.kind === 'recordTransfer') {
            const wallet = (account: 'caisse' | 'baridi') => (account === 'caisse' ? 'Caisse' : 'BaridiMob');
            openWalletTransferModal(null, {
                amount: String(Math.round(action.amount)),
                source: wallet(action.from),
                destination: wallet(action.to),
                notes: `Transfert oublié (inventaire ${now().date})`,
            });
            return;
        }
        const { suggestion } = action;
        const isSale = suggestion.kind === 'unrecordedSale';
        const prefill = {
            total: String(Math.round(suggestion.dzdAmount)),
            paymentStatus: suggestion.channel === 'baridi' ? 'baridi' as const : 'cash' as const,
            ...(isSale
                ? { sellQty: suggestion.quantity.toFixed(2), sellPrice: suggestion.unitPrice.toFixed(2) }
                : { buyQty: suggestion.quantity.toFixed(2), buyPrice: suggestion.unitPrice.toFixed(2) }),
        };
        const side = isSale ? 'sell' : 'buy';
        openForm(`${side}_${suggestion.currency === 'EUR' ? 'eur' : 'usdt'}`, null, prefill);
    };
    // Client-to-client transfer save wrapper: validates basic input, then delegates to the
    // clean handler in useClientHandlers. The legacy `handleSaveTransfer` (with inverted signs)
    // is intentionally NOT used for the new path; we keep it for the existing edit-existing flow.
    const handleClientToClientTransferSave = async () => {
        if (isSaving)
            return;
        const amount = parseAndEvaluate(transferAmount);
        if (!transferFromClientId || !transferToClientId) {
            setAlert('⚠️ Client source ou destination manquant.');
            return;
        }
        if (transferFromClientId === transferToClientId) {
            setAlert('⚠️ Le client source et le client destination doivent être différents.');
            return;
        }
        if (!Number.isFinite(amount) || amount <= 0) {
            setAlert('⚠️ Le montant doit être strictement positif.');
            return;
        }
        const ok = await handleClientToClientTransfer({
            fromClientId: transferFromClientId,
            toClientId: transferToClientId,
            amount,
            date: transferDate,
            time: transferTime,
            notes: transferNotes,
        });
        if (ok) {
            closeTransferModal();
        }
    };
    const handleClientDeleteRequest = (client: ClientDzd | null) => {
        if (client) {
            void requestClientDelete(client);
            return;
        }
        closeClientDeleteDialog();
    };
    const handleDeleteConfirm = () => handleConfirmDeleteTx();
    const handleInvestorTransaction = async () => handleSaveInvestorTx();
    // V28-3: after moving an investor's money to his client account, offer to send him his summary picture.
    const transferInvestorAndOffer = async (investorId: string, clientId: string) => {
        const ok = await handleTransferInvestorToClient(investorId, clientId);
        const client = clientsDzd.find((c) => c.id === clientId);
        if (ok && client) offerSendToClient(lang === 'ar' ? '✅ حُوّل ماله إلى حسابه كعميل. أرسل له ملخصه.' : '✅ Argent versé sur son compte client. Envoyez-lui son résumé.', client);
        return ok;
    };
    const handleGlobalReset = async () => {
        if (readModelsMode === 'read') {
            setAlert('⚠️ Réinitialisation globale désactivée en mode Read Models.');
            setIsResetModalOpen(false);
            return;
        }
        // The reset deletes collection by collection: checking here avoids a half-done reset
        // that stops at the first closed operation.
        if (periodLockRef.current.lockedThrough !== null) {
            setAlert(t('periodLock.resetRefused') as string);
            setIsResetModalOpen(false);
            return;
        }
        setIsSaving(true);
        try {
            const colls = ['usdt_txs', 'treasury_txs', 'dzd_clients', 'dzd_client_txs', 'treasury_cards', 'manual_assets', 'manual_asset_clients', 'actifTransactions', 'investors', 'investor_transactions', 'inventory_checks'];
            for (const c of colls) {
                const qs = await userDocRef.collection(c).get();
                let batch = db.batch();
                let count = 0;
                for (const d of qs.docs) {
                    batch.delete(d.ref);
                    count++;
                    if (count >= 400) {
                        await batch.commit();
                        batch = db.batch();
                        count = 0;
                    }
                }
                await batch.commit();
            }
            setAlert("✅ Application réinitialisée.");
            setRefreshKey(prev => prev + 1);
            setIsResetModalOpen(false);
        }
        catch (e) {
            setAlert(saveErrorAlert(e, "❌ Erreur lors de la réinitialisation."));
        }
        finally {
            setIsSaving(false);
        }
    };
    const bgApp = "bg-app-bg text-neutral-900";
    const fieldBase = "bg-surface-muted border-border text-neutral-900 focus:ring-primary";
    const {
        isWalletTransferModalOpen, openWalletTransferModal, walletTransferDialogProps,
    } = useWalletTransfers({
        fieldBase, isSaving, setAlert, setIsSaving, t, treasuryStats, userDocRef,
    });
    const {
        isTreasuryBalanceEditModalOpen, isPortfolioBalanceEditModalOpen, openTreasuryBalanceEditModal, openPortfolioBalanceEditModal,
        treasuryBalanceEditDialogProps, portfolioBalanceEditDialogProps,
    } = useBalanceEdits({
        fieldBase, isSaving, portfolioStats, setAlert, setIsSaving, t, transactions, treasuryStats, userDocRef,
    });
    const alertTone = detectAlertTone(alert);
    const activeAlertUndo = alertUndo && alertUndo.message === alert ? alertUndo : null;
    const dismissAlert = useCallback(() => setAlert(''), []);
    // Confirmations leave by themselves; errors and warnings stay until the user closes them.
    useEffect(() => {
        if (!alert)
            return;
        const duration = alertToastDurationMs(alert, alertTone, Boolean(activeAlertUndo));
        if (duration === null)
            return;
        const timer = window.setTimeout(() => setAlert(''), duration);
        return () => window.clearTimeout(timer);
    }, [alert, alertTone, activeAlertUndo]);
    // V24-1: a short vibration tells the result without reading: one pulse saved, two pulses refused (phones that can).
    React.useEffect(() => {
        if (!alert || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
        try {
            if (alertTone === 'success') navigator.vibrate(30);
            else if (alertTone === 'error' || alertTone === 'warning') navigator.vibrate([60, 80, 60]);
        } catch { /* not allowed: nothing */ }
    }, [alert, alertTone]);
    // Smart-engine reference sell prices (target for a normal cash deal) —
    // the single pricing source since the legacy suggested-price system was removed.
    const smartTargetPrices = useMemo(() => {
        const target = (currency: 'USDT' | 'EUR') => quoteSale(smartPricingByCurrency[currency], {
            currency, clientId: null, quantity: 300, payment: { kind: 'cash' },
        }).targetPrice;
        return { usdt: target('USDT'), eur: target('EUR') };
    }, [smartPricingByCurrency]);
    const portfolioPageProps = useMemo(() => ({
        goalHistory,
        // V18: the Analyse page's « does my money work? » and the goal bar.
        analyticsCapital: { total: capitalSnapshot.totalCapital, debts: capitalSnapshot.receivables, stockValue: capitalSnapshot.stockValue },
        monthlyGoal: Number(pricingPlanSync.plan.monthlyGoal) || 0,
        showEur,
        showRmb,
        rmbStock,
        extraStocks,
        statsView,
        setStatsView,
        setIsSettingsModalOpen,
        portfolioStats,
        pendingDeliveries,
        onOpenClient: (clientId: string) => { setSelectedClientId(clientId); setView('dzd'); },
        totalPortfolioValue: ((portfolioStats.usdt.available + (portfolioStats.usdt.locked || 0)) * portfolioStats.usdt.avgBuy + (portfolioStats.eur.available + (portfolioStats.eur.locked || 0)) * portfolioStats.eur.avgBuy),
        smartTargetUsdt: smartTargetPrices.usdt,
        smartTargetEur: smartTargetPrices.eur,
        parseAndEvaluate,
        usdtReportMonth,
        setUsdtReportMonth,
        usdtReportYear,
        setUsdtReportYear,
        reportMonths: (year: number) => year === new Date().getFullYear() ? reportMonthNames.slice(0, new Date().getMonth() + 1) : reportMonthNames,
        // 2024 up to the current year, so a new year can be picked as soon as it starts.
        reportYears: Array.from({ length: Math.max(2026, new Date().getFullYear()) - 2023 }, (_, i) => 2024 + i),
        monthlyStats: { totalUsdtSoldMonth: 0, totalEurBoughtMonth: 0, realizedProfitMonth: 0, monthlyProfitMargin: 0 },
        transactions,
        selectedHeatmapDay,
        setSelectedHeatmapDay,
        fieldBase,
        handleExportUsdtReport,
        dzdDashboardStats: null,
        reportClient,
        setReportClient,
        clientsDzd,
        clientTransactionsDzd,
        reportClientRows,
        getClientFullName,
        reportMonth,
        setReportMonth,
        reportYear,
        setReportYear,
        // V12-11: no pencil on the stock: a quantity is never set by hand without someone behind the movement.
    }), [goalHistory, capitalSnapshot.totalCapital, capitalSnapshot.receivables, capitalSnapshot.stockValue, pricingPlanSync.plan.monthlyGoal, 
        statsView, portfolioStats, smartTargetPrices,
        usdtReportMonth, usdtReportYear, transactions, clientTransactionsDzd, reportClientRows, selectedHeatmapDay,
        fieldBase,
        reportClient, clientsDzd, reportMonth, reportYear, reportMonthNames,
        getClientFullName, handleExportUsdtReport, openPortfolioBalanceEditModal, pendingDeliveries, showEur, showRmb, rmbStock, extraStocks
    ]);
    // Bulk-import clients from CSV. Skips duplicates by name or phone, creates
    // an initial-balance ledger entry when an `initialBalance` column is mapped.
    const handleImportClients = async (rows: Record<string, string>[]): Promise<void> => {
        if (!rows || rows.length === 0)
            return;
        const existingNames = new Set(clientsDzd.map(c => clientNameKey(c.fullName || c.nom)).filter(Boolean));
        const existingPhones = new Set(clientsDzd.map(c => clientPhoneKey(c.phone)).filter(Boolean));
        let added = 0, skipped = 0;
        for (const row of rows) {
            const fullName = (row.fullName || '').trim();
            if (!fullName) {
                skipped++;
                continue;
            }
            const phone = (row.phone || '').trim();
            const nameKey = clientNameKey(fullName);
            const phoneKey = clientPhoneKey(phone);
            if (existingNames.has(nameKey) || (phoneKey && existingPhones.has(phoneKey))) {
                skipped++;
                continue;
            }
            // Also guard against the same client appearing twice in one CSV file.
            existingNames.add(nameKey);
            if (phoneKey)
                existingPhones.add(phoneKey);
            const data: any = {
                fullName,
                phone,
                redotpayId: (row.redotpayId || '').trim(),
                binanceEmail: (row.binanceEmail || '').trim(),
                nom: fullName,
            };
            try {
                const ref = await userDocRef.collection('dzd_clients').add(data);
                const initBalRaw = (row.initialBalance || '').trim().replace(/,/g, '.');
                const initBal = initBalRaw ? Number(initBalRaw) : 0;
                if (!isNaN(initBal) && initBal !== 0) {
                    const { date, time, timestamp } = now();
                    recordClientShadow({
                        operationId: `shadow:csv-client-initial-balance:${ref.id}:${timestamp}`,
                        actorUid: userDocRef.id,
                        effectiveAt: timestamp,
                        kind: 'client_initial_balance',
                        clientId: ref.id,
                        amountDzd: initBal,
                        positionBefore: clientPositionFromLegacyRows([], ref.id, timestamp),
                        reason: 'Import CSV',
                        counterpartAccount: 'equity.client_opening_balance',
                    }, { clientDeltas: { [ref.id]: initBal } });
                    await userDocRef.collection('dzd_client_txs').add({
                        clientId: ref.id, timestamp, date, time,
                        type: 'Solde Initial', montant: initBal, notes: 'Import CSV', paymentMethod: 'Crédit'
                    });
                }
                existingNames.add(fullName.toLowerCase());
                if (phoneKey)
                    existingPhones.add(phoneKey);
                added++;
            }
            catch (e) {
                console.error('CSV import row failed:', e);
                skipped++;
            }
        }
        setAlert(`✅ Import: ${added} ajouté${added > 1 ? 's' : ''}, ${skipped} ignoré${skipped > 1 ? 's' : ''}.`);
    };
    // Client loyalty scores — computed from last 30 days activity
    // Re-use earlyClientLoyaltyMap for badges (same logic, same deps — React will share the result)
    const clientLoyaltyMap = earlyClientLoyaltyMap;
    const openClientToClientTransferModal = React.useCallback((sourceClient: ClientDzd) => {
        const stamp = now();
        const [day, month, year] = stamp.date.split('/');
        openTransferModal(null);
        setTransferFromClientId(sourceClient.id);
        setTransferToClientId('');
        setTransferAmount('');
        setTransferNotes('');
        setTransferDate(year && month && day ? `${year}-${month}-${day}` : '');
        setTransferTime(stamp.time);
    }, [openTransferModal, setTransferAmount, setTransferDate, setTransferFromClientId, setTransferNotes, setTransferTime, setTransferToClientId]);

    // V5-3: « confirm the client's balance » found two clients whose gaps cancel out: the transfer window
    // opens with both clients and the amount typed in; it is saved only when the user presses Save there.
    const openClientTransferPrefilled = React.useCallback((transfer: ClientTransferRequest) => {
        const source = clientsDzd.find((candidate) => candidate.id === transfer.fromClientId);
        if (!source)
            return;
        openClientToClientTransferModal(source);
        setTransferToClientId(transfer.toClientId);
        setTransferAmount(String(transfer.amount));
        setTransferNotes('Transfert oublié (confirmation du solde)');
    }, [clientsDzd, openClientToClientTransferModal, setTransferAmount, setTransferNotes, setTransferToClientId]);

    const clientsPageProps = useMemo(() => ({
        selectedClientId,
        setSelectedClientId,
        openClientModal,
        setIsTransferModalOpen,
        clientSearchQuery,
        setClientSearchQuery,
        clientSortMode,
        setClientSortMode,
        clientsDzd,
        filteredClientsDzd,
        searchedClientsDzd,
        clientBalances,
        getClientFullName,
        handleTouchStart,
        handleTouchEnd,
        openClientSummary: setSummaryClient,
        setClientToDelete: handleClientDeleteRequest,
        selectedClient,
        selectedClientTransactions,
        clientTransactionsDzd,
        reportClientRows,
        transactions,
        profitByTxId: pamLedger.profitByTxId,
        openClientTxModal,
        copiedValue,
        handleCopy,
        handleEditClientTx: handleEditLinkedClientTx,
        handleDeleteClientTxClick: handleDeleteLinkedClientTxClick,
        overdueDebtClients,
        clientLoyaltyMap,
        clientPrevMonthVolume: earlyClientPrevMonthVolumeMap,
        clientLastSellDate: earlyClientLastSellDateMap,
        handleZeroOutBalance,
        onImportClients: handleImportClients,
        userDocRef,
        setAlert,
        onRecordClientTransfer: openClientTransferPrefilled,
        onAgentTransfer: handleClientToClientTransfer,
        onAgentCollect: collectFromAgent,
        pendingDeliveryList: pendingDeliveries.list,
    }), [
        selectedClientId, clientSearchQuery, clientSortMode,
        clientsDzd, filteredClientsDzd, searchedClientsDzd, clientBalances, selectedClient, selectedClientTransactions, clientTransactionsDzd, reportClientRows, transactions, pamLedger.profitByTxId, copiedValue,
        openClientModal, handleTouchStart, handleTouchEnd, setSummaryClient, handleClientDeleteRequest, openClientTxModal,
        handleCopy, handleEditLinkedClientTx, handleDeleteLinkedClientTxClick, overdueDebtClients, clientLoyaltyMap,
        earlyClientPrevMonthVolumeMap, earlyClientLastSellDateMap, handleZeroOutBalance, userDocRef, setAlert, openClientTransferPrefilled, pendingDeliveries.list
    ]);
    if (isInvestorRoute) {
        if (!isFinancialDataReady) {
            return <div className="min-h-screen flex items-center justify-center bg-app-bg text-neutral-500">{t('common.loading')}</div>;
        }
        const investor = derivedInvestors.find(i => i.id === investorIdFromUrl) || derivedInvestors[0];
        if (!investor) {
            return (<div className="min-h-screen flex items-center justify-center bg-app-bg text-neutral-500">
                    {derivedInvestors.length === 0 ? t('investorDashboard.loadingData') : t('investorDashboard.notFound')}
                </div>);
        }
        const myTransactions = investorTransactions.filter(tx => tx.investorId === investor.id);
        const totalCapital = derivedInvestors.reduce((sum, inv) => sum + (inv.isActive ? inv.capitalInvested : 0), 0);
        return (<Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-app-bg text-neutral-500">{t('common.loading')}</div>}>
                <InvestorDashboardPage investor={investor} transactions={myTransactions} globalNetProfit={globalNetProfit} managerFeePercentage={Number(managerFeePercentage)} totalCapital={totalCapital} prepareReport={prepareInvestorReport}/>
            </Suspense>);
    }
    // Quick sell: pre-fills sell form with max qty (price comes from the smart panel)
    const openQuickSell = React.useCallback(() => {
        const usdtAvail = portfolioStats.usdt.available;
        const usdtPam = portfolioStats.usdt.avgBuy;
        if (usdtAvail <= 0 || usdtPam <= 0) {
            openForm('sell_usdt');
            return;
        }
        navigateToView('transactions');
        setTimeout(() => {
            openForm('sell_usdt', null, {
                sellQty: usdtAvail.toFixed(2),
            });
        }, 80); // let navigation settle first
    }, [portfolioStats.usdt.available, portfolioStats.usdt.avgBuy, openForm, navigateToView]);
    const openSmartSale = React.useCallback((prefill: PrefillSell) => {
        navigateToView('transactions');
        window.setTimeout(() => openForm('sell_usdt', null, prefill), 80);
    }, [navigateToView, openForm]);

    const navLabels = useMemo(() => ({
        dashboard: t('nav.dashboard') as string || 'Accueil',
        transactions: t('nav.transactions') as string,
        portfolio: t('nav.portfolio') as string,
        analytics: t('nav.analytics') as string,
        reports: t('nav.reports') as string || 'Rapports',
        clients: t('nav.clients') as string,
        treasury: t('nav.treasury') as string,
        investors: t('nav.investors') as string || 'Investisseurs',
        more: t('nav.more') as string || 'Plus',
        settings: t('common.settings') as string || 'Parametres',
        money: t('nav.money') as string || 'Argent',
        followUp: t('nav.followUp') as string || 'Suivi',
        documents: t('nav.documents') as string || 'Documents',
        expenses: t('nav.expenses') as string || 'Mes dépenses',
        logout: t('common.logout') as string || 'Déconnexion',
        newOperation: t('transactions.newTransaction') as string || 'Nouvelle opération'
    }), [t]);
    const openClientsWithDebtFollowUp = () => {
        setSelectedClientId(null);
        setClientSearchQuery('');
        setClientSortMode('debts_oldest_highest');
        setView('dzd');
    };
    const openDashboardClient = (clientId: string) => {
        setClientSearchQuery('');
        setSelectedClientId(clientId);
        setView('dzd');
    };
    // Monthly recap: shown from the first visit of a new month until dismissed (kept in localStorage).
    const { recap: monthlyRecap, dismiss: dismissMonthlyRecap } = useMonthlyRecap(transactions, pamLedger);

    // Notifications
    const [showNotifBanner, setShowNotifBanner] = React.useState(false);
    const notifications = useNotifications(userDocRef, t);

    // Offer notifications once (after 30s) if not yet asked and supported
    React.useEffect(() => {
        if (!notifications.isSupported || notifications.permAsked || notifications.permission !== 'default') return;
        const timer = setTimeout(() => setShowNotifBanner(true), 30_000);
        return () => clearTimeout(timer);
    }, [notifications.isSupported, notifications.permAsked, notifications.permission]);

    // Auto-trigger overdue + distribution notifications
    React.useEffect(() => {
        if (notifications.permission !== 'granted') return;
        // Overdue
        if (overdueDebtClients.length > 0) {
            notifications.notifyOverdueClients(
                overdueDebtClients.length,
                overdueDebtClients.map(c => c.fullName)
            );
        }
        // Investor profit
        const totalAvailable = derivedInvestors
            .filter(i => i.isActive && !i.isManager)
            .reduce((s, i) => s + Number(i.availableProfit || 0), 0);
        if (totalAvailable > 10_000) {
            notifications.notifyInvestorProfit(totalAvailable);
        }
    }, [notifications.permission, overdueDebtClients, derivedInvestors]);
    // The number on the app's icon: what is waiting (late clients, terms, the count), where the phone allows it.
    React.useEffect(() => {
        if (notifications.permission !== 'granted') return;
        setAppBadgeCount(overdueDebtClients.length + investorTerms.reminders.length + (inventoryReminder.reminder ? 1 : 0));
    }, [notifications.permission, overdueDebtClients.length, investorTerms.reminders.length, inventoryReminder.reminder]);
    // Investors' quarterly terms on the phone: once a day, without the ones put off with « remind me
    // in 3 days », and only after the server answered so a decision saved on another phone counts.
    React.useEffect(() => {
        if (notifications.permission !== 'granted' || !investorTermsSynced) return;
        notifications.notifyInvestorTerms(investorTerms.reminders);
    }, [notifications.permission, investorTermsSynced, investorTerms.reminders]);
    // V12-13: habits against forgetting: subscriptions due, the evening count, small expenses, late recordings, P2P accounts.
    const habitsNow = Date.now();
    const subscriptionsState = useSubscriptions(userDocRef as never, isFinancialDataReady);
    const subscriptionsDue = useMemo(() => dueSubscriptions(subscriptionsState.subscriptions, habitsNow), [subscriptionsState.subscriptions, Math.floor(habitsNow / 3_600_000)]); // eslint-disable-line react-hooks/exhaustive-deps
    const eveningCount = inventoryReminder.lastTimestamp !== undefined && eveningCountDue(inventoryReminder.lastTimestamp ?? null, habitsNow);
    const smallExpenses = useMemo(() => ({ spent: smallExpensesThisMonth(personalExpenses.map((tx) => ({ timestamp: tx.timestamp, amount: Number((tx as { amountDzd?: number }).amountDzd ?? tx.amount) })), habitsNow), budget: readSmallBudget() }), [personalExpenses, Math.floor(habitsNow / 3_600_000)]); // eslint-disable-line react-hooks/exhaustive-deps
    const lateRecordings = useMemo(() => lateRecordingsThisMonth(treasuryTransactions as ReadonlyArray<{ timestamp?: number; recordedAt?: number }>, habitsNow), [treasuryTransactions, Math.floor(habitsNow / 3_600_000)]); // eslint-disable-line react-hooks/exhaustive-deps
    const p2pUnbalanced = useMemo(() => clientsDzd.filter((client) => client.isP2P && Math.abs(clientBalances.get(client.id) ?? 0) >= 1).map((client) => ({ id: client.id, name: (client.fullName || client.nom || '').trim(), balance: clientBalances.get(client.id) ?? 0 })), [clientsDzd, clientBalances]);
    const recordSubscription = (sub: Subscription) => {
        openPersonalWithdrawalModal();
        setPersonalWithdrawalMethod(sub.wallet);
        setPersonalWithdrawalAmount(String(sub.amount));
        setPersonalWithdrawalNote(sub.name);
        subscriptionsState.markHandled(sub.id, monthKey(Date.now()));
    };
    // The app icon's « Dépense rapide » shortcut opens the personal expense window once the data is ready.
    React.useEffect(() => {
        if (!isFinancialDataReady || typeof window === 'undefined')
            return;
        const params = new URLSearchParams(window.location.search);
        if (params.get('action') !== 'quick-expense')
            return;
        params.delete('action');
        window.history.replaceState(null, '', `${window.location.pathname}${params.toString() ? `?${params}` : ''}${window.location.hash}`);
        openPersonalWithdrawalModal();
    }, [isFinancialDataReady]); // eslint-disable-line react-hooks/exhaustive-deps
    // On the phone, once a day each: the subscriptions of the day, and the evening count.
    React.useEffect(() => {
        if (notifications.permission !== 'granted' || !isFinancialDataReady)
            return;
        const day = new Date().toDateString();
        const once = (key: string, send: () => void) => {
            try {
                if (localStorage.getItem(key) === day) return;
                localStorage.setItem(key, day);
            }
            catch { return; }
            send();
        };
        if (subscriptionsDue.length > 0)
            once('app_notif_last_subscriptions', () => notifications.showNotification(t('habits.subsNotifTitle') as string, subscriptionsDue.map((sub) => `${sub.name} · ${sub.amount} ${sub.wallet}`).join(', '), { tag: 'subscriptions' }));
        if (eveningCount)
            once('app_notif_last_evening_count', () => notifications.showNotification(t('habits.eveningTitle') as string, t('habits.eveningBody') as string, { tag: 'evening-count' }));
    }, [notifications.permission, isFinancialDataReady, subscriptionsDue, eveningCount]); // eslint-disable-line react-hooks/exhaustive-deps
    // V12-1: money movements nothing explains, counted for the Home page and its bell, and a phone notification
    // as soon as a new one appears. Only once the server has answered, so a cached list never counts.
    const homeMovementReasons = useMovementReasons(userDocRef as never, isFinancialDataReady, () => undefined);
    const unexplainedMovementCount = useMemo(() => buildMovementReview({ treasury: treasuryTransactions, crypto: transactions, clientRows: clientTransactionsDzd, reasons: homeMovementReasons.reasons }).unexplained.length, [treasuryTransactions, transactions, clientTransactionsDzd, homeMovementReasons.reasons]);
    const movementsCounted = isFinancialDataReady && !isAwaitingServerSync;
    React.useEffect(() => {
        if (movementsCounted)
            notifications.notifyUnexplainedMovements(unexplainedMovementCount);
    }, [movementsCounted, unexplainedMovementCount]);
    // V22-1: a phone notification for each new activation request (the operator's account only). The first reading
    // only remembers the list, so old requests are not announced again.
    React.useEffect(() => {
        const ids = accessRequests.requests.map((r) => r.uid);
        let known: string[] | null = null;
        try { const raw = localStorage.getItem('app_known_access_requests'); known = raw ? JSON.parse(raw) : null; localStorage.setItem('app_known_access_requests', JSON.stringify(ids)); } catch { return; }
        if (!known || notifications.permission !== 'granted') return;
        const fresh = accessRequests.requests.filter((r) => !known!.includes(r.uid));
        for (const r of fresh)
            notifications.showNotification(lang === 'ar' ? 'طلب تفعيل جديد' : 'Nouvelle demande d’activation', `${r.name}${r.phone ? ` · ${r.phone}` : ''}`, { tag: `access-request-${r.uid}` });
    }, [accessRequests.requests]);
    // The same reminder on the phone, once a day; nothing while it is put off or the server has not answered.
    React.useEffect(() => {
        if (notifications.permission !== 'granted' || !inventoryReminder.reminder) return;
        notifications.notifyInventoryReminder(inventoryReminder.reminder);
    }, [notifications.permission, inventoryReminder.reminder]);
    // A term reminder on the home page opens the investor's page with the existing window on top,
    // as the same buttons do on that page.
    const openInvestorTermWindow = (investorId: string, action: 'reinvest' | 'withdraw') => {
        const investor = derivedInvestors.find((item) => item.id === investorId);
        if (!investor)
            return;
        setSelectedInvestorId(investorId);
        setView('investors');
        if (action === 'reinvest') {
            setReinvestInput((investor.availableProfit || 0).toFixed(2));
            setIsReinvestModalOpen(true);
            return;
        }
        // V28-1: a stopped investor with no profit left is paid back from his capital.
        setInvestorTxType(Number(investor.stoppedAt) > 0 && Number(investor.availableProfit || 0) <= 0.5 ? 'withdraw_capital' : 'withdraw_profit');
        setIsInvestorTxModalOpen(true);
    };
    const { recap: weeklyRecap, dismiss: dismissWeeklyRecap } = useWeeklyRecap({
        transactions,
        clientTransactionsDzd,
        clientsDzd,
        getClientFullName,
        providedPamLedger: pamLedger,
    });
    // Recaps and the notification request appear among the dashboard alerts.
    const enableNotifications = async () => {
        const result = await notifications.requestPermission();
        setShowNotifBanner(false);
        return result;
    };
    const dismissNotificationPrompt = () => {
        setShowNotifBanner(false);
        localStorage.setItem('app_notification_perm_asked', '1');
    };
    const dashboardSummary = shouldUseDashboardReadModel ? dashboardSummaryRead.dashboardSummary : null;
    const dashboardDailyOverview = dashboardSummary?.dailyOverview ?? dailyOverview;
    const dashboardManagerProfitBreakdown = dashboardSummary?.investors.managerProfitBreakdown ?? managerProfitBreakdown;
    const dashboardFinancialAudit = dashboardSummary?.financialAudit ?? financialAudit;
    const dashboardPortfolioStats = useMemo(() => {
        if (!dashboardSummary)
            return portfolioStats;
        return {
            usdt: dashboardSummary.portfolio.usdt,
            eur: dashboardSummary.portfolio.eur,
        };
    }, [dashboardSummary, portfolioStats]);
    const dashboardTreasuryStats = useMemo(() => {
        if (!dashboardSummary)
            return treasuryStats;
        return {
            caisse: dashboardSummary.money.caisseBalance,
            baridi: dashboardSummary.money.baridiBalance,
        };
    }, [dashboardSummary, treasuryStats]);
    const dashboardTotals = useMemo(() => {
        if (!dashboardSummary)
            return totals;
        return {
            totalDettes: -Math.abs(Number(dashboardSummary.money.clientReceivables || 0)),
            totalAvances: Math.abs(Number(dashboardSummary.money.clientAdvances || 0)),
        };
    }, [dashboardSummary, totals]);
    const dashboardInvestorBreakdown = dashboardSummary?.investors.investorBreakdown ?? investorBreakdown;
    const dashboardInvestorLiability = dashboardSummary?.money.investorLiability ?? investorLiability;
    const dashboardCapitalSnapshot = dashboardSummary?.capitalSnapshot ?? capitalSnapshot;
    const dashboardServicesSummary = dashboardSummary?.services ?? servicesSummary;
    const effectiveDashboardDebtClients = dashboardSummary?.clients.topOverdueClients.items ?? dashboardDebtClients;
    const dashboardCanQuickSell = Number(dashboardPortfolioStats?.usdt?.available || 0) > 0;
    const dashboardPageProps = {
        // V15-2: the owner's other dinar accounts, one tile each after the Caisse and BaridiMob.
        otherCashAccounts: CASH_ACCOUNTS.filter((account) => account.custom && (isAccountShown(account.id) || Number(treasuryStats.accounts?.[account.id] ?? 0) !== 0)).map((account) => ({ id: account.id, name: account.name, balance: Number(treasuryStats.accounts?.[account.id] ?? 0) })),
        rmbInStock: rmbStock.quantity,
        extraInStock: EXTRA_CURRENCY_CODES.filter((code) => code !== 'RMB').map((code) => ({ code, quantity: extraStocks[code]?.quantity ?? 0 })),
        dailyOverview: dashboardDailyOverview,
        managerProfitBreakdown: dashboardManagerProfitBreakdown,
        financialAudit: dashboardFinancialAudit,
        portfolioStats: dashboardPortfolioStats,
        treasuryStats: dashboardTreasuryStats,
        totals: dashboardTotals,
        treasuryCards: dashboardSummary ? [] : treasuryCards,
        investorLiability: dashboardInvestorLiability,
        investorBreakdown: dashboardInvestorBreakdown,
        capitalSnapshot: dashboardCapitalSnapshot,
        servicesSummary: dashboardServicesSummary,
        globalNetProfit,
        overdueDebtClients: effectiveDashboardDebtClients,
        overdueDebtClientCount: dashboardSummary?.clients.topOverdueClients.itemCount ?? dashboardDebtClients.length,
        isDataReady: isFinancialDataReady,
        onNewTransaction: () => openForm('buy_usdt'),
        onOpenClients: () => { setSelectedClientId(null); setView('dzd'); },
        onOpenClient: openDashboardClient,
        onOpenClientDebts: openClientsWithDebtFollowUp,
        onOpenTreasury: () => setView('tresorerie'),
        onOpenDayClose: openDayClose,
        unexplainedMovementCount: movementsCounted ? unexplainedMovementCount : 0,
        habits: { subscriptionsDue: subscriptionsDue.map((sub) => ({ id: sub.id, name: sub.name, amount: sub.amount, wallet: sub.wallet })), eveningCount, smallExpenses, lateRecordings, p2pUnbalanced },
        onRecordSubscription: (id: string) => { const sub = subscriptionsDue.find((item) => item.id === id); if (sub) recordSubscription(sub); },
        onQuickExpense: openPersonalWithdrawalModal,
        onOpenInventory: () => {
            setView('tresorerie');
            window.setTimeout(() => document.getElementById('inventory')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350);
        },
        pendingDeliveries,
        onReviewMovements: () => {
            setView('tresorerie');
            window.setTimeout(() => document.getElementById('movement-review')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350);
        },
        onOpenAnalytics: () => setView('analytics'),
        onOpenPersonalWithdrawal: openPersonalWithdrawalModal,
        transactions: dashboardSummary ? EMPTY_TRANSACTIONS : transactions,
        clientTransactionsDzd: dashboardSummary ? EMPTY_CLIENT_TRANSACTIONS_DZD : clientTransactionsDzd,
        clientsDzd: dashboardSummary ? EMPTY_CLIENTS_DZD : clientsDzd,
        treasuryTransactions: dashboardSummary ? EMPTY_TREASURY_TRANSACTIONS : treasuryTransactions,
        profitByTxId: dashboardSummary ? EMPTY_PROFIT_BY_TX_ID : pamLedger.profitByTxId,
        getRelativeDateLabel,
        getClientFullName,
        openForm,
        openAdjustmentModal,
        setTxToDelete,
        handleEditPortfolioTx,
        handleEditClientTx: handleEditLinkedClientTx,
        handleEditTreasuryTx,
        handleDeleteClientTxClick: handleDeleteLinkedClientTxClick,
        setTreasuryTxToDelete,
        onOpenTransactions: () => setView('transactions'),
        onQuickSell: dashboardCanQuickSell ? openQuickSell : undefined,
        quickSellPreview: dashboardCanQuickSell ? {
            qty: dashboardPortfolioStats.usdt.available,
            price: smartTargetPrices.usdt > 0 ? smartTargetPrices.usdt : dashboardPortfolioStats.usdt.avgBuy,
            pam: dashboardPortfolioStats.usdt.avgBuy,
        } : null,
        suggestedGoal: goalSuggestion?.target ?? Math.round(salesHistory90.avgMonthlyProfit),
        onSaveGoal: (goal: number) => pricingPlanSync.savePlan({ monthlyGoal: goal }),
        monthlyGoal: monthlyGoalState,
        goalCoach: goalCoach?.coach ?? null,
        goalAlerts,
        guardAlerts,
        backupDueDays: transactions.length > 0 && (backupAgeDays === null || backupAgeDays >= 7) ? (backupAgeDays ?? -1) : null,
        onOpenBackup: openSettingsModal,
        accessRequestCount: accessRequests.requests.length,
        minimumGoal: goalCoach?.minimum ?? 0,
        onKeepGoal: decideGoalThisWeek,
        weeklyRecap,
        onDismissWeeklyRecap: dismissWeeklyRecap,
        monthlyRecap,
        onDismissMonthlyRecap: dismissMonthlyRecap,
        showNotificationPrompt: showNotifBanner && notifications.permission === 'default',
        onEnableNotifications: enableNotifications,
        onDismissNotificationPrompt: dismissNotificationPrompt,
        investorTerms: investorTerms.reminders,
        investorExits,
        onInvestorTermReinvest: (investorId: string) => openInvestorTermWindow(investorId, 'reinvest'),
        onInvestorTermWithdraw: (investorId: string) => openInvestorTermWindow(investorId, 'withdraw'),
        onInvestorTermSnooze: investorTerms.snooze,
        inventoryReminder: inventoryReminder.reminder,
        onInventoryReminderSnooze: inventoryReminder.snooze,
    };
    // Deleting, or opening the edit form of, an operation of a closed month is refused at once.
    const unlessClosedMonth = <T extends { timestamp?: unknown } | null>(open: (item: T) => unknown) => (item: T) => {
        if (item && refuseIfClosedMonth(item.timestamp))
            return;
        return open(item);
    };
    const mainContentProps = { t, dailyOverview, userDocRef, setAlert, isFinancialDataReady, view, DashboardPage, dashboardPageProps, TransactionsPage, openAdjustmentModal, openForm, filterMode, setFilterMode, transactions, digitalServiceTransactions, profitByTxId: pamLedger.profitByTxId, getRelativeDateLabel, clientTransactionsDzd, clientsDzd, getClientFullName, setTxToDelete: unlessClosedMonth<Tx | TreasuryTx | null>(setTxToDelete), openDateFilterModal, dateRange, setDateRange, openNewOperationMenu, openDeliveryExpenseModal, openDigitalServiceModal: unlessClosedMonth<DigitalServiceTransaction | null>(openDigitalServiceModal), handleDeleteDigitalService: unlessClosedMonth<DigitalServiceTransaction>(handleDeleteDigitalService), treasuryTransactions, handleEditPortfolioTx, handleEditClientTx: handleEditLinkedClientTx, handleEditTreasuryTx, handleDeleteClientTxClick: handleDeleteLinkedClientTxClick, setTreasuryTxToDelete: unlessClosedMonth<TreasuryTx | null>(setTreasuryTxToDelete), PortfolioPage, portfolioPageProps, AnalyticsPage, PersonalExpensesPage, personalExpenses, managerAvailableProfit, managerExists, openReconcileAdvanceModal: unlessClosedMonth<TreasuryTx>(openReconcileAdvanceModal), openEditPersonalExpense: unlessClosedMonth<TreasuryTx>(openEditPersonalExpense), setPersonalExpenseToDelete: unlessClosedMonth<TreasuryTx | null>(setPersonalExpenseToDelete), handleExportPersonalExpensesReport, ClientsPage, clientsPageProps, openClientToClientTransferModal, fieldBase, TresoreriePage, treasuryStats, totals, portfolioStats: walletPortfolioStats, investorLiability, investorBreakdown, capitalSnapshot, globalNetProfit, managerProfitBreakdown, financialAudit, openTreasuryCardModal, treasuryCards, setTreasuryCardToDelete, openTreasuryBalanceEditModal, openPortfolioBalanceEditModal, selectedInvestorId, setSelectedInvestorId, InvestorDetailsPage, derivedInvestors, investorTransactions, investorEconomicsTotals: investorEconomics.totals, setInvestorTxType, setIsInvestorTxModalOpen, setReinvestInput, setIsReinvestModalOpen, setInvestorTxToDelete: unlessClosedMonth<InvestorTransaction | null>(setInvestorTxToDelete), managerFeePercentage, managerFeeHistory, InvestorsPage, openInvestorModal, setInvestorToDelete, saveManagerFeePercentage, prepareInvestorReport, handleApplyLock24hToRecentBuys, periodLock: periodLockProps, investorTermsByInvestorId: investorTerms.byInvestorId, inventoryReady: isFinancialDataReady && !isAwaitingServerSync, openInventoryAction, openInventoryCorrection, openMovementForClient, handleStopInvestor, handleCloseStoppedInvestor, handleLinkInvestorClient, handleTransferInvestorToClient: transferInvestorAndOffer };
    const clientTransferDialogProps = useMemo(() => ({
        isOpen: isTransferModalOpen, onClose: closeTransferModal, fieldBase,
        fromClientId: transferFromClientId, setFromClientId: setTransferFromClientId, toClientId: transferToClientId, setToClientId: setTransferToClientId,
        amount: transferAmount, setAmount: setTransferAmount, notes: transferNotes, setNotes: setTransferNotes,
        onSave: editingTransferTx ? handleSaveTransfer : handleClientToClientTransferSave,
        isSaving, clients: selectableClients(clientsDzd, [transferFromClientId, transferToClientId]).map(c => ({ id: c.id, label: getClientFullName(c) })), fromBalance: transferFromBalance,
        toBalance: transferToBalance,
        onMaxFrom: () => setTransferAmount(getClientTransferableAmount(transferFromClientId).toString()),
        maxDisabled: !transferFromClientId || getClientTransferableAmount(transferFromClientId) <= 0,
        date: transferDate, setDate: setTransferDate, time: transferTime, setTime: setTransferTime,
        dateLabel: t('common.date'), timeLabel: t('common.time'),
        title: editingTransferTx ? `${t('common.edit')} ${t('transactions.clientTransfer')}` : t('transactions.clientTransfer'), infoText: t('transactions.transferDebtCredit'), fromLabel: t('transactions.from'),
        toLabel: t('transactions.to'), amountLabel: t('transactions.amount'), notesLabel: t('common.notesOptional'),
        filterClientsLabel: t('transactions.filterClients'), balanceLabel: t('common.balance'), dinarLabel: t('common.dinar'),
        confirmLabel: editingTransferTx ? t('common.save') : t('transactions.confirmTransfer')
    }), [isTransferModalOpen, closeTransferModal, fieldBase, transferFromClientId, transferToClientId, transferAmount, transferNotes, transferDate, transferTime, handleSaveTransfer, handleClientToClientTransferSave, isSaving, clientsDzd, getClientFullName, transferFromBalance, transferToBalance, setTransferAmount, getClientTransferableAmount, editingTransferTx, t]);

    const dateFilterDialogProps = useMemo(() => ({
        isOpen: isDateFilterModalOpen, onClose: () => setIsDateFilterModalOpen(false), fieldBase,
        startDate: tempStartDate, setStartDate: setTempStartDate, endDate: tempEndDate, setEndDate: setTempEndDate,
        onClear: handleClearDateFilter, onApply: handleApplyDateFilter, title: t('transactions.filterByDate'),
        startLabel: t('transactions.startDate'), endLabel: t('transactions.endDate'), clearLabel: t('transactions.clear'),
        applyLabel: t('transactions.apply')
    }), [isDateFilterModalOpen, fieldBase, tempStartDate, tempEndDate, handleClearDateFilter, handleApplyDateFilter, t]);
    const isClientOperationsOpen = isClientTxModalOpen || isAdjustmentModalOpen;
    const isTransferAndFilterDialogsOpen = isTransferModalOpen || isTreasuryBalanceEditModalOpen || isPortfolioBalanceEditModalOpen || isDateFilterModalOpen;
    const isTransactionDialogOpen = mode !== null;
    const isClientCrudDialogsOpen = Boolean(txToDelete || clientTxToDelete || isClientModalOpen || clientToDelete);
    const isUtilityDialogsOpen = isSettingsModalOpen || isResetModalOpen || isTreasuryCardModalOpen || treasuryCardToDelete !== null || treasuryTxToDelete !== null;
    const isClientSummaryOpen = summaryClient !== null;
    const isInvestorDialogsOpen = isInvestorModalOpen || investorToDelete !== null || isInvestorTxModalOpen || investorTxToDelete !== null || isReinvestModalOpen;
    const hasOpenMainAppDialog = isWalletTransferModalOpen
        || isClientOperationsOpen
        || isTransferAndFilterDialogsOpen
        || isTransactionDialogOpen
        || isClientCrudDialogsOpen
        || isUtilityDialogsOpen
        || isClientSummaryOpen
        || isInvestorDialogsOpen
        || isDeliveryExpenseModalOpen
        || isDigitalServiceModalOpen
        || isPersonalWithdrawalModalOpen
        || isReconcileAdvanceModalOpen
        || personalExpenseToDelete !== null;
    // Wire Android/browser system back button. Highest-priority handler first;
    // falls through to changing the active tab toward `transactions` (root).
    useBackHandler([
        // An open window closes first, the one on top only.
        closeTopOverlay,
        () => { if (personalExpenseToDelete) {
            setPersonalExpenseToDelete(null);
            return true;
        } return false; },
        () => { if (selectedInvestorId) {
            setSelectedInvestorId(null);
            return true;
        } return false; },
        () => { if (selectedClientId) {
            setSelectedClientId(null);
            return true;
        } return false; },
        () => { if (view !== 'dashboard') {
            startTransition(() => setView('dashboard'));
            return true;
        } return false; }
    ]);

    // Pricing context for the smart sell assistant
    // V16-2: the full backup (every collection of the account), not only what the pages have loaded.
    const handleExportBackup = React.useCallback(async () => {
        if (!userDocRef) return;
        try {
            const { backup, total } = await buildFullBackup(userDocRef as never);
            const json = JSON.stringify(backup, null, 1);
            const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `prodigital_backup_${backup.exportedAt.slice(0, 16).replace(/[:T]/g, '-')}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            try { localStorage.setItem(LAST_BACKUP_KEY, backup.exportedAt); } catch { /* private mode */ }
            setLastBackupAt(backup.exportedAt);
            console.info(`Backup: ${total} documents`);
            setAlert('✅ Sauvegarde téléchargée avec succès.');
        } catch (error) {
            console.error('Backup failed:', error);
            setAlert('❌ Erreur lors de la sauvegarde.');
        }
    }, [userDocRef, setAlert]);
    const rmbHoldings = (() => {
        const of = (stats?: { available?: number; locked?: number; avgBuy?: number }) => ({ available: Number(stats?.available || 0), avgBuy: Number(stats?.avgBuy || 0) });
        return { ...Object.fromEntries(EXTRA_CURRENCY_CODES.map((code) => [code, of((pamLedger.holdings as Record<string, any> | undefined)?.[code])])), USDT: of(portfolioStats.usdt), EUR: of(portfolioStats.eur) } as Record<TradeCurrencyCode, { available: number; avgBuy: number }>;
    })();
    const rmbTradeSource = React.useMemo(() => ({ transactions, clientTransactions: clientTransactionsDzd, profitByTxId: pamLedger.profitByTxId }), [transactions, clientTransactionsDzd, pamLedger.profitByTxId]);
    return (<AccountUsageContext.Provider value={accountUsage}><CurrencyVisibilityProvider hidden={hiddenCurrencies.hidden}><div className={`min-h-screen bg-gradient-to-br ${bgApp} transition-colors duration-300`}>
            {showOnboarding && <Suspense fallback={null}><OnboardingFlow userDocRef={userDocRef as never} onFinish={finishOnboarding}/></Suspense>}
            <OfflineBanner />
            <div className="mx-auto max-w-4xl px-page-x pb-24 sm:px-4">
                    <MainHeaderBar {...{ view, setView: navigateToView, globalSearchTitle: t('common.globalSearch'), handleOpenGlobalSearch, onOpenSettings: openSettingsModal, onSignOut: handleSignOut, labels: navLabels }}/>

                {isAwaitingServerSync && (<div role="status" className="-mt-1 mb-2 flex items-center gap-2 text-xs font-semibold text-neutral-600">
                        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-warning"/>
                        <span>{t('common.syncLine')}</span>
                    </div>)}
                <MainContentArea onOpenInvestors={() => { setSelectedInvestorId(null); setView('investors'); window.scrollTo(0, 0); }} {...mainContentProps}/>

                <AppBottomNav view={view} onSelect={navigateToView} labels={navLabels} onNewOperation={isFinancialDataReady ? openNewOperationMenu : undefined} onOpenSettings={openSettingsModal} onSignOut={handleSignOut} overdueCount={dashboardPageProps.overdueDebtClientCount}/>

                <NewTransactionMenuDialog isOpen={isNewOperationMenuOpen} onClose={closeNewOperationMenu} t={t as (key: string) => string} openForm={(mode) => openForm(mode)} openWalletTransferModal={openWalletTransferModal} openTransferModal={openTransferModal} openAdjustmentModal={(type) => openAdjustmentModal(type)} openDeliveryExpenseModal={openDeliveryExpenseModal} openDigitalServiceModal={() => openDigitalServiceModal(null)} openPersonalWithdrawalModal={openPersonalWithdrawalModal} showUsdt={showUsdt || portfolioStats.usdt.available > 0} showEur={showEur} showRmb={showRmb} openRmb={(kind, currency = 'RMB') => openExtraTrade(kind, currency as TradeCurrencyCode)} balances={{ USDT: portfolioStats.usdt.available, EUR: portfolioStats.eur.available, ...Object.fromEntries((Object.entries(extraStocks) as Array<[string, ExtraStock]>).map(([code, stock]) => [code, stock.quantity])) }} hidden={hiddenCurrencies.hidden.filter((code) => !((extraStocks[code]?.quantity ?? 0) > 0))}/>
                {tradeWin && (<Suspense fallback={null}><RmbTradeDialog kind={tradeWin?.kind ?? null} currency={tradeWin?.currency ?? 'RMB'} initialSource={tradeWin?.source ?? null} onClose={() => setTradeWin(null)} onSwitch={switchTradeWindow} holdings={rmbHoldings} clientsDzd={clientsDzd} openClientModal={openClientModal} fieldBase={fieldBase} onSave={saveRmbTrade} parseAndEvaluate={parseAndEvaluate} tradeSource={rmbTradeSource}/></Suspense>)}

                {dayClose && isDayCloseOpen && (<Suspense fallback={null}><DayCloseSheet isOpen={isDayCloseOpen} onClose={() => setIsDayCloseOpen(false)} day={dayClose} wallets={dayCloseWallets} accountName={dayCloseAccountName} onCount={() => { setIsDayCloseOpen(false); setView('tresorerie'); }}/></Suspense>)}
                {alert && (<AppToast message={translateAlert(alert, lang, t)} tone={alertTone} closeLabel={t('common.close')} onClose={dismissAlert} actionLabel={activeAlertUndo ? (activeAlertUndo.label === 'send' ? (activeAlertUndo.name ? (lang === 'ar' ? `أرسل إلى ${activeAlertUndo.name}` : `Envoyer à ${activeAlertUndo.name}`) : (lang === 'ar' ? 'أرسل للعميل' : 'Envoyer au client')) : t('common.undo')) : undefined} onAction={activeAlertUndo ? () => { setAlert(''); activeAlertUndo.run(); } : undefined} actionIcon={activeAlertUndo?.label === 'send' ? 'share' : 'undo'}/>)}


                {isGlobalSearchOpen && (<Suspense fallback={null}>
                        <GlobalSearchDialog {...{ isOpen: isGlobalSearchOpen, onClose: closeGlobalSearch, fieldBase, query: globalSearchQuery, setQuery: setGlobalSearchQuery, results: globalSearchResults, onSelectResult: handleSelectGlobalSearchResult, title: t('common.globalSearch'), placeholder: t('common.searchPlaceholder'), noResultsText: t('common.noResults'), clientsText: t('nav.clients'), transactionsText: t('nav.transactions') }}/>
                    </Suspense>)}

                {isMonthPlanOpen && (
                    <Suspense fallback={null}>
                        <MonthPlanSheet
                            isOpen={isMonthPlanOpen}
                            onClose={() => setIsMonthPlanOpen(false)}
                            context={smartPricingCtx}
                            suggestedGoal={goalSuggestion?.target ?? Math.round(salesHistory90.avgMonthlyProfit)}
                            clients={monthPlanClients}
                            syncState={pricingPlanSync.syncState}
                            onSavePlan={pricingPlanSync.savePlan}
                            onSavePolicy={pricingPlanSync.savePolicy}
                            onSaveDailyMarketOverride={pricingPlanSync.saveDailyMarketOverride}
                            onSaveDailyClientOverride={pricingPlanSync.saveDailyClientOverride}
                            onClearOverride={pricingPlanSync.clearOverride}
                            onUseInSale={openSmartSale}
                        />
                    </Suspense>
                )}

                {reportWindow && (<Suspense fallback={null}>
                        {reportWindow.kind === 'monthly' && <MonthlyReportDialog onClose={closeReportWindow} input={reportWindow.input}/>}
                        {reportWindow.kind === 'expenses' && <ExpensesReportDialog onClose={closeReportWindow} periodKey={reportWindow.periodKey} expenses={reportWindow.expenses} managerProfitAvailable={reportWindow.managerProfitAvailable}/>}
                    </Suspense>)}
            </div>

            {hasOpenMainAppDialog && (<Suspense fallback={null}>
            <ErrorBoundary key="dialogs">
            <MainAppDialogs {...{
        profitByTxId: pamLedger.profitByTxId,
        isWalletTransferModalOpen, walletTransferDialogProps,
        isClientOperationsOpen,
        isClientTxModalOpen, setIsClientTxModalOpen,
        editingClientTx,
        clientTxType, setClientTxType,
        clientTxUsdtAmount, setClientTxUsdtAmount,
        clientTxSellPrice, setClientTxSellPrice,
        clientTxEurAmount, setClientTxEurAmount,
        clientTxEurPrice, setClientTxEurPrice,
        clientTxAmount, setClientTxAmount,
        clientTxNotes, setClientTxNotes,
        clientTxPaymentStatus, setClientTxPaymentStatus,
        clientTxLinkedClientId,
        clientTxReceiverClientId, setClientTxReceiverClientId,
        handleSaveClientTx,
        selectedClientId,
        isAdjustmentModalOpen, setIsAdjustmentModalOpen,
        editingTreasuryTx,
        adjustmentTab, setAdjustmentTab, adjustmentTabChosen, setAdjustmentTabChosen, adjustmentAssetChosen, setAdjustmentAssetChosen,
        adjustmentAsset, setAdjustmentAsset,
        adjustmentAmount, setAdjustmentAmount,
        adjustmentClientId, setAdjustmentClientId, adjustmentReason, setAdjustmentReason, onAdjustmentRedirect,
        adjustmentPrice, setAdjustmentPrice,
        adjustmentNote, setAdjustmentNote,
        isDeliveryExpenseModalOpen, closeDeliveryExpenseModal,
        openDeliveryExpenseModal,
        deliveryExpenseAmount, setDeliveryExpenseAmount,
        deliveryExpenseMethod, setDeliveryExpenseMethod,
        deliveryExpenseDate, setDeliveryExpenseDate,
        deliveryExpenseNote, setDeliveryExpenseNote, deliveryExpensePayee, setDeliveryExpensePayee, editingDeliveryExpense,
        deliveryExpensePreview,
        handleSaveDeliveryExpense,
        isDigitalServiceModalOpen, closeDigitalServiceModal,
        isDigitalServiceSaving,
        digitalServiceClientId, setDigitalServiceClientId, digitalServiceSupplierId, setDigitalServiceSupplierId,
        digitalServiceName, setDigitalServiceName,
        digitalServicePurchaseWallet, setDigitalServicePurchaseWallet,
        digitalServicePurchaseAmount, setDigitalServicePurchaseAmount,
        digitalServiceSaleWallet, setDigitalServiceSaleWallet,
        digitalServiceSaleAmount, setDigitalServiceSaleAmount,
        digitalServiceDate, setDigitalServiceDate,
        digitalServiceNote, setDigitalServiceNote,
        digitalServicePreview,
        handleSaveDigitalService,
        isPersonalWithdrawalModalOpen, closePersonalWithdrawalModal,
        personalWithdrawalAmount, setPersonalWithdrawalAmount,
        personalWithdrawalMethod, setPersonalWithdrawalMethod,
        personalWithdrawalDate, setPersonalWithdrawalDate,
        personalWithdrawalNote, setPersonalWithdrawalNote,
        personalWithdrawalMode, setPersonalWithdrawalMode,
        personalWithdrawalPreview,
        editingPersonalExpenseTx,
        personalExpenseToDelete, setPersonalExpenseToDelete,
        handleSavePersonalWithdrawal,
        handleDeletePersonalExpense,
        managerAvailableProfit, managerCapitalInvested, managerExists,
        isReconcileAdvanceModalOpen, closeReconcileAdvanceModal,
        reconcileAdvanceTx, reconcileActualAmount, setReconcileActualAmount,
        reconcileSpentDescription, setReconcileSpentDescription,
        handleReconcilePersonalAdvance,
        clientBalances, portfolioStats, treasuryStats,
        clientsDzd, getClientFullName,
        treasuryCards,
        handleGlobalAdjustment,
        fieldBase, t,
        isSaving, setAlert,
        isTransferAndFilterDialogsOpen,
        clientTransferDialogProps,
        treasuryBalanceEditDialogProps,
        portfolioBalanceEditDialogProps,
        dateFilterDialogProps,
        isTransactionDialogOpen,
        mode, editingTx, closeForm, openForm,
        buyUsdtMode, setBuyUsdtMode,
        setEurDzdPrice,
        buyUsdtAmount, setBuyUsdtAmount,
        isTotalManual, setIsTotalManual,
        buyUsdtPrice, setBuyUsdtPrice,
        buyUsdtTotal, setBuyUsdtTotal,
        formValidation,
        linkedClientId, setLinkedClientId,
        linkedClientDzdId, setLinkedClientDzdId,
        openClientModal,
        clientPaymentStatus, setClientPaymentStatus, setPaymentStatusChosen,
        creditDueDate, setCreditDueDate,
        pendingCreditRisk, confirmCreditRisk, cancelCreditRisk,
        notes, setNotes,
        txTags, setTxTags,
        buyEurForUsdtAmount, setBuyEurForUsdtAmount,
        eurDzdPrice, eurUsdtRate, setEurUsdtRate,
        sellAmount, setSellAmount,
        sellPrice, setSellPrice,
        sellTotal, setSellTotal,
        sellSettlementCurrency, setSellSettlementCurrency,
        sellEurToDzdRate, setSellEurToDzdRate,
        profitPercent, setProfitPercent,
        buyEurAmount, setBuyEurAmount,
        buyEurPrice, setBuyEurPrice,
        buyEurTotal, setBuyEurTotal,
        handleBuy, handleSell,
        buyRestriction, setBuyRestriction,
        realPurchaseTime, setRealPurchaseTime,
        sellDate, setSellDate, deliveryPending, setDeliveryPending, receiptPending, setReceiptPending, sellTime, setSellTime, saleDatePlan,
        smartPricingByCurrency, smartQuoteRef, showEur, showRmb, walletPortfolioStats, onSwitchToRmb: (kind: 'buy' | 'sell') => switchTradeWindow(kind, 'RMB'), onCrossTrade: (kind: 'buy' | 'sell', currency: 'USDT' | 'EUR', source: TradeCurrencyCode) => { closeForm(); setTradeWin({ kind, currency, source }); },
        isClientCrudDialogsOpen,
        txToDelete, setTxToDelete,
        handleDeleteConfirm,
        clientTxToDelete, setClientTxToDelete,
        handleDeleteClientTxConfirm,
        isClientModalOpen, setIsClientModalOpen,
        editingClient,
        clientFullName, setClientFullName,
        clientPhone, setClientPhone,
        clientRedotpayId, setClientRedotpayId,
        clientBinanceEmail, setClientBinanceEmail, clientWallets, setClientWallets,
        clientNotes, setClientNotes,
        clientCreditLimit, setClientCreditLimit,
        clientGroup, setClientGroup,
        clientUsualChannel, setClientUsualChannel,
        clientIsFournisseur, setClientIsFournisseur, clientIsP2P, setClientIsP2P, clientIsAgent, setClientIsAgent,
        initialBalance, setInitialBalance,
        handleSaveClient, clientDuplicateMatches, confirmSaveClientDespiteDuplicates, cancelClientDuplicateWarning, restoreArchivedClient, closeClientModal, isClientSaving,
        clientToDelete, clientDeleteMode,
        handleClientDeleteRequest,
        handleDeleteClient,
        isUtilityDialogsOpen,
        isSettingsModalOpen, setIsSettingsModalOpen,
        setIsResetModalOpen,
        userDocRef,
        isResetModalOpen,
        handleGlobalReset,
        handleExportBackup,
        isTreasuryCardModalOpen, setIsTreasuryCardModalOpen,
        editingTreasuryCard,
        treasuryCardName, setTreasuryCardName,
        treasuryCardValue, setTreasuryCardValue,
        treasuryCardNotes, setTreasuryCardNotes,
        handleSaveTreasuryCard,
        treasuryCardToDelete, setTreasuryCardToDelete,
        handleDeleteTreasuryCard,
        treasuryTxToDelete, setTreasuryTxToDelete,
        handleDeleteTreasuryTxConfirm,
        isClientSummaryOpen,
        summaryClient, setSummaryClient: closeClientSummary,
        clientTransactionsDzd, reportClientRows, transactions,
        isInvestorDialogsOpen,
        isInvestorModalOpen, setIsInvestorModalOpen,
        editingInvestor,
        handleSaveInvestor,
        investorName, setInvestorName,
        investorInitialCapital, setInvestorInitialCapital,
        investorInitialCapitalSource, setInvestorInitialCapitalSource,
        investorNotes, setInvestorNotes,
        isManager, setIsManager,
        derivedInvestors,
        selectedInvestorId,
        isInvestorTxModalOpen, setIsInvestorTxModalOpen,
        investorTxType,
        investorTxAmount, setInvestorTxAmount,
        investorTxPaymentSource, setInvestorTxPaymentSource,
        investorTxNotes, setInvestorTxNotes,
        handleInvestorTransaction,
        investorToDelete, setInvestorToDelete,
        handleDeleteInvestor,
        investorTxToDelete, setInvestorTxToDelete,
        handleDeleteInvestorTx,
        isReinvestModalOpen, setIsReinvestModalOpen,
        reinvestInput, setReinvestInput,
        handleReinvestProfit,
    }}/>
            </ErrorBoundary>
            </Suspense>)}

        </div></CurrencyVisibilityProvider></AccountUsageContext.Provider>);
}
