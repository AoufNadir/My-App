import { useMemo } from 'react';
import { getManagerProfitBreakdown, deriveInvestorEconomics } from './useInvestorEconomics';
import { buildServiceProfitOverview } from '../utils/serviceProfitOverview';
import { previousProfits } from '../utils/dashboardComparison';
import { ClientTransactionDzd, TreasuryTx, DigitalServiceTransaction, InvestorTransaction, Investor, ManualAssetTransaction, Tx } from '../types';
import type { ManagerProfitBreakdown } from './useInvestorEconomics';
import type { DebtWriteOff } from '../utils/debtWriteOffs';
import type { ManagerFeeHistoryEntry } from './useInvestorEconomics';
import type { PamLedgerResult } from '../utils/pamLedger';

interface DailyOverviewDeps {
    baseManagerProfitBreakdown: ManagerProfitBreakdown;
    clientTransactionsDzd: ClientTransactionDzd[];
    debtWriteOffs: DebtWriteOff[];
    deliveryExpenses: TreasuryTx[];
    digitalServiceTransactions: DigitalServiceTransaction[];
    investorTransactions: InvestorTransaction[];
    investors: Investor[];
    managerFeeHistory: ManagerFeeHistoryEntry[];
    managerFeePercentage: string;
    manualAssetTransactions: ManualAssetTransaction[];
    pamLedger: PamLedgerResult;
    transactions: Tx[];
    treasuryStats: { caisse: number; baridi: number; accounts: Record<string, number>; };
    treasuryTransactions: TreasuryTx[];
}

