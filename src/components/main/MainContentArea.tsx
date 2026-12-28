import React, { Suspense, memo } from 'react';
import { PageSkeleton, getPageSkeletonKind } from '../ui/PageSkeleton';
import { ErrorBoundary } from '../ErrorBoundary';
import type { ClientsPageProps } from '../../pages/ClientsPage';
import { areOwnerProfitSplitsEqual } from '../../utils/serviceProfitOverview';
type ClientsPageComponent = React.ComponentType<ClientsPageProps> | React.LazyExoticComponent<React.ComponentType<ClientsPageProps>>;
type ClientsPageDataProps = Omit<ClientsPageProps, 'openClientToClientTransferModal'>;
type MainContentAreaProps = Record<string, any> & {
    ClientsPage: ClientsPageComponent;
    clientsPageProps: ClientsPageDataProps;
    openClientToClientTransferModal: ClientsPageProps['openClientToClientTransferModal'];
};
const getDateTimestamp = (value: Date | null | undefined) => value?.getTime?.() ?? null;
/** Small values that are rebuilt on every render (a few numbers): equal when they hold the same numbers. */
const sameJson = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const areDailyOverviewsEqual = (prev: any, next: any) => (prev?.caisse === next?.caisse
    && prev?.baridi === next?.baridi
    && prev?.activeClients === next?.activeClients
    && prev?.todayProfit === next?.todayProfit
    && prev?.weekToDateProfit === next?.weekToDateProfit
    && prev?.monthToDateProfit === next?.monthToDateProfit
    && prev?.yearToDateProfit === next?.yearToDateProfit
    && prev?.allTimeProfit === next?.allTimeProfit
    && prev?.ownerProfitToday === next?.ownerProfitToday
    && prev?.ownerProfitWeek === next?.ownerProfitWeek
    && prev?.ownerProfitMonth === next?.ownerProfitMonth
    && prev?.ownerProfitYear === next?.ownerProfitYear
    && prev?.ownerProfitAllTime === next?.ownerProfitAllTime
    && areOwnerProfitSplitsEqual(prev?.ownerProfitSplit, next?.ownerProfitSplit)
    && sameJson(prev?.previousProfit, next?.previousProfit)
    && prev?.todayUsdtSold === next?.todayUsdtSold
    && prev?.todayEurSold === next?.todayEurSold
    && prev?.monthToDateUsdtSold === next?.monthToDateUsdtSold
    && prev?.monthToDateEurSold === next?.monthToDateEurSold
    && prev?.yearToDateUsdtSold === next?.yearToDateUsdtSold
    && prev?.yearToDateEurSold === next?.yearToDateEurSold
    && prev?.allTimeUsdtSold === next?.allTimeUsdtSold
    && prev?.allTimeEurSold === next?.allTimeEurSold);
const arePortfolioPagePropsEqual = (prev: any, next: any) => (prev?.statsView === next?.statsView
    && prev?.goalHistory === next?.goalHistory
    && prev?.showEur === next?.showEur
    && prev?.showRmb === next?.showRmb
    && sameJson(prev?.rmbStock, next?.rmbStock)
    && sameJson(prev?.pendingDeliveries, next?.pendingDeliveries)
    && true
    && prev?.portfolioStats === next?.portfolioStats
    && prev?.totalPortfolioValue === next?.totalPortfolioValue
    && prev?.smartTargetUsdt === next?.smartTargetUsdt
    && prev?.smartTargetEur === next?.smartTargetEur
    && prev?.usdtReportMonth === next?.usdtReportMonth
    && prev?.usdtReportYear === next?.usdtReportYear
    && prev?.transactions === next?.transactions
    && prev?.selectedHeatmapDay === next?.selectedHeatmapDay
    && prev?.fieldBase === next?.fieldBase
    && prev?.reportClient === next?.reportClient
    && prev?.clientsDzd === next?.clientsDzd
    && prev?.clientTransactionsDzd === next?.clientTransactionsDzd
    && prev?.reportMonth === next?.reportMonth
    && prev?.reportYear === next?.reportYear);
