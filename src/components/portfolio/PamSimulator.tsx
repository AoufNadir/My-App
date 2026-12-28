import { useCurrencyShown } from '../../contexts/CurrencyVisibilityContext';
import { TRADE_CURRENCIES, type TradeCurrencyCode } from '../../currency/tradeCurrencies';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../ui/Button';
import { MoneyField } from '../ui/MoneyField';
import { CurrencyAmount } from '../financial/CurrencyAmount';
import { Tabs, type Tab } from '../ui/Tabs';
import { useLanguage } from '../../contexts/LanguageContext';
import { formatNumber } from '../../pages/shared/pageFormat';

type PamSimulatorMode = 'dzd' | 'eur' | 'sell_dzd' | 'sell_eur';

type SimSellResult = {
    profit: number;
    isProfitable: boolean;
    saleValueDzd: number;
    saleValueEur?: number;
    soldCostDzd: number;
    effectiveSellPriceDzd: number;
    profitMarginPercent: number;
} | null;

type PamSimulatorProps = {
    portfolioStats: any;
    smartTargetUsdt?: number;
    parseAndEvaluate: (expr: string) => number;
    /** V13-2: EUR hidden in the settings: no « with EUR » tabs */
    showEur?: boolean;
};

const parsePositive = (parseAndEvaluate: (expr: string) => number, value: string) => {
    const parsed = parseAndEvaluate(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

/**
 * What a purchase or a sale would do to the USDT PAM, before doing it. Nothing is saved:
 * the figures come from the current PAM ledger and the values typed here.
 */
export function PamSimulator({ portfolioStats, smartTargetUsdt = 0, parseAndEvaluate, showEur = true }: PamSimulatorProps) {
    const { t } = useLanguage();
    const [simMode, setSimMode] = useState<PamSimulatorMode>('dzd');
    const [simBuyQty, setSimBuyQty] = useState('');
    const [simBuyPrice, setSimBuyPrice] = useState('');
    const [simEurQty, setSimEurQty] = useState('');
    const [simEurDzdPrice, setSimEurDzdPrice] = useState('');
    const [simEurUsdtRate, setSimEurUsdtRate] = useState('');
    const [simSellUsdtQty, setSimSellUsdtQty] = useState('');
    const [simSellDzdPrice, setSimSellDzdPrice] = useState('');
    const [simSellEurPrice, setSimSellEurPrice] = useState('');
    const [simSellEurToDzdRate, setSimSellEurToDzdRate] = useState('');

    // V14-3: any currency of the list that is shown (USDT, EUR, RMB…); the « with EUR » tabs are for USDT only.
    const isShown = useCurrencyShown();
    const choices = TRADE_CURRENCIES.filter((c) => isShown(c.code) && portfolioStats?.[c.code.toLowerCase()]);
    const [chosen, setChosen] = useState<TradeCurrencyCode | null>(null);
    const simCurrency: TradeCurrencyCode = chosen && choices.some((c) => c.code === chosen) ? chosen : (choices[0]?.code ?? 'USDT');
    const sim = portfolioStats?.[simCurrency.toLowerCase()] ?? {};
    const currentPam = Number(sim.avgBuy || 0);
    const availableUsdt = Math.max(0, Number(sim.available || 0));
    const purchasedQty = Math.max(0, Number(sim.purchasedQty || sim.available || 0));
    const costBasis = Math.max(0, Number(sim.costBasis || (purchasedQty * currentPam) || 0));
    const suggestedDzdSellPrice = simCurrency === 'USDT' && smartTargetUsdt > 0 ? smartTargetUsdt : currentPam;

    const newPamFromDzdSimulator = useMemo(() => {
        const qty = parsePositive(parseAndEvaluate, simBuyQty);
        const price = parsePositive(parseAndEvaluate, simBuyPrice);
        if (qty <= 0 || price <= 0)
            return null;
        const totalCost = costBasis + (qty * price);
        const totalQty = purchasedQty + qty;
        return totalQty <= 0 ? 0 : totalCost / totalQty;
    }, [costBasis, parseAndEvaluate, purchasedQty, simBuyPrice, simBuyQty]);

    const newPamFromEurSimulator = useMemo(() => {
        const eurQty = parsePositive(parseAndEvaluate, simEurQty);
        const eurPriceDzd = parsePositive(parseAndEvaluate, simEurDzdPrice);
        const rate = parsePositive(parseAndEvaluate, simEurUsdtRate);
        if (eurQty <= 0 || eurPriceDzd <= 0 || rate <= 0)
            return null;
        const newUsdtQty = eurQty / rate;
        const totalCost = costBasis + (newUsdtQty * eurPriceDzd * rate);
        const totalQty = purchasedQty + newUsdtQty;
        return totalQty <= 0 ? 0 : totalCost / totalQty;
    }, [costBasis, parseAndEvaluate, purchasedQty, simEurDzdPrice, simEurQty, simEurUsdtRate]);

    const defaultEurToDzdRate = () => {
        const enteredRate = parsePositive(parseAndEvaluate, simSellEurToDzdRate);
        const pamEur = Number(portfolioStats.eur?.avgBuy || 0);
        return pamEur > 0 ? pamEur : enteredRate;
    };

    const presetSellQuantity = () => {
        if (availableUsdt > 0) {
            setSimSellUsdtQty(availableUsdt.toString());
        }
    };

    const handleModeChange = (next: string) => {
        const mode = next as PamSimulatorMode;
        setSimMode(mode);

        if (mode === 'eur') {
            const eurAvailable = Number(portfolioStats.eur?.available || 0);
            if (eurAvailable > 0)
                setSimEurQty(Math.round(eurAvailable).toString());
            if (Number(portfolioStats.eur?.avgBuy || 0) > 0)
                setSimEurDzdPrice(Math.round(Number(portfolioStats.eur.avgBuy)).toString());
        }

        if (mode === 'sell_dzd') {
            presetSellQuantity();
            if (suggestedDzdSellPrice > 0)
                setSimSellDzdPrice(suggestedDzdSellPrice.toFixed(2));
        }

        if (mode === 'sell_eur') {
            presetSellQuantity();
            const eurToDzdRate = defaultEurToDzdRate();
            if (eurToDzdRate > 0)
                setSimSellEurToDzdRate(eurToDzdRate.toFixed(2));
            if (suggestedDzdSellPrice > 0 && eurToDzdRate > 0)
                setSimSellEurPrice((suggestedDzdSellPrice / eurToDzdRate).toFixed(4));
        }
    };

    const breakEvenDzdPrice = currentPam;
    const quickQty = parsePositive(parseAndEvaluate, simSellUsdtQty) || availableUsdt;
    const quickProfit = quickQty * (suggestedDzdSellPrice - breakEvenDzdPrice);
    const quickMarginPercent = breakEvenDzdPrice > 0
        ? ((suggestedDzdSellPrice - breakEvenDzdPrice) / breakEvenDzdPrice) * 100
        : 0;

    const useAllStock = () => {
        handleModeChange('sell_dzd');
        setSimSellUsdtQty(availableUsdt > 0 ? availableUsdt.toFixed(2) : '');
    };

    const useSuggestedPrice = () => {
        handleModeChange('sell_dzd');
        if (suggestedDzdSellPrice > 0)
            setSimSellDzdPrice(suggestedDzdSellPrice.toFixed(2));
    };

    const resetSimulator = () => {
        setSimMode('dzd');
        setSimBuyQty('');
        setSimBuyPrice('');
        setSimEurQty('');
        setSimEurDzdPrice('');
        setSimEurUsdtRate('');
        setSimSellUsdtQty('');
        setSimSellDzdPrice('');
        setSimSellEurPrice('');
        setSimSellEurToDzdRate('');
    };

    const simSellResult = useMemo<SimSellResult>(() => {
        if (simMode !== 'sell_dzd' && simMode !== 'sell_eur')
            return null;

        const qty = parsePositive(parseAndEvaluate, simSellUsdtQty);
        if (qty <= 0)
            return null;

        let saleValueDzd = 0;
        let saleValueEur: number | undefined;
        let effectiveSellPriceDzd = 0;

        if (simMode === 'sell_dzd') {
            const price = parsePositive(parseAndEvaluate, simSellDzdPrice);
            if (price <= 0)
                return null;
            effectiveSellPriceDzd = price;
            saleValueDzd = qty * price;
        }
        else {
            const priceEur = parsePositive(parseAndEvaluate, simSellEurPrice);
            const eurToDzdRate = parsePositive(parseAndEvaluate, simSellEurToDzdRate);
            if (priceEur <= 0 || eurToDzdRate <= 0)
                return null;
            saleValueEur = qty * priceEur;
            saleValueDzd = saleValueEur * eurToDzdRate;
            effectiveSellPriceDzd = priceEur * eurToDzdRate;
        }

        const soldCostDzd = qty * currentPam;
        const profit = saleValueDzd - soldCostDzd;
        const profitMarginPercent = soldCostDzd > 0 ? (profit / soldCostDzd) * 100 : 0;

        return {
            profit,
            isProfitable: profit >= 0,
            saleValueDzd,
            saleValueEur,
            soldCostDzd,
            effectiveSellPriceDzd,
            profitMarginPercent,
        };
    }, [currentPam, parseAndEvaluate, simMode, simSellDzdPrice, simSellEurPrice, simSellEurToDzdRate, simSellUsdtQty]);

    const tabs: Tab[] = [
        { id: 'dzd', label: t('portfolio.buyWithDzd') as string },
        { id: 'eur', label: t('portfolio.buyWithEur') as string },
        { id: 'sell_dzd', label: t('portfolio.sellUsdtVsDzd') as string },
        { id: 'sell_eur', label: t('portfolio.sellUsdtVsEur') as string },
    ].filter((tab) => (showEur && simCurrency === 'USDT') || (tab.id !== 'eur' && tab.id !== 'sell_eur')) as Tab[];

    return (
            <div className="space-y-4">
                {choices.length > 1 && (<div role="radiogroup" aria-label={t('transactions.currencyLabel') as string} className="flex gap-2">
                    {choices.map((c) => (<button key={c.code} type="button" role="radio" aria-checked={c.code === simCurrency} onClick={() => { setChosen(c.code); setSimMode('dzd'); }} className={`min-h-9 flex-1 rounded-button border px-3 text-sm font-bold ${c.code === simCurrency ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-neutral-700'}`}>{c.code}</button>))}
                </div>)}
                <div className="space-y-3 rounded-card bg-surface-muted p-3">
                    <div className="grid grid-cols-2 gap-2">
                        <QuickMetric
                            label={t('portfolio.currentPam')}
                            value={<CurrencyAmount value={breakEvenDzdPrice} currency="DZD" semantic="plain" size="sm" decimals={2} />}
                        />
                        {currentPam > 0 && (<QuickMetric
                            label={t('portfolio.suggestedSellPrice')}
                            value={<CurrencyAmount value={suggestedDzdSellPrice} currency="DZD" semantic="plain" size="sm" decimals={2} />}
                        />)}
                        <QuickMetric
                            label={t('portfolio.breakEvenPrice')}
                            value={<CurrencyAmount value={breakEvenDzdPrice} currency="DZD" semantic="plain" size="sm" decimals={2} />}
                        />
                        <QuickMetric
                            label={t('portfolio.estimatedProfit')}
                            value={<CurrencyAmount value={quickProfit} currency="DZD" semantic="auto" showSign size="sm" decimals={0} />}
                        />
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <span className={`text-xs font-bold ${quickProfit >= 0 ? 'text-financial-profit' : 'text-financial-loss'}`} dir="ltr">
                            {quickMarginPercent >= 0 ? '+' : ''}{formatNumber(quickMarginPercent, { min: 2, max: 2 })}%
                        </span>
                        <div className="grid grid-cols-3 gap-2 sm:w-auto">
                            <Button type="button" variant="outline" size="sm" onClick={useAllStock} className="min-w-0 rounded-button px-1.5 text-xs leading-tight">
                                {t('portfolio.useAllStock')}
                            </Button>
                            <Button type="button" variant="outline" size="sm" onClick={useSuggestedPrice} className="min-w-0 rounded-button px-1.5 text-xs leading-tight">
                                {t('portfolio.useSuggestedPrice')}
                            </Button>
                            <Button type="button" variant="ghost" size="sm" onClick={resetSimulator} className="min-w-0 rounded-button px-1.5 text-xs leading-tight">
                                {t('portfolio.resetSimulator')}
                            </Button>
                        </div>
                    </div>
                </div>

                <Tabs tabs={tabs} activeTab={simMode} onChange={handleModeChange} variant="pills" />

                {simMode === 'dzd' && (
                    <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
                            <MoneyField label={`${t('transactions.quantity')} (${simCurrency})`} value={simBuyQty} onChange={setSimBuyQty} currency={simCurrency as 'USDT'} placeholder="1000" />
                            <MoneyField label={t('portfolio.buyPrice') as string} value={simBuyPrice} onChange={setSimBuyPrice} currency="DZD" placeholder="240.50" />
                        </div>
                        {newPamFromDzdSimulator !== null && (
                            <ResultBox>
                                <ResultLine label={t('portfolio.newPam')} value={<CurrencyAmount value={newPamFromDzdSimulator} currency="DZD" semantic="neutral" size="lg" decimals={2}/>} />
                                <ResultLine label={t('portfolio.suggestedSellPrice')} value={<CurrencyAmount value={newPamFromDzdSimulator + Math.max(0, suggestedDzdSellPrice - currentPam)} currency="DZD" semantic="plain" size="sm" decimals={2}/>} />
                            </ResultBox>
                        )}
                    </div>
                )}

                {simMode === 'eur' && (
                    <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
                            <MoneyField label={t('portfolio.qtyEurToSpend') as string} value={simEurQty} onChange={setSimEurQty} currency="EUR" placeholder="1000" />
                            <MoneyField label={t('portfolio.buyPriceEur') as string} value={simEurDzdPrice} onChange={setSimEurDzdPrice} currency="DZD" placeholder="242.00" />
                            <MoneyField label={t('portfolio.rateEurUsdt') as string} value={simEurUsdtRate} onChange={setSimEurUsdtRate} placeholder="1.08" />
                        </div>
                        {newPamFromEurSimulator !== null && (
                            <ResultBox>
                                <ResultLine label={t('portfolio.newPam')} value={<CurrencyAmount value={newPamFromEurSimulator} currency="DZD" semantic="neutral" size="lg" decimals={2}/>} />
                            </ResultBox>
                        )}
                    </div>
                )}

                {simMode === 'sell_dzd' && (
                    <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
                            <MoneyField label={`${t('transactions.quantity')} (${simCurrency})`} value={simSellUsdtQty} onChange={setSimSellUsdtQty} currency={simCurrency as 'USDT'} placeholder="1000" onMax={() => setSimSellUsdtQty(availableUsdt.toFixed(2))} maxDisabled={availableUsdt <= 0} />
                            <MoneyField label={t('portfolio.sellingPriceDzd') as string} value={simSellDzdPrice} onChange={setSimSellDzdPrice} currency="DZD" placeholder="242.00" />
                        </div>

                        <ResultBox>
                            <ResultLine label={t('portfolio.currentPam')} value={<CurrencyAmount value={currentPam} currency="DZD" semantic="plain" size="md" decimals={2}/>} />
                            {simSellResult && (
                                <ResultGrid>
                                    <ResultItem label={t('portfolio.saleValueDzd')} value={<CurrencyAmount value={simSellResult.saleValueDzd} currency="DZD" semantic="plain" size="sm" decimals={2}/>} />
                                    <ResultItem label={t('portfolio.soldCost')} value={<CurrencyAmount value={simSellResult.soldCostDzd} currency="DZD" semantic="plain" size="sm" decimals={2}/>} />
                                    <ResultItem label={t('portfolio.marginPercent')} value={<PercentValue value={simSellResult.profitMarginPercent} profitable={simSellResult.isProfitable} />} />
                                </ResultGrid>
                            )}
                        </ResultBox>

                        {simSellResult && (
                            <ProfitPreview
                                result={simSellResult}
                                profitableLabel={t('portfolio.profitableSale')}
                                lossLabel={t('portfolio.unprofitableSale')}
                            />
                        )}
                    </div>
                )}

                {simMode === 'sell_eur' && (
                    <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
                            <MoneyField label={`${t('transactions.quantity')} (${simCurrency})`} value={simSellUsdtQty} onChange={setSimSellUsdtQty} currency={simCurrency as 'USDT'} placeholder="1000" onMax={() => setSimSellUsdtQty(availableUsdt.toFixed(2))} maxDisabled={availableUsdt <= 0} />
                            <MoneyField label={t('portfolio.sellingPriceEur') as string} value={simSellEurPrice} onChange={setSimSellEurPrice} currency="EUR" placeholder="0.8650" />
                            <MoneyField label={t('portfolio.rateEurDzd') as string} value={simSellEurToDzdRate} onChange={setSimSellEurToDzdRate} currency="DZD" placeholder="250.00" />
                        </div>

                        <ResultBox>
                            <ResultLine label={t('portfolio.currentPam')} value={<CurrencyAmount value={currentPam} currency="DZD" semantic="plain" size="md" decimals={2}/>} />
                            {simSellResult && (
                                <ResultGrid>
                                    <ResultItem label={t('portfolio.saleValueEur')} value={<CurrencyAmount value={simSellResult.saleValueEur || 0} currency="EUR" semantic="plain" size="sm" decimals={2}/>} />
                                    <ResultItem label={t('portfolio.saleValueDzd')} value={<CurrencyAmount value={simSellResult.saleValueDzd} currency="DZD" semantic="plain" size="sm" decimals={2}/>} />
                                    <ResultItem label={t('portfolio.equivalentPriceDzd')} value={<CurrencyAmount value={simSellResult.effectiveSellPriceDzd} currency="DZD" semantic="plain" size="sm" decimals={2}/>} />
                                    <ResultItem label={t('portfolio.soldCost')} value={<CurrencyAmount value={simSellResult.soldCostDzd} currency="DZD" semantic="plain" size="sm" decimals={2}/>} />
                                    <ResultItem label={t('portfolio.marginPercent')} value={<PercentValue value={simSellResult.profitMarginPercent} profitable={simSellResult.isProfitable} />} />
                                </ResultGrid>
                            )}
                        </ResultBox>

                        {simSellResult && (
                            <ProfitPreview
                                result={simSellResult}
                                profitableLabel={t('portfolio.profitableSale')}
                                lossLabel={t('portfolio.unprofitableSale')}
                            />
                        )}
                    </div>
                )}
            </div>
    );
}

function QuickMetric({ label, value }: { label: ReactNode; value: ReactNode }) {
    return (
        <div className="min-w-0 rounded-button bg-surface px-3 py-2">
            <p className="text-xs font-semibold text-neutral-500">{label}</p>
            <div className="mt-1 font-semibold">{value}</div>
        </div>
    );
}

function ResultBox({ children }: { children: ReactNode }) {
    return (
        <div className="space-y-2 rounded-card bg-surface-muted p-3">
            {children}
        </div>
    );
}

function ResultLine({ label, value }: { label: ReactNode; value: ReactNode }) {
    return (
        <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-neutral-500">{label}</span>
            <span className="font-semibold">{value}</span>
        </div>
    );
}

function ResultGrid({ children }: { children: ReactNode }) {
    return (
        <div className="grid grid-cols-1 gap-2 border-t border-border pt-2">
            {children}
        </div>
    );
}

function ResultItem({ label, value }: { label: ReactNode; value: ReactNode }) {
    return (
        <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-neutral-500">{label}</span>
            <span className="font-semibold">{value}</span>
        </div>
    );
}

function PercentValue({ value, profitable }: { value: number; profitable: boolean }) {
    return (
        <span className={`text-sm font-semibold tabular-nums ${profitable ? 'text-financial-profit' : 'text-financial-loss'}`} dir="ltr">
            {value >= 0 ? '+' : ''}{formatNumber(value, { min: 2, max: 2 })}%
        </span>
    );
}

function ProfitPreview({ result, profitableLabel, lossLabel }: { result: NonNullable<SimSellResult>; profitableLabel: ReactNode; lossLabel: ReactNode }) {
    return (
        <div className={`rounded-card p-3 text-center ${result.isProfitable ? 'bg-success-bg' : 'bg-danger-bg'}`}>
            <p className={`mb-1 text-xs font-semibold ${result.isProfitable ? 'text-success' : 'text-danger'}`}>
                {result.isProfitable ? profitableLabel : lossLabel}
            </p>
            <CurrencyAmount value={result.profit} currency="DZD" semantic="auto" showSign size="xl" decimals={2}/>
        </div>
    );
}