/** V29-4 (moved from MainApp, unchanged): the figures of Home: balances and the profit of the day, week, month, year and all time. */
export function useDailyOverview({
    baseManagerProfitBreakdown, clientTransactionsDzd, debtWriteOffs, deliveryExpenses, digitalServiceTransactions, investorTransactions,
    investors, managerFeeHistory, managerFeePercentage, manualAssetTransactions, pamLedger, transactions, treasuryStats,
    treasuryTransactions,
}: DailyOverviewDeps) {
    const dailyOverview = useMemo(() => {
        const now = new Date();
        const dayStart = new Date(now);
        dayStart.setHours(0, 0, 0, 0);
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const yearStart = new Date(now.getFullYear(), 0, 1);
        const dayStartTs = dayStart.getTime();
        const monthStartTs = monthStart.getTime();
        const yearStartTs = yearStart.getTime();
        const nowTs = now.getTime();
        const dow = now.getDay(); // 0=Sun..6=Sat
        const daysToMon = dow === 0 ? 6 : dow - 1;
        const weekStartTs = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysToMon, 0, 0, 0, 0).getTime();
        let todayProfit = 0;
        let weekToDateProfit = 0;
        let monthToDateProfit = 0;
        let yearToDateProfit = 0;
        let allTimeProfit = 0;
        let todayUsdtSold = 0;
        let todayEurSold = 0;
        let monthToDateUsdtSold = 0;
        let monthToDateEurSold = 0;
        let yearToDateUsdtSold = 0;
        let yearToDateEurSold = 0;
        let allTimeUsdtSold = 0;
        let allTimeEurSold = 0;
        let todaySellCount = 0;
        // Last 7 days (index 0 = 6 days ago, index 6 = today)
        const last7DaysProfit = new Array(7).fill(0) as number[];
        const day7StartTs = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
        const activeClientIds = new Set<string>();
        const deriveOwnerTradingProfitForPeriod = (periodStartTs: number) => getManagerProfitBreakdown(deriveInvestorEconomics({
            investors,
            investorTransactions,
            transactions,
            managerFeePercentage,
            managerFeeHistory,
            pamLedger,
            periodStartTs,
            periodEndTs: nowTs,
            deliveryExpenses,
            debtWriteOffs,
            treasuryTransactions,
        }), managerFeePercentage).ownerTotalProfit;
        // The other businesses (services, digital services) are counted apart from the USDT and EUR
        // sales: the same sums as before, returned one by one (utils/serviceProfitOverview.ts).
        const serviceProfit = buildServiceProfitOverview({ manualAssetTransactions, digitalServiceTransactions, nowTs, dayStartTs, weekStartTs, monthStartTs, yearStartTs });
        const tradingOwnerProfit = {
            today: deriveOwnerTradingProfitForPeriod(dayStartTs),
            week: deriveOwnerTradingProfitForPeriod(weekStartTs),
            month: deriveOwnerTradingProfitForPeriod(monthStartTs),
            year: deriveOwnerTradingProfitForPeriod(yearStartTs),
        };
        const ownerProfitToday = tradingOwnerProfit.today + serviceProfit.today.manual + serviceProfit.today.digital;
        const ownerProfitWeek = tradingOwnerProfit.week + serviceProfit.week.manual + serviceProfit.week.digital;
        const ownerProfitMonth = tradingOwnerProfit.month + serviceProfit.month.manual + serviceProfit.month.digital;
        const ownerProfitYear = tradingOwnerProfit.year + serviceProfit.year.manual + serviceProfit.year.digital;
        pamLedger.sellProfitRows.forEach((tx) => {
            if (tx.timestamp > nowTs)
                return;
            const derivedProfit = Number(tx.derivedProfit || 0);
            const quantity = Number(tx.quantity || 0);
            allTimeProfit += derivedProfit;
            if (tx.currency === 'EUR')
                allTimeEurSold += quantity;
            else
                allTimeUsdtSold += quantity;
            if (tx.timestamp >= weekStartTs) weekToDateProfit += derivedProfit;
            if (tx.timestamp >= dayStartTs) {
                todayProfit += derivedProfit;
                todaySellCount++;
                if (tx.currency === 'EUR')
                    todayEurSold += quantity;
                else
                    todayUsdtSold += quantity;
            }
            if (tx.timestamp >= monthStartTs) {
                monthToDateProfit += derivedProfit;
                if (tx.currency === 'EUR')
                    monthToDateEurSold += quantity;
                else
                    monthToDateUsdtSold += quantity;
            }
            if (tx.timestamp >= yearStartTs) {
                yearToDateProfit += derivedProfit;
                if (tx.currency === 'EUR')
                    yearToDateEurSold += quantity;
                else
                    yearToDateUsdtSold += quantity;
            }
            if (tx.timestamp >= day7StartTs) {
                const txDate = new Date(tx.timestamp);
                const dayDiff = Math.floor((txDate.getTime() - day7StartTs) / (1000 * 60 * 60 * 24));
                if (dayDiff >= 0 && dayDiff < 7)
                    last7DaysProfit[dayDiff] += derivedProfit;
            }
        });
        clientTransactionsDzd.forEach((tx) => {
            if (tx.timestamp >= dayStartTs && tx.timestamp <= nowTs) {
                activeClientIds.add(tx.clientId);
            }
        });
        return {
            caisse: treasuryStats.caisse,
            baridi: treasuryStats.baridi,
            activeClients: activeClientIds.size,
            todayProfit,
            todaySellCount,
            weekToDateProfit,
            monthToDateProfit,
            yearToDateProfit,
            allTimeProfit,
            todayUsdtSold,
            todayEurSold,
            monthToDateUsdtSold,
            monthToDateEurSold,
            yearToDateUsdtSold,
            yearToDateEurSold,
            allTimeUsdtSold,
            allTimeEurSold,
            ownerProfitToday,
            ownerProfitWeek,
            ownerProfitMonth,
            ownerProfitYear,
            ownerProfitAllTime: baseManagerProfitBreakdown.ownerTotalProfit + serviceProfit.allTime.manual + serviceProfit.allTime.digital,
            // Owner profit of the USDT and EUR sales alone, and the other businesses' profit, for the Home page.
            ownerProfitSplit: { trading: tradingOwnerProfit, services: serviceProfit },
            last7DaysProfit,
            // The same sums over the matching part of the previous period (V11-2): the Home page's comparison.
            previousProfit: previousProfits(pamLedger.sellProfitRows.filter((row) => row.timestamp <= nowTs), nowTs),
        };
    }, [pamLedger, clientTransactionsDzd, treasuryStats, investors, investorTransactions, transactions, managerFeePercentage, managerFeeHistory, deliveryExpenses, debtWriteOffs, treasuryTransactions, manualAssetTransactions, digitalServiceTransactions, baseManagerProfitBreakdown]);
    return {
        dailyOverview,
    };
}