const areClientsPagePropsEqual = (prev: any, next: any) => (prev?.selectedClientId === next?.selectedClientId
    && sameJson(prev?.pendingDeliveryList, next?.pendingDeliveryList)
    && prev?.clientSearchQuery === next?.clientSearchQuery
    && prev?.clientSortMode === next?.clientSortMode
    && prev?.clientsDzd === next?.clientsDzd
    && prev?.filteredClientsDzd === next?.filteredClientsDzd
    && prev?.searchedClientsDzd === next?.searchedClientsDzd
    && prev?.clientBalances === next?.clientBalances
    && prev?.selectedClient === next?.selectedClient
    && prev?.selectedClientTransactions === next?.selectedClientTransactions
    && prev?.clientTransactionsDzd === next?.clientTransactionsDzd
    && prev?.transactions === next?.transactions
    && prev?.copiedValue === next?.copiedValue
    && prev?.overdueDebtClients === next?.overdueDebtClients);
const areDashboardPagePropsEqual = (prev: any, next: any) => (prev?.portfolioStats === next?.portfolioStats
    && prev?.treasuryStats === next?.treasuryStats
    && prev?.totals === next?.totals
    && prev?.treasuryCards === next?.treasuryCards
    && prev?.investorLiability === next?.investorLiability
    && prev?.capitalSnapshot === next?.capitalSnapshot
    && prev?.servicesSummary === next?.servicesSummary
    && prev?.globalNetProfit === next?.globalNetProfit
    && prev?.financialAudit === next?.financialAudit
    && prev?.transactions === next?.transactions
    && prev?.clientTransactionsDzd === next?.clientTransactionsDzd
    && prev?.clientsDzd === next?.clientsDzd
    && prev?.overdueDebtClients === next?.overdueDebtClients
    && prev?.overdueDebtClientCount === next?.overdueDebtClientCount
    && prev?.investorBreakdown === next?.investorBreakdown
    && prev?.monthlyGoal === next?.monthlyGoal
    && prev?.weeklyRecap === next?.weeklyRecap
    && prev?.monthlyRecap === next?.monthlyRecap
    && prev?.showNotificationPrompt === next?.showNotificationPrompt
    && prev?.investorTerms === next?.investorTerms
    && prev?.investorExits === next?.investorExits
    && prev?.inventoryReminder === next?.inventoryReminder
    && prev?.investors === next?.investors
    && prev?.managerProfitBreakdown === next?.managerProfitBreakdown
    && prev?.treasuryTransactions === next?.treasuryTransactions
    && prev?.isDataReady === next?.isDataReady
    && prev?.profitByTxId === next?.profitByTxId
    && prev?.suggestedGoal === next?.suggestedGoal
    && prev?.goalCoach === next?.goalCoach
    && prev?.goalAlerts === next?.goalAlerts
    && prev?.guardAlerts === next?.guardAlerts
    && prev?.backupDueDays === next?.backupDueDays
    && prev?.onOpenBackup === next?.onOpenBackup
    && prev?.accessRequestCount === next?.accessRequestCount
    && prev?.onOpenDayClose === next?.onOpenDayClose
    && prev?.minimumGoal === next?.minimumGoal
    && prev?.onKeepGoal === next?.onKeepGoal
    // V12-1 and V12-2: the movements without a reason and the USDT/EUR owed to clients arrive after the page.
    && prev?.unexplainedMovementCount === next?.unexplainedMovementCount
    && sameJson(prev?.pendingDeliveries, next?.pendingDeliveries)
    && sameJson(prev?.habits, next?.habits)
    && areDailyOverviewsEqual(prev?.dailyOverview, next?.dailyOverview));
