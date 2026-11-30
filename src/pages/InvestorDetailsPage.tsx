import React, { useMemo, useState } from 'react';
import { ChevronLeftIcon } from '../components/icons/ChevronLeftIcon';
import { InvestorTransaction, TreasuryTx } from '../types';
import { InvestorDetailsContent } from '../components/investor-details/InvestorDetailsContent';
import { useInvestorReportDialog } from '../components/investor-details/useInvestorReportDialog';
import { useLanguage } from '../contexts/LanguageContext';
import type { CapitalSnapshot } from '../utils/capitalSnapshot';
import type { DerivedInvestor, ManagerProfitBreakdown } from '../hooks/useInvestorEconomics';
import type { InvestorTerm } from '../utils/investorTerms';
import type { InvestorReportDateRange, PreparedInvestorReport } from '../utils/investorReport';
import { InvestorTermAlert } from '../components/investors/InvestorTermAlert';
import { exitStatus, type ExitPlan } from '../utils/investorExit';
interface InvestorDetailsPageProps {
    investor: DerivedInvestor;
    transactions: InvestorTransaction[];
    onBack: () => void;
    onAddCapital: () => void;
    onWithdrawCapital: () => void;
    onWithdrawProfit: () => void;
    onReinvestProfit: () => void;
    onDeleteTransaction: (tx: InvestorTransaction) => void;
    /** The investor report's numbers for a period, shown and sent by the report window */
    prepareReport?: (investorId: string, range: InvestorReportDateRange) => PreparedInvestorReport;
    globalNetProfit: number;
    managerFeePercentage: number;
    totalCapital: number;
    capitalSnapshot?: CapitalSnapshot;
    managerProfitBreakdown?: ManagerProfitBreakdown;
    personalExpenses?: TreasuryTx[];
    /** The investor's open quarterly term, if any: shown at the top with the same two windows. */
    term?: InvestorTerm | null;
    /** V28-1 */
    onStop?: (plan: ExitPlan | null) => Promise<boolean> | boolean;
    onCloseExit?: () => void;
}
export const InvestorDetailsPage: React.FC<InvestorDetailsPageProps> = ({ investor, transactions, onBack, onAddCapital, onWithdrawCapital, onWithdrawProfit, onReinvestProfit, onDeleteTransaction, prepareReport, capitalSnapshot, managerProfitBreakdown, personalExpenses, term, onStop, onCloseExit }) => {
    const { t } = useLanguage();
    const [activeTab, setActiveTab] = useState<'overview' | 'history'>('overview');
    const orderedTransactions = useMemo(() => [...transactions].sort((a, b) => b.timestamp - a.timestamp), [transactions]);
    const exit = useMemo(() => exitStatus(investor, transactions, Date.now()), [investor, transactions]);
    const report = useInvestorReportDialog({ investorId: investor.id, investorName: investor.name, prepareReport });
    return (<div className="anim-page-in flex flex-col gap-3">
      <div className="flex items-center gap-1">
        <button type="button" onClick={onBack} aria-label={t('common.back')} className="-ms-2 flex h-touch w-touch shrink-0 items-center justify-center rounded-full text-neutral-600 transition-colors hover:bg-surface-muted hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <ChevronLeftIcon aria-hidden="true" className="h-6 w-6 rtl:-scale-x-100"/>
        </button>
        <h2 className="min-w-0 flex-1 truncate text-lg font-bold text-neutral-900">{investor.name}</h2>
      </div>

      {!exit && term && term.investorId === investor.id && (<InvestorTermAlert term={term} showName={false} onReinvest={onReinvestProfit} onWithdraw={onWithdrawProfit}/>)}

      <InvestorDetailsContent investor={investor} capitalSnapshot={capitalSnapshot} managerProfitBreakdown={managerProfitBreakdown} orderedTransactions={orderedTransactions} activeTab={activeTab} setActiveTab={setActiveTab} onAddCapital={onAddCapital} onWithdrawCapital={onWithdrawCapital} onWithdrawProfit={onWithdrawProfit} onReinvestProfit={onReinvestProfit} onOpenReport={report.open} onDeleteTransaction={onDeleteTransaction} personalExpenses={personalExpenses} onStop={onStop} onCloseExit={onCloseExit} exit={exit}/>

      {report.dialog}
    </div>);
};