const areMainContentAreaPropsEqual = (prev: MainContentAreaProps, next: MainContentAreaProps) => {
    if (prev.t !== next.t
        || prev.isFinancialDataReady !== next.isFinancialDataReady
        || false
        || prev.view !== next.view
        || !areDailyOverviewsEqual(prev.dailyOverview, next.dailyOverview)) {
        return false;
    }
    switch (next.view) {
        case 'dashboard':
            return areDashboardPagePropsEqual(prev.dashboardPageProps, next.dashboardPageProps);
        case 'transactions':
            return (prev.filterMode === next.filterMode
                && getDateTimestamp(prev.dateRange?.start) === getDateTimestamp(next.dateRange?.start)
                && getDateTimestamp(prev.dateRange?.end) === getDateTimestamp(next.dateRange?.end)
                && prev.transactions === next.transactions
                && prev.digitalServiceTransactions === next.digitalServiceTransactions
                && prev.profitByTxId === next.profitByTxId
                && prev.clientTransactionsDzd === next.clientTransactionsDzd
                && prev.clientsDzd === next.clientsDzd
                && prev.treasuryTransactions === next.treasuryTransactions);
        case 'statistiques':
        case 'analytics':
            return arePortfolioPagePropsEqual(prev.portfolioPageProps, next.portfolioPageProps);
        case 'expenses':
            return (prev.personalExpenses === next.personalExpenses
                && prev.managerAvailableProfit === next.managerAvailableProfit
                && prev.managerExists === next.managerExists);
        case 'dzd':
            return areClientsPagePropsEqual(prev.clientsPageProps, next.clientsPageProps)
                && prev.openClientToClientTransferModal === next.openClientToClientTransferModal;
        case 'tresorerie':
            return (prev.transactions === next.transactions
                && prev.treasuryStats === next.treasuryStats
                && prev.totals === next.totals
                && prev.portfolioStats === next.portfolioStats
                && prev.investorLiability === next.investorLiability
                && prev.capitalSnapshot === next.capitalSnapshot
                && prev.treasuryCards === next.treasuryCards
                && prev.treasuryTransactions === next.treasuryTransactions
                && prev.clientTransactionsDzd === next.clientTransactionsDzd
                && prev.inventoryReady === next.inventoryReady);
        case 'investors':
            return (prev.selectedInvestorId === next.selectedInvestorId
                && prev.derivedInvestors === next.derivedInvestors
                && prev.clientsDzd === next.clientsDzd
                && prev.investorTransactions === next.investorTransactions
                && prev.clientTransactionsDzd === next.clientTransactionsDzd
                && prev.personalExpenses === next.personalExpenses
                && prev.investorEconomicsTotals === next.investorEconomicsTotals
                && prev.managerFeePercentage === next.managerFeePercentage
                && prev.managerFeeHistory === next.managerFeeHistory
                && prev.managerProfitBreakdown === next.managerProfitBreakdown
                && prev.saveManagerFeePercentage === next.saveManagerFeePercentage
                && prev.periodLock === next.periodLock
                && prev.treasuryStats === next.treasuryStats
                && prev.portfolioStats === next.portfolioStats
                && prev.capitalSnapshot === next.capitalSnapshot
                && prev.globalNetProfit === next.globalNetProfit
                && prev.investorTermsByInvestorId === next.investorTermsByInvestorId
                && prev.prepareInvestorReport === next.prepareInvestorReport);
        default:
            return true;
    }
};
function MainContentAreaComponent({ t, onOpenInvestors, dailyOverview, userDocRef, setAlert, isFinancialDataReady, view, DashboardPage, dashboardPageProps, TransactionsPage, openAdjustmentModal, openForm, filterMode, setFilterMode, transactions, digitalServiceTransactions, profitByTxId, getRelativeDateLabel, clientTransactionsDzd, clientsDzd, getClientFullName, setTxToDelete, openDateFilterModal, dateRange, setDateRange, openNewOperationMenu, openDeliveryExpenseModal, openDigitalServiceModal, handleDeleteDigitalService, treasuryTransactions, handleEditPortfolioTx, handleEditClientTx, handleEditTreasuryTx, handleDeleteClientTxClick, setTreasuryTxToDelete, PortfolioPage, portfolioPageProps, AnalyticsPage, PersonalExpensesPage, personalExpenses, managerAvailableProfit, managerExists, openReconcileAdvanceModal, openEditPersonalExpense, setPersonalExpenseToDelete, handleExportPersonalExpensesReport, ClientsPage, clientsPageProps, openClientToClientTransferModal, fieldBase, TresoreriePage, treasuryStats, totals, portfolioStats, investorLiability, investorBreakdown, capitalSnapshot, globalNetProfit, openTreasuryCardModal, treasuryCards, setTreasuryCardToDelete, openTreasuryBalanceEditModal, openPortfolioBalanceEditModal, selectedInvestorId, setSelectedInvestorId, InvestorDetailsPage, derivedInvestors, investorTransactions, investorEconomicsTotals, setInvestorTxType, setIsInvestorTxModalOpen, setReinvestInput, setIsReinvestModalOpen, setInvestorTxToDelete, managerFeePercentage, managerFeeHistory, managerProfitBreakdown, InvestorsPage, openInvestorModal, setInvestorToDelete, saveManagerFeePercentage, prepareInvestorReport, handleApplyLock24hToRecentBuys, periodLock, investorTermsByInvestorId, inventoryReady, openInventoryCorrection, openInventoryAction, openMovementForClient, handleStopInvestor, handleCloseStoppedInvestor, handleLinkInvestorClient, handleTransferInvestorToClient }: MainContentAreaProps) {
    const selectedInvestor = selectedInvestorId
        ? derivedInvestors.find((investor: any) => investor.id === selectedInvestorId) || null
        : null;
    const hasSelection = (view === 'investors' && Boolean(selectedInvestorId))
        || (view === 'dzd' && Boolean(clientsPageProps?.selectedClientId));
    const pageSkeleton = <PageSkeleton kind={getPageSkeletonKind(view, hasSelection)}/>;
    if (!isFinancialDataReady) {
        return (<main className="py-4 sm:py-6">
            {pageSkeleton}
        </main>);
    }
    return (<main className="py-4 sm:py-6">
                    <Suspense fallback={pageSkeleton}>
                    <ErrorBoundary key={`${view}-${selectedInvestorId || ''}`}>
                    {view === 'dashboard' && <DashboardPage {...dashboardPageProps}/>}

                    {view === 'transactions' && <TransactionsPage openAdjustmentModal={openAdjustmentModal} openForm={openForm} filterMode={filterMode} setFilterMode={setFilterMode} transactions={transactions} digitalServiceTransactions={digitalServiceTransactions} profitByTxId={profitByTxId} getRelativeDateLabel={getRelativeDateLabel} clientTransactionsDzd={clientTransactionsDzd} clientsDzd={clientsDzd} getClientFullName={getClientFullName} setTxToDelete={setTxToDelete} openDateFilterModal={openDateFilterModal} dateRange={dateRange} setDateRange={setDateRange} onOpenNewOperation={openNewOperationMenu} treasuryTransactions={treasuryTransactions} handleEditPortfolioTx={handleEditPortfolioTx} handleEditClientTx={handleEditClientTx} handleEditTreasuryTx={handleEditTreasuryTx} handleEditDigitalServiceTx={openDigitalServiceModal} handleDeleteDigitalServiceTx={handleDeleteDigitalService} handleDeleteClientTxClick={handleDeleteClientTxClick} setTreasuryTxToDelete={setTreasuryTxToDelete}/>}

                    {view === 'statistiques' && <PortfolioPage {...portfolioPageProps}/>}

                    {view === 'analytics' && <AnalyticsPage {...portfolioPageProps}/>}

                    {view === 'expenses' && PersonalExpensesPage && (<PersonalExpensesPage personalExpenses={personalExpenses} managerAvailableProfit={managerAvailableProfit} managerExists={managerExists} onOpenReconcile={openReconcileAdvanceModal} onEditExpense={openEditPersonalExpense} onDeleteExpense={setPersonalExpenseToDelete} onExportReport={handleExportPersonalExpensesReport}/>)}

                    {view === 'dzd' && <ClientsPage {...clientsPageProps} openClientToClientTransferModal={openClientToClientTransferModal}/>}

                    {view === 'tresorerie' && (<TresoreriePage {...{
            caisseBalance: treasuryStats.caisse,
            baridiBalance: treasuryStats.baridi,
            otherCashBalances: (treasuryStats as { accounts?: Record<string, number> }).accounts,
            investorLiability,
            investorBreakdown,
            capitalSnapshot,
            portfolioStats,
            transactions,
            openTreasuryModal: () => openTreasuryCardModal(),
            treasuryCards,
            openTreasuryCardModal,
            setTreasuryCardToDelete,
            openTreasuryBalanceEditModal,
            openDeliveryExpenseModal,
            treasuryTransactions,
            userDocRef,
            setAlert,
            inventoryReady,
            onCorrectInventory: openInventoryCorrection,
            onInvestigate: openInventoryAction,
            clientTransactionsDzd,
            onLinkMovementToClient: openMovementForClient,
            onOpenInvestors,
            onApplyLock24hToRecentBuys: handleApplyLock24hToRecentBuys,
            hasUnmigratedRecentBuys: (() => {
                const nowMs = Date.now();
                const twoDaysMs = 48 * 60 * 60 * 1000;
                return (transactions || []).some((tx: any) =>
                    tx.type === 'buy' && tx.currency === 'USDT' && !tx.lockedUntil && (nowMs - tx.timestamp) <= twoDaysMs
                );
            })()
        }}/>)}

                    {view === 'investors' && (selectedInvestorId && selectedInvestor ? (<InvestorDetailsPage investor={selectedInvestor} transactions={investorTransactions.filter(tx => tx.investorId === selectedInvestorId)} personalExpenses={personalExpenses} onBack={() => setSelectedInvestorId(null)} onAddCapital={() => { setInvestorTxType('deposit_capital'); setIsInvestorTxModalOpen(true); }} onWithdrawCapital={() => { setInvestorTxType('withdraw_capital'); setIsInvestorTxModalOpen(true); }} onWithdrawProfit={() => { setInvestorTxType('withdraw_profit'); setIsInvestorTxModalOpen(true); }} onReinvestProfit={() => {
                const inv = derivedInvestors.find(i => i.id === selectedInvestorId);
                if (inv) {
                    setReinvestInput((inv.availableProfit || 0).toFixed(2));
                    setIsReinvestModalOpen(true);
                }
                }} onDeleteTransaction={(tx) => { setInvestorTxToDelete(tx); }} prepareReport={prepareInvestorReport} onStop={(plan) => handleStopInvestor(selectedInvestorId, plan)} onCloseExit={() => { void handleCloseStoppedInvestor(selectedInvestorId); }} clients={clientsDzd} clientRows={clientTransactionsDzd} onLinkClient={(clientId) => handleLinkInvestorClient(selectedInvestorId, clientId)} onTransfer={(clientId) => handleTransferInvestorToClient(selectedInvestorId, clientId)} term={investorTermsByInvestorId?.get(selectedInvestorId) ?? null} globalNetProfit={globalNetProfit} managerFeePercentage={Number(managerFeePercentage)} totalCapital={derivedInvestors.reduce((sum, inv) => sum + (inv.isActive ? inv.capitalInvested : 0), 0)} capitalSnapshot={capitalSnapshot} managerProfitBreakdown={managerProfitBreakdown}/>) : (<InvestorsPage investors={derivedInvestors} capitalSnapshot={capitalSnapshot} investorBreakdown={investorBreakdown} onOpenInvestor={(inv) => setSelectedInvestorId(inv.id)} onAddInvestor={() => openInvestorModal(null)} onEditInvestor={(inv) => openInvestorModal(inv)} onDeleteInvestor={(inv) => { setInvestorToDelete(inv); }} investorEconomicsTotals={investorEconomicsTotals} managerFeePercentage={managerFeePercentage} managerFeeHistory={managerFeeHistory} saveManagerFeePercentage={saveManagerFeePercentage} userDocRef={userDocRef} setAlert={setAlert} treasuryStats={treasuryStats} managerProfitBreakdown={managerProfitBreakdown} periodLock={periodLock} investorTermsByInvestorId={investorTermsByInvestorId}/>))}
                    </ErrorBoundary>
                    </Suspense>
                </main>);
}
export const MainContentArea = memo(MainContentAreaComponent, areMainContentAreaPropsEqual);
