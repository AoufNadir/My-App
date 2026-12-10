import type { TradeCurrencyCode } from '../../currency/tradeCurrencies';
import { useCurrencyShown, useShowUsdt } from '../../contexts/CurrencyVisibilityContext';
import { EXTRA_CURRENCY_CODES, tradeCurrency } from '../../currency/tradeCurrencies';
import React from 'react';
import { Modal, ModalContent, ModalHeader, ModalTitle } from '../ui/Modal';
import { Button } from '../ui/Button';
import { MoneyField } from '../ui/MoneyField';
import { Textarea } from '../ui/Textarea';
import { FormCard } from '../ui/FormCard';
import { SegmentedControl } from '../ui/SegmentedControl';
import { OperationFooter, type OperationFooterStat } from '../ui/OperationFooter';
import { ChannelStrip } from '../ui/ChannelStrip';
import { ClientLinker } from './ClientLinker';
import { SmartPricePanel } from './SmartPricePanel';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { BanknotesIcon } from '../icons/BanknotesIcon';
import { WalletIcon } from '../icons/WalletIcon';
import { ChevronRightIcon } from '../icons/ChevronRightIcon';
import { ArrowDownLeftIcon } from '../icons/ArrowDownLeftIcon';
import { ArrowUpRightIcon } from '../icons/ArrowUpRightIcon';
import { parseAndEvaluate } from '../../utils';
import { formatNumber } from '../../pages/shared/pageFormat';
import { translateFormMessage } from '../../utils/formMessages';
import { tradeChannel } from '../../utils/channelSummary';
import { usualChannelDiffers, usualChannelOf } from '../../utils/usualChannel';
import { ClientTradeAssistant } from './ClientTradeAssistant';
import { lastTradeWithAnyone, lastTradeWithClient, recentClientIds } from '../../utils/clientLastTrade';
import { selectableClients } from '../../utils/clientRegistry';

type MainTransactionDialogProps = Record<string, any>;
type LastEditedSellField = 'eurReceived' | 'quantity' | 'total' | 'price';
type SellCalculationBasis = Exclude<LastEditedSellField, 'price'>;
export function MainTransactionDialog({ transactions, clientTransactionsDzd, profitByTxId, mode, editingTx, closeForm, openForm, t, fieldBase, buyUsdtMode, setBuyUsdtMode, setEurDzdPrice, portfolioStats, buyUsdtAmount, setBuyUsdtAmount, isTotalManual, buyUsdtPrice, setBuyUsdtPrice, buyUsdtTotal, setBuyUsdtTotal, setIsTotalManual, formValidation, linkedClientId, setLinkedClientId, linkedClientDzdId, setLinkedClientDzdId, openClientModal, clientsDzd, clientPaymentStatus, setClientPaymentStatus, setPaymentStatusChosen, creditDueDate, setCreditDueDate, pendingCreditRisk, confirmCreditRisk, cancelCreditRisk, notes, setNotes, txTags, setTxTags, buyEurForUsdtAmount, setBuyEurForUsdtAmount, eurDzdPrice, eurUsdtRate, setEurUsdtRate, sellAmount, setSellAmount, sellPrice, setSellPrice, sellTotal, setSellTotal, sellSettlementCurrency, setSellSettlementCurrency, sellEurToDzdRate, setSellEurToDzdRate, profitPercent, setProfitPercent, buyEurAmount, setBuyEurAmount, buyEurPrice, setBuyEurPrice, buyEurTotal, setBuyEurTotal, clientBalances, handleBuy, handleSell, isSaving, buyRestriction, setBuyRestriction, realPurchaseTime, setRealPurchaseTime, sellDate, setSellDate, deliveryPending, setDeliveryPending, receiptPending, setReceiptPending, sellTime, setSellTime, saleDatePlan, smartPricingByCurrency, smartQuoteRef, showEur = true, showRmb = true, onSwitchToRmb, onCrossTrade }: MainTransactionDialogProps) {
    const [sellUsdtSourceSelected, setSellUsdtSourceSelected] = React.useState(false);
    // V13-4: EUR is bought or sold with dinars here; with USDT or RMB it goes to the conversion window.
    const [eurDzdChosen, setEurDzdChosen] = React.useState(false);
    React.useEffect(() => { setEurDzdChosen(false); }, [mode, editingTx?.id]);
    const [saleDateOpen, setSaleDateOpen] = React.useState(false);
    const [lastEditedSellField, setLastEditedSellField] = React.useState<LastEditedSellField>('quantity');
    const sellCalculationBasisRef = React.useRef<SellCalculationBasis>('quantity');
    const unlockPreviewTime = React.useMemo(() => {
        if (!realPurchaseTime || buyRestriction !== 'locked_24h') return null;
        const parts = realPurchaseTime.split(':');
        const h = parseInt(parts[0], 10);
        const m = parseInt(parts[1] || '0', 10);
        if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
        const d = new Date();
        d.setHours(h, m, 0, 0);
        return new Date(d.getTime() + 24 * 60 * 60 * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    }, [realPurchaseTime, buyRestriction]);
    const hasPrimaryClient = Boolean(linkedClientId && linkedClientId !== 'none');
    const selectedClientTotal = hasPrimaryClient
        ? Math.abs(Number(clientBalances?.get?.(linkedClientId) || 0))
        : 0;
    const selectedClientTotalLabel = Number(selectedClientTotal.toFixed(2)).toString();
    const isSellMode = mode === 'sell_usdt' || mode === 'sell_eur';
    const isBuyMode = mode === 'buy_usdt' || mode === 'buy_eur';
    const showUsdtHere = useShowUsdt();
    const isShownHere = useCurrencyShown();
    // Sources in other currencies offered here (V13-4): RMB unless hidden, and for EUR also USDT.
    // V14-4: every extra currency of the list that is shown (RMB and the next ones), and USDT for EUR.
    const shownExtras = EXTRA_CURRENCY_CODES.filter((code) => isShownHere(code) && (code !== 'RMB' || showRmb));
    const crossSources = (currency: 'USDT' | 'EUR'): TradeCurrencyCode[] => (!onCrossTrade || editingTx ? [] : currency === 'USDT'
        ? shownExtras
        : [...(showUsdtHere || portfolioStats.usdt.available > 0 ? ['USDT' as const] : []), ...shownExtras]);
    const isChoosingEurSource = (mode === 'buy_eur' || mode === 'sell_eur') && !editingTx && !eurDzdChosen && crossSources('EUR').length > 0;
    const crossWords = {
        buyWith: (source: string) => (t('transactions.crossBuyWith') as string).replace('{c}', source),
        sellWith: (source: string) => (t('transactions.crossSellWith') as string).replace('{c}', source),
        conversion: t('transactions.crossConversion') as string,
        // V13-6/7: a sale for another currency makes a profit or a loss, valued at that currency's average price.
        sale: t('transactions.crossSale') as string,
    };
    // V5-4: picking the client of a new sale starts the payment on the way he usually pays, unless the
    // status was already chosen by hand. Clearing the client puts back the default it replaced. The
    // setters are read from a ref because the client picker is memoised and does not re-render for them.
    const saleStatusTouchedRef = React.useRef(false);
    const saleStatusFromClientRef = React.useRef(false);
    const latestSale = React.useRef({ clientsDzd, editingTx, setLinkedClientId, setClientPaymentStatus });
    latestSale.current = { clientsDzd, editingTx, setLinkedClientId, setClientPaymentStatus };
    React.useEffect(() => {
        saleStatusTouchedRef.current = false;
        saleStatusFromClientRef.current = false;
    }, [mode, editingTx?.id]);
    // V13-1: choosing the client never chooses the payment for the user; his usual way is shown as a hint only.
    const pickSaleClient = React.useCallback((id: string) => {
        latestSale.current.setLinkedClientId(id);
    }, []);
    // V19-2: move to the empty quantity field of the window and put the cursor in it.
    const goToQuantity = () => {
        if (typeof window === 'undefined') return;
        window.requestAnimationFrame(() => {
            const field = document.querySelector<HTMLInputElement>('[data-op-quantity] input');
            if (!field || field.value) return;
            field.scrollIntoView({ block: 'center', behavior: 'smooth' });
            field.focus({ preventScroll: true });
        });
    };
    const pickSaleStatus = React.useCallback((status: string) => {
        saleStatusTouchedRef.current = true;
        saleStatusFromClientRef.current = false;
        latestSale.current.setClientPaymentStatus(status);
        // V19-2 (owner, 2026-11-20): once the payment is chosen, the next thing to type is the quantity: the window
        // moves to it and puts the cursor in it (nothing is filled, nothing else is chosen).
        if (status) goToQuantity();
    }, []);
    // V19-2: the same for a purchase.
    const pickBuyStatus = (status: string) => {
        setClientPaymentStatus(status);
        if (status) goToQuantity();
    };
    // V19-2: the notes are a small link until used (an empty card took a whole screen height on the phone).
    const [notesOpen, setNotesOpen] = React.useState(false);
    const activeCurrency = mode === 'buy_eur' || mode === 'sell_eur' ? 'EUR' : 'USDT';
    // V11-1: the client comes first; once chosen, the assistant shows the last price with him. One pass over
    // the operations per client and currency (not per keystroke); nothing here is written anywhere.
    const assistNow = React.useMemo(() => Date.now(), []);
    const assistSide: 'sell' | 'buy' = mode === 'sell_usdt' || mode === 'sell_eur' ? 'sell' : 'buy';
    const assistClientId = linkedClientId && linkedClientId !== 'none' ? linkedClientId : null;
    const tradeSource = React.useMemo(() => ({ transactions: transactions ?? [], clientTransactions: clientTransactionsDzd ?? [], profitByTxId: profitByTxId ?? {} }), [transactions, clientTransactionsDzd, profitByTxId]);
    const assist = React.useMemo(() => {
        if (!assistClientId || editingTx)
            return null;
        const trade = lastTradeWithClient(tradeSource, { clientId: assistClientId, side: assistSide, currency: activeCurrency });
        return { trade, reference: trade ? null : lastTradeWithAnyone(tradeSource, { side: assistSide, currency: activeCurrency, exceptClientId: assistClientId }) };
    }, [assistClientId, editingTx, tradeSource, assistSide, activeCurrency]);
    const activeStats = activeCurrency === 'EUR' ? portfolioStats.eur : portfolioStats.usdt;
    // V13-7 (audit): an old sale is read at the average price of its own moment (profit and unit margin alike).
    const editedSaleRow = (mode === 'sell_usdt' || mode === 'sell_eur') && editingTx?.id ? (profitByTxId as Record<string, any> | undefined)?.[editingTx.id] : undefined;
    const saleAvg: number = editedSaleRow?.statsBefore?.purchasedQty > 0 ? editedSaleRow.statsBefore.costBasis / editedSaleRow.statsBefore.purchasedQty : activeStats.avgBuy;
    const isUsdtSellSettledInEur = mode === 'sell_usdt' && sellSettlementCurrency === 'EUR';
    const sellEurToDzdRateValue = parseAndEvaluate(sellEurToDzdRate);
    const pamEurToDzdRate = Number(portfolioStats.eur.avgBuy || 0);
    const pamEurToDzdRateInput = pamEurToDzdRate > 0 ? pamEurToDzdRate.toFixed(2) : '';
    const effectiveSellEurToDzdRateValue = isUsdtSellSettledInEur ? pamEurToDzdRate : sellEurToDzdRateValue;
    const sellPriceUnitLabel = isUsdtSellSettledInEur ? 'EUR/USDT' : t('common.dinar');
    const sellTotalCurrencyLabel = isUsdtSellSettledInEur ? 'EUR' : t('common.dinar');
    const formatSellTotalInput = (value: number) => isUsdtSellSettledInEur ? value.toFixed(2) : value.toFixed(0);
    const formatSellQuantityInput = (value: number) => {
        if (!Number.isFinite(value) || value <= 0)
            return '';
        return value.toFixed(2);
    };
    const activeSellTotalField = (): 'eurReceived' | 'total' => isUsdtSellSettledInEur ? 'eurReceived' : 'total';
    const markSellFieldEdited = (field: LastEditedSellField) => {
        setLastEditedSellField(field);
        if (field !== 'price')
            sellCalculationBasisRef.current = field;
    };
    const updateSellTotalFromQuantity = (quantity: number, price: number) => {
        if (quantity > 0 && price > 0)
            setSellTotal(formatSellTotalInput(quantity * price));
        else if (quantity <= 0)
            setSellTotal('');
    };
    const updateSellQuantityFromTotal = (total: number, price: number) => {
        if (total > 0 && price > 0)
            setSellAmount(formatSellQuantityInput(total / price));
        else if (total <= 0)
            setSellAmount('');
    };
    const updateSellPriceMargin = (price: number) => {
        if (saleAvg <= 0 || price <= 0)
            return;
        const effectivePriceDzd = isUsdtSellSettledInEur ? price * effectiveSellEurToDzdRateValue : price;
        setProfitPercent((effectivePriceDzd - saleAvg).toFixed(2));
    };
    const updateSellLinkedFieldsAfterPriceChange = (price: number) => {
        if (price <= 0)
            return;
        const calculationBasis = lastEditedSellField === 'price'
            ? sellCalculationBasisRef.current
            : lastEditedSellField;
        if (calculationBasis === 'total' || calculationBasis === 'eurReceived') {
            setIsTotalManual(true);
            updateSellQuantityFromTotal(parseAndEvaluate(sellTotal), price);
            return;
        }
        setIsTotalManual(false);
        updateSellTotalFromQuantity(parseAndEvaluate(sellAmount), price);
    };
    React.useEffect(() => {
        setSellUsdtSourceSelected(mode === 'sell_usdt' && (!!sellAmount || !!sellPrice));
        setSaleDateOpen(false);
        setLastEditedSellField('quantity');
        sellCalculationBasisRef.current = 'quantity';
    }, [mode, editingTx?.id]);
    React.useEffect(() => {
        if (!isUsdtSellSettledInEur)
            return;
        if (sellEurToDzdRate !== pamEurToDzdRateInput)
            setSellEurToDzdRate(pamEurToDzdRateInput);
    }, [isUsdtSellSettledInEur, pamEurToDzdRateInput, sellEurToDzdRate, setSellEurToDzdRate]);
    const switchOperation = (operation: 'buy' | 'sell') => {
        if (editingTx)
            return;
        if (operation === 'buy') {
            openForm(activeCurrency === 'EUR' ? 'buy_eur' : 'buy_usdt');
            return;
        }
        openForm(activeCurrency === 'EUR' ? 'sell_eur' : 'sell_usdt');
    };
    const switchCurrency = (currency: 'USDT' | 'EUR') => {
        if (editingTx)
            return;
        if (isSellMode) {
            openForm(currency === 'EUR' ? 'sell_eur' : 'sell_usdt');
            return;
        }
        openForm(currency === 'EUR' ? 'buy_eur' : 'buy_usdt');
    };
    const applyClientMaxToBuyTotal = () => {
        if (!hasPrimaryClient || selectedClientTotal <= 0)
            return;
        setBuyUsdtTotal(selectedClientTotalLabel);
        setIsTotalManual(true);
        const price = parseAndEvaluate(buyUsdtPrice);
        if (price > 0) {
            setBuyUsdtAmount((selectedClientTotal / price).toFixed(2));
        }
    };
    const applyClientMaxToSellTotal = () => {
        if (isUsdtSellSettledInEur)
            return;
        if (!hasPrimaryClient || selectedClientTotal <= 0)
            return;
        markSellFieldEdited('total');
        setSellTotal(selectedClientTotalLabel);
        setIsTotalManual(true);
        const price = parseAndEvaluate(sellPrice);
        if (price > 0) {
            updateSellQuantityFromTotal(selectedClientTotal, price);
        }
    };
    const applySellBalanceMax = () => {
        markSellFieldEdited('quantity');
        setSellAmount(activeStats.available.toFixed(2));
        const price = parseAndEvaluate(sellPrice);
        if (price > 0) {
            setIsTotalManual(false);
            updateSellTotalFromQuantity(activeStats.available, price);
        }
    };
    const chooseSellWithDzd = () => {
        setSellSettlementCurrency('DZD');
        // Back from a EUR settlement (which sets cash by itself): the payment must be chosen again.
        if (sellSettlementCurrency === 'EUR')
            setPaymentStatusChosen?.(false);
        setIsTotalManual(false);
        setSellUsdtSourceSelected(true);
    };
    const chooseSellWithEur = () => {
        setSellSettlementCurrency('EUR');
        setLinkedClientDzdId('none');
        setClientPaymentStatus('cash');
        setSellEurToDzdRate(pamEurToDzdRateInput);
        setSellPrice('');
        setSellTotal('');
        setProfitPercent('');
        setIsTotalManual(false);
        setSellUsdtSourceSelected(true);
    };
    const formatPreviewNumber = (value: number, fractionDigits = 2) => Number.isFinite(value)
        ? value.toLocaleString('fr-FR', { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits })
        : '0';
    const transactionSummary = (() => {
        if (!mode || (mode === 'buy_usdt' && !buyUsdtMode) || (mode === 'sell_usdt' && !editingTx && !sellUsdtSourceSelected) || isChoosingEurSource)
            return null;
        const isSell = mode.startsWith('sell');
        const quantity = isSell
            ? parseAndEvaluate(sellAmount)
            : mode === 'buy_eur'
                ? parseAndEvaluate(buyEurAmount)
                : parseAndEvaluate(buyUsdtAmount);
        const price = isSell
            ? parseAndEvaluate(sellPrice)
            : mode === 'buy_eur'
                ? parseAndEvaluate(buyEurPrice)
                : parseAndEvaluate(buyUsdtPrice);
        const liveTotal = quantity > 0 && price > 0 ? quantity * price : 0;
        const userSellTotal = parseAndEvaluate(sellTotal);
        const userBuyEurTotal = parseAndEvaluate(buyEurTotal);
        const userBuyUsdtTotal = parseAndEvaluate(buyUsdtTotal);
        const sellTotalEffective = isTotalManual && userSellTotal > 0 ? userSellTotal : liveTotal;
        const buyEurTotalEffective = isTotalManual && userBuyEurTotal > 0 ? userBuyEurTotal : liveTotal;
        const buyUsdtTotalEffective = isTotalManual && userBuyUsdtTotal > 0 ? userBuyUsdtTotal : liveTotal;
        const totalInput = isSell
            ? sellTotalEffective
            : mode === 'buy_eur'
                ? buyEurTotalEffective
                : buyUsdtTotalEffective;
        const saleValueDzd = isSell && isUsdtSellSettledInEur
            ? totalInput * effectiveSellEurToDzdRateValue
            : totalInput;
        // V13-7 (audit): an old sale is previewed with the average price of its own moment, as the save computes it,
        // not today's; and a quantity that is not positive shows no profit at all.
        const avgAtSale = saleAvg;
        const soldCostDzd = isSell ? quantity * avgAtSale : 0;
        const profitEstimate = isSell && quantity > 0 && price > 0 && avgAtSale > 0
            ? saleValueDzd - soldCostDzd
            : null;
        if (quantity <= 0 && price <= 0 && totalInput <= 0)
            return null;
        return { quantity, price, total: totalInput, profitEstimate };
    })();
    const isChoosingSource = (mode === 'buy_usdt' && !buyUsdtMode) || (mode === 'sell_usdt' && !editingTx && !sellUsdtSourceSelected) || isChoosingEurSource;
    // Display only: nothing from here to the end of the window changes what is saved.
    // A calm form: an empty field never turns red. What is still missing, or the first typed value
    // to correct, is said once next to the Confirm button, in the reader's language.
    const fieldValues: Record<string, unknown> = { buyUsdtAmount, buyUsdtPrice, buyUsdtTotal, buyEurForUsdtAmount, eurDzdPrice, eurUsdtRate, buyEurAmount, buyEurPrice, buyEurTotal, sellAmount, sellPrice, sellTotal, sellEurToDzdRate: pamEurToDzdRateInput, linkedClientId, linkedClientDzdId, creditDueDate, sellDate };
    const isFieldFilled = (field: string) => {
        const value = fieldValues[field];
        return value !== undefined && value !== null && value !== '' && value !== 'none';
    };
    const fieldError = (field: string) => (isFieldFilled(field) ? translateFormMessage(formValidation.errors[field], t) : undefined);
    const errorEntries = Object.entries((formValidation?.errors || {}) as Record<string, string>).filter(([, message]) => Boolean(message));
    const entryToFix = errorEntries.find(([field]) => isFieldFilled(field));
    const reasonEntry = entryToFix ?? errorEntries[0];
    const saveBlockedReason = formValidation.isValid
        ? undefined
        : (reasonEntry ? translateFormMessage(reasonEntry[1], t) : undefined) || (t('transactions.validationReason') as string) || (t('common.fillAllFields') as string);
    // The total stays visible at the bottom: the same number as the Total field.
    const totalFieldValue = isSellMode ? sellTotal : mode === 'buy_eur' ? buyEurTotal : buyUsdtMode === 'with_dzd' ? buyUsdtTotal : '';
    const totalFieldNumber = parseAndEvaluate(totalFieldValue || '');
    const totalFieldCurrency = isUsdtSellSettledInEur ? 'EUR' : 'DZD';
    const footerStats: OperationFooterStat[] = [];
    if (!isChoosingSource && Number.isFinite(totalFieldNumber) && totalFieldNumber > 0)
        footerStats.push({
            label: isUsdtSellSettledInEur ? t('transactions.eurReceived') : t('transactions.totalAmount'),
            value: `${totalFieldNumber.toLocaleString('fr-FR', { minimumFractionDigits: totalFieldCurrency === 'EUR' ? 2 : 0, maximumFractionDigits: 2 })} ${totalFieldCurrency}`,
        });
    // V5-4: where the money will be recorded, from the same choices the save reads. Nothing when the
    // sale or the purchase has no dinar amount (EUR settlement, USDT bought with EUR, source not chosen).
    const hasDinarAmount = !isChoosingSource && !isUsdtSellSettledInEur && !(mode === 'buy_usdt' && buyUsdtMode !== 'with_dzd');
    const channelSummary = hasDinarAmount && clientPaymentStatus && (isSellMode || isBuyMode)
        ? tradeChannel({
            operation: isSellMode ? 'sell' : 'buy',
            status: clientPaymentStatus, // V15-2b: credit, cash, baridi or another dinar account
            primaryClientId: linkedClientId,
            otherClientId: linkedClientDzdId,
            amount: totalFieldNumber,
        })
        : null;
    const clientNameOf = (id: string) => {
        const client = (clientsDzd || []).find((c: any) => c.id === id);
        return client ? String(client.fullName?.trim() || client.nom || '') : '';
    };
    const channelClientId = channelSummary?.accountClientId ?? undefined;
    const channelStrip = channelSummary
        ? (<ChannelStrip summary={channelSummary} operation={isSellMode ? 'sell' : 'buy'} t={t} clientName={channelClientId ? clientNameOf(channelClientId) : undefined} amountLabel={`${totalFieldNumber.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} DZD`} usualDiffers={isSellMode && hasPrimaryClient ? usualChannelDiffers(usualChannelOf((clientsDzd || []).find((c: any) => c.id === linkedClientId)), channelSummary.kind) : null}/>)
        : undefined;
    // A sale dated on another day earns what that day's PAM gives, not what today's does.
    const datedSalePlan = saleDatePlan?.moment?.kind === 'at' ? saleDatePlan.plan : null;
    const barProfit: number | null = datedSalePlan && 'profit' in datedSalePlan ? datedSalePlan.profit : (transactionSummary?.profitEstimate ?? null);
    if (!isChoosingSource && transactionSummary && barProfit !== null)
        footerStats.push({
            label: t('transactions.estimatedProfit'),
            value: `${barProfit >= 0 ? '+' : ''}${formatPreviewNumber(barProfit, 0)} DZD`,
            tone: barProfit >= 0 ? 'profit' : 'loss',
        });
    const renderSellQuantityField = () => (
        <MoneyField label={t('transactions.quantity')} value={sellAmount} onChange={(val) => {
            markSellFieldEdited('quantity');
            setSellAmount(val);
            const qty = parseAndEvaluate(val);
            const price = parseAndEvaluate(sellPrice);
            setIsTotalManual(false);
            updateSellTotalFromQuantity(qty, price);
        }} onBlur={() => {
            const qty = parseAndEvaluate(sellAmount);
            if (!isNaN(qty) && qty > 0)
                setSellAmount(qty.toFixed(2));
        }} currency={activeCurrency as 'USDT' | 'EUR'} onMax={applySellBalanceMax} hint={`${t('common.balance')}: ${activeStats.available.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${activeCurrency}`} error={fieldError('sellAmount')}/>
    );
    const renderSellPriceField = () => (
        <div>
            <MoneyField label={`${t('transactions.sellPrice')} (${sellPriceUnitLabel})`} value={sellPrice} onChange={(val) => {
                markSellFieldEdited('price');
                setSellPrice(val);
                const price = parseAndEvaluate(val);
                updateSellLinkedFieldsAfterPriceChange(price);
                updateSellPriceMargin(price);
            }} error={fieldError('sellPrice')}/>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-neutral-500">
                <span className="min-w-0">{editedSaleRow ? t('transactions.pamAtSale') : t('portfolio.currentPam')}: <span dir="ltr" className="font-semibold tabular-nums text-neutral-700">{saleAvg.toFixed(2)} {t('common.dinar')}</span></span>
                {parseAndEvaluate(profitPercent) !== 0 && (<span className={`min-w-0 font-semibold ${parseAndEvaluate(profitPercent) > 0 ? 'text-financial-profit' : 'text-financial-loss'}`}>
                        {t('transactions.unitMargin')}: <span dir="ltr" className="tabular-nums">{parseAndEvaluate(profitPercent) > 0 ? '+' : ''}{parseAndEvaluate(profitPercent).toFixed(2)} {t('common.dinar')}</span>
                    </span>)}
            </div>
        </div>
    );
    const renderSellTotalField = () => (
        <MoneyField label={isUsdtSellSettledInEur ? t('transactions.eurReceived') : t('transactions.totalAmount')} value={sellTotal} onChange={(val) => {
            markSellFieldEdited(activeSellTotalField());
            setSellTotal(val);
            if (val) {
                setIsTotalManual(true);
                const total = parseAndEvaluate(val);
                const price = parseAndEvaluate(sellPrice);
                updateSellQuantityFromTotal(total, price);
            }
            else {
                setIsTotalManual(false);
            }
        }} onBlur={() => {
            const total = parseAndEvaluate(sellTotal);
            if (!isNaN(total) && total > 0)
                setSellTotal(isUsdtSellSettledInEur ? total.toFixed(2) : Math.round(total).toString());
        }} currency={sellTotalCurrencyLabel === 'EUR' ? 'EUR' : 'DZD'} onMax={isUsdtSellSettledInEur ? undefined : applyClientMaxToSellTotal} maxDisabled={!hasPrimaryClient || selectedClientTotal <= 0} error={fieldError('sellTotal')}/>
    );
    const readonlyEurRateError = translateFormMessage(formValidation.errors['sellEurToDzdRate'], t);
    const renderReadonlyEurRateField = () => (
        <div>
            <p className="mb-1.5 text-sm font-medium text-neutral-700">{t('portfolio.rateEurDzd')} (DZD)</p>
            <div className={`flex min-h-input w-full items-center justify-between rounded-button border px-3 py-2 ${readonlyEurRateError ? 'border-danger ring-1 ring-danger' : 'border-border-strong'} bg-surface-muted text-neutral-600`}>
                <span dir="ltr" className="tabular-nums">{pamEurToDzdRateInput || '0.00'}</span>
                <span className="text-xs text-neutral-400">DZD</span>
            </div>
            <p className={`mt-1 text-xs ${readonlyEurRateError ? 'font-medium text-danger' : 'text-neutral-500'}`}>
                {readonlyEurRateError || <>{t('portfolio.currentPam')} EUR ({t('transactions.readOnly')}) : <span dir="ltr" className="tabular-nums">{pamEurToDzdRateInput || '0.00'} DZD</span></>}
            </p>
        </div>
    );
    const activeSmartPricing = smartPricingByCurrency?.[activeCurrency as 'USDT' | 'EUR'];
    // The price of the assistant goes through the same steps as typing it (the total follows).
    const applyBuyUsdtPrice = (val: string) => {
        setBuyUsdtPrice(val);
        const qty = parseAndEvaluate(buyUsdtAmount);
        const price = parseAndEvaluate(val);
        setIsTotalManual(false);
        if (qty > 0 && price > 0)
            setBuyUsdtTotal((qty * price).toFixed(0));
        else if (price === 0 || val === '')
            setBuyUsdtTotal('');
    };
    const applyBuyEurPrice = (val: string) => {
        setBuyEurPrice(val);
        const qty = parseAndEvaluate(buyEurAmount);
        const price = parseAndEvaluate(val);
        setIsTotalManual(false);
        if (qty > 0 && price > 0)
            setBuyEurTotal((qty * price).toFixed(0));
        else if (price === 0 || val === '')
            setBuyEurTotal('');
    };
    const applySellPriceFromAssistant = (price: number) => {
        markSellFieldEdited('price');
        setSellPrice(price.toFixed(2));
        updateSellPriceMargin(price);
        updateSellLinkedFieldsAfterPriceChange(price);
    };
    const renderAssistant = (applyPrice: (price: number) => void, currentPrice: number) => (assist && assistClientId
        ? <ClientTradeAssistant side={assistSide} currency={activeCurrency} clientName={clientNameOf(assistClientId)} trade={assist.trade} reference={assist.reference} currentPrice={currentPrice} onUsePrice={applyPrice} now={assistNow}/>
        : null);
    // Learned repayment behavior of the linked client (DZD ledger, currency-independent).
    const linkedDebtState = hasPrimaryClient ? activeSmartPricing?.debtByClientId?.get(linkedClientId) : undefined;
    const learnedSettleDays = linkedDebtState && linkedDebtState.avgSettleDays !== null && linkedDebtState.settledLotCount > 0
        ? Math.max(1, Math.round(linkedDebtState.avgSettleDays))
        : null;
    // Credit due-date prefill: today + the client's average settle delay.
    // Only fills an EMPTY field (user edits always win); clients without
    // settled credit history keep it empty — the engine prices by policy default.
    React.useEffect(() => {
        if (!isSellMode || isUsdtSellSettledInEur || editingTx) return;
        if (clientPaymentStatus !== 'credit' || creditDueDate) return;
        if (learnedSettleDays === null) return;
        setCreditDueDate(new Date(Date.now() + learnedSettleDays * 86_400_000).toISOString().slice(0, 10));
    }, [isSellMode, isUsdtSellSettledInEur, editingTx, clientPaymentStatus, linkedClientId, creditDueDate, learnedSettleDays, setCreditDueDate]);
    // V12-17: « paid now, sent (or received) later » only makes sense when the money moves now, in cash or by BaridiMob;
    // on credit nothing is paid yet, so the switch is not offered.
    const renderPendingSwitch = (kind: 'delivery' | 'receipt') => {
        const paidNow = Boolean(clientPaymentStatus) && clientPaymentStatus !== 'credit'; // V15-2b: any account paid now
        // V25-1 (owner): a sale on the client's account (often money he advanced) can also be sent later, when he asks.
        const statusAllows = kind === 'delivery' ? Boolean(clientPaymentStatus) : paidNow;
        const allowed = !editingTx && hasPrimaryClient && statusAllows
            && (kind === 'delivery' ? !isUsdtSellSettledInEur && Boolean(setDeliveryPending) : buyUsdtMode !== 'with_eur' && Boolean(setReceiptPending));
        if (!allowed)
            return null;
        const on = kind === 'delivery' ? !!deliveryPending : !!receiptPending;
        const toggle = () => (kind === 'delivery' ? setDeliveryPending(!on) : setReceiptPending(!on));
        const title = t(kind === 'delivery' ? 'transactions.deliveryPending' : 'transactions.receiptPending');
        return (<button type="button" role="switch" aria-checked={on} onClick={toggle} className={`flex w-full items-center gap-3 rounded-card border px-4 py-3 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${on ? 'border-financial-debt/40 bg-financial-debt-bg' : 'border-border bg-surface hover:bg-surface-muted'}`}>
            <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${on ? 'bg-surface text-financial-debt' : 'bg-surface-muted text-neutral-500'}`}>
                {kind === 'delivery' ? <ArrowUpRightIcon className="h-5 w-5"/> : <ArrowDownLeftIcon className="h-5 w-5"/>}
            </span>
            <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-neutral-900">{title}</span>
                <span className="mt-0.5 block text-xs text-neutral-500">{t(kind === 'delivery' ? 'transactions.deliveryPendingHint' : 'transactions.receiptPendingHint')}</span>
            </span>
            <span aria-hidden="true" className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${on ? 'bg-financial-debt' : 'bg-neutral-300'}`}>
                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'start-[22px]' : 'start-0.5'}`}/>
            </span>
        </button>);
    };
    // V13-2: EUR hidden in the settings: the dinar is the only funding / settlement source, so it is not asked.
    // (An operation already saved in EUR still opens as it was.)
    const eurHiddenHere = !showEur && !editingTx;
    React.useEffect(() => {
        if (!eurHiddenHere || crossSources('USDT').length > 0) return;
        if (mode === 'buy_usdt' && !buyUsdtMode) setBuyUsdtMode('with_dzd');
        if (mode === 'sell_usdt' && !sellUsdtSourceSelected) chooseSellWithDzd();
    }, [eurHiddenHere, mode, buyUsdtMode, sellUsdtSourceSelected]); // eslint-disable-line react-hooks/exhaustive-deps
    const renderSourceChoice = (onClick: () => void, icon: React.ReactNode, title: string, detail: string) => (
        <button type="button" onClick={onClick} className="flex min-h-touch w-full items-center gap-3 rounded-button px-2 py-2.5 text-start transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-financial-asset-bg text-financial-asset">{icon}</span>
            <span className="min-w-0 flex-1">
                <span className="block text-base font-bold text-neutral-900">{title}</span>
                <span className="block text-xs text-neutral-500">{detail}</span>
            </span>
            <ChevronRightIcon aria-hidden="true" className="h-5 w-5 shrink-0 text-neutral-400 rtl:-scale-x-100"/>
        </button>
    );
    const renderStockAvailability = () => (
        <FormCard title={t('transactions.stockAvailability')}>
            <SegmentedControl size="md" ariaLabel={t('transactions.stockAvailability') as string} value={buyRestriction === 'locked_24h' ? 'locked_24h' : 'free'} onChange={(restriction) => setBuyRestriction(restriction)} options={[
                { id: 'free', label: t('transactions.stockFree'), tone: 'profit' },
                { id: 'locked_24h', label: t('transactions.stockLocked24h'), tone: 'debt' },
            ]}/>
            {buyRestriction === 'locked_24h' && (<div className="space-y-2 rounded-button bg-financial-debt-bg px-3 py-2.5">
                <p className="text-xs leading-relaxed text-financial-debt">{t('transactions.stockLock24h')}</p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <label htmlFor="real_purchase_time" className="text-xs font-semibold text-neutral-700">{t('transactions.actualPurchaseTime')}</label>
                    <input id="real_purchase_time" type="time" value={realPurchaseTime ?? ''} onChange={(e) => setRealPurchaseTime(e.target.value)} className="h-9 rounded-button border border-border-strong bg-surface px-2 text-sm tabular-nums text-neutral-900 focus:outline-none focus:ring-2 focus:ring-primary/50"/>
                    {unlockPreviewTime && (<span className="text-xs font-semibold text-financial-debt">{t('transactions.unlocksAt')} <span dir="ltr" className="tabular-nums">{unlockPreviewTime}</span></span>)}
                </div>
            </div>)}
        </FormCard>
    );
    const usualChannel = hasPrimaryClient && !editingTx ? usualChannelOf((clientsDzd || []).find((c: any) => c.id === linkedClientId)) : null;
    const clientLinkerErrors = { usualChannel, errorMessage: fieldError('linkedClientId'), hasError: !!fieldError('linkedClientId'), errorMessageDzd: fieldError('linkedClientDzdId'), hasErrorDzd: !!fieldError('linkedClientDzdId') };
    const creditDueDateError = translateFormMessage(formValidation.errors.creditDueDate, t);
    // The due date of a deferred payment: asked when selling on credit, and when buying EUR on
    // credit, whose save check has always required it. The average delay below is how fast the
    // client pays us back, so it is shown for a sale only.
    const renderCreditDueDateField = (showSettleHint: boolean) => (
        <div>
            <label htmlFor="credit_due_date" className="mb-1.5 block text-sm font-medium text-neutral-700">{t('smartPricing.dueDate')}</label>
            <input
                id="credit_due_date"
                type="date"
                value={creditDueDate || ''}
                min={new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}
                onChange={(event) => setCreditDueDate(event.target.value)}
                className={`min-h-input w-full rounded-button border bg-surface px-3 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-primary/40 ${creditDueDateError ? 'border-danger ring-1 ring-danger' : 'border-border-strong'}`}
                aria-invalid={!!creditDueDateError}
            />
            {creditDueDateError && <span role="alert" className="mt-1 block text-xs font-medium text-financial-loss">{creditDueDateError}</span>}
            {showSettleHint && learnedSettleDays !== null && (
                <span className="mt-1 block text-xs text-neutral-500">
                    {(t('smartPricing.avgSettleHint') as string).replace('{days}', String(learnedSettleDays))}
                </span>
            )}
        </div>
    );
    return (<><Modal isOpen={mode !== null} onClose={closeForm} className="bg-surface max-w-md">
            <ModalHeader onClose={closeForm}>
                <ModalTitle className="text-base sm:text-lg">{/* V13-5: the operation and currency come from the menu: said once, in the title */}{editingTx ? t('common.edit') : mode ? `${isBuyMode ? t('transactions.buy') : t('transactions.sell')} ${activeCurrency}` : t('transactions.newTransaction')}</ModalTitle>
            </ModalHeader>

            <ModalContent className="space-y-3 bg-app-bg px-4 py-4 sm:px-5">
                {mode && (<>
                        {/* V28-8: in a sale, balance and average price sit under their own fields (quantity, price); the buy windows keep them here */}
                        {(isChoosingSource || !isSellMode || Boolean(fieldError('sellAmount'))) && (<FormCard>
                            <dl className="grid grid-cols-2 gap-2">
                                <div className="min-w-0 rounded-button bg-surface-muted px-3 py-2">
                                    <dt className="truncate text-xs font-semibold text-neutral-500">{t('common.balance')}</dt>
                                    <dd className="mt-0.5 text-sm font-bold tabular-nums text-neutral-900"><span dir="ltr">{activeStats.available.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {activeCurrency}</span></dd>
                                </div>
                                <div className="min-w-0 rounded-button bg-surface-muted px-3 py-2">
                                    <dt className="truncate text-xs font-semibold text-neutral-500">{t('portfolio.currentPam')}</dt>
                                    <dd className="mt-0.5 text-sm font-bold tabular-nums text-neutral-900"><span dir="ltr">{activeStats.avgBuy.toFixed(2)} {t('common.dinar')}</span></dd>
                                </div>
                            </dl>
                        </FormCard>)}

                        {/* Buy USDT: choose funding source */}
                        {mode === 'buy_usdt' && !buyUsdtMode && (<FormCard title={t('transactions.fundingQuestion')} description={t('transactions.fundingHint')}>
                                <div className="-mx-2 -my-1 divide-y divide-border">
                                    {renderSourceChoice(() => setBuyUsdtMode('with_dzd'), <BanknotesIcon className="h-5 w-5"/>, t('portfolio.buyWithDzd'), t('common.dinar'))}
                                    {!eurHiddenHere && renderSourceChoice(() => { setBuyUsdtMode('with_eur'); setEurDzdPrice(portfolioStats.eur.avgBuy.toFixed(2)); }, <WalletIcon className="h-5 w-5"/>, t('portfolio.buyWithEur'), 'EUR')}
                                    {crossSources('USDT').map((source) => (<React.Fragment key={source}>{renderSourceChoice(() => onCrossTrade!('buy', 'USDT', source), <span className="text-base font-extrabold">{tradeCurrency(source).symbol}</span>, crossWords.buyWith(source), crossWords.conversion)}</React.Fragment>))}
                                </div>
                            </FormCard>)}

                        {/* Sell USDT: choose settlement source */}
                        {mode === 'sell_usdt' && !sellUsdtSourceSelected && !editingTx && (<FormCard title={t('transactions.saleSourceQuestion')} description={t('transactions.saleSourceHint')}>
                                <div className="-mx-2 -my-1 divide-y divide-border">
                                    {renderSourceChoice(chooseSellWithDzd, <BanknotesIcon className="h-5 w-5"/>, t('portfolio.sellWithDzd'), t('common.dinar'))}
                                    {/* V13-4: USDT for EUR is a conversion now (no profit until the sale in dinars): the conversion window. */}
                                    {!eurHiddenHere && onCrossTrade && renderSourceChoice(() => onCrossTrade('sell', 'USDT', 'EUR'), <WalletIcon className="h-5 w-5"/>, t('portfolio.sellWithEur'), crossWords.sale)}
                                    {!eurHiddenHere && !onCrossTrade && renderSourceChoice(chooseSellWithEur, <WalletIcon className="h-5 w-5"/>, t('portfolio.sellWithEur'), 'EUR')}
                                    {crossSources('USDT').map((source) => (<React.Fragment key={source}>{renderSourceChoice(() => onCrossTrade!('sell', 'USDT', source), <span className="text-base font-extrabold">{tradeCurrency(source).symbol}</span>, crossWords.sellWith(source), crossWords.sale)}</React.Fragment>))}
                                </div>
                            </FormCard>)}

                        {/* Buy USDT with DZD */}
                        {buyUsdtMode === 'with_dzd' && (<>
                                <FormCard title={t('transactions.stepWhoBuy')}>
                                <ClientLinker {...{ linkedClientId, setLinkedClientId, linkedClientDzdId, setLinkedClientDzdId, openClientModal, clientsDzd, fieldBase, clientPaymentStatus, setClientPaymentStatus }} setClientPaymentStatus={pickBuyStatus} {...clientLinkerErrors}/>
                                </FormCard>
                                {renderAssistant((price) => applyBuyUsdtPrice(price.toFixed(2)), parseAndEvaluate(buyUsdtPrice))}
                                <FormCard title={t('transactions.stepHowMuch')}>
                                <div data-op-quantity=""><MoneyField label={t('transactions.quantity')} value={buyUsdtAmount} onChange={(val) => {
                    setBuyUsdtAmount(val);
                    const qty = parseAndEvaluate(val);
                    const price = parseAndEvaluate(buyUsdtPrice);
                    setIsTotalManual(false);
                    if (qty > 0 && price > 0)
                        setBuyUsdtTotal((qty * price).toFixed(0));
                    else if (qty === 0 || val === '')
                        setBuyUsdtTotal('');
                }} onBlur={() => {
                    const qty = parseAndEvaluate(buyUsdtAmount);
                    if (!isNaN(qty) && qty > 0)
                        setBuyUsdtAmount(qty.toFixed(2));
                }} currency="USDT" error={fieldError('buyUsdtAmount')}/></div>
                                <MoneyField label={t('transactions.buyPrice')} value={buyUsdtPrice} onChange={applyBuyUsdtPrice} currency="DZD" error={fieldError('buyUsdtPrice')}/>
                                <MoneyField label={t('transactions.totalAmount')} value={buyUsdtTotal} onChange={(val) => {
                    setBuyUsdtTotal(val);
                    if (val) {
                        setIsTotalManual(true);
                        const total = parseAndEvaluate(val);
                        const price = parseAndEvaluate(buyUsdtPrice);
                        if (total > 0 && price > 0)
                            setBuyUsdtAmount((total / price).toFixed(2));
                    }
                    else {
                        setIsTotalManual(false);
                        const qty = parseAndEvaluate(buyUsdtAmount);
                        const price = parseAndEvaluate(buyUsdtPrice);
                        if (qty > 0 && price > 0)
                            setBuyUsdtTotal((qty * price).toFixed(0));
                    }
                }} onBlur={() => {
                    const total = parseAndEvaluate(buyUsdtTotal);
                    if (!isNaN(total) && total > 0)
                        setBuyUsdtTotal(Math.round(total).toString());
                }} currency="DZD" onMax={applyClientMaxToBuyTotal} maxDisabled={!hasPrimaryClient || selectedClientTotal <= 0} error={fieldError('buyUsdtTotal')} hint={t('transactions.autoCalc')}/>
                                </FormCard>
                                {renderPendingSwitch('receipt')}
                                {renderStockAvailability()}
                            </>)}

                        {/* Buy USDT with EUR */}
                        {buyUsdtMode === 'with_eur' && (<>
                                <FormCard title={t('transactions.stepAmounts')}>
                                <MoneyField label={t('transactions.quantity')} value={buyEurForUsdtAmount} onChange={setBuyEurForUsdtAmount} currency="EUR" onMax={() => setBuyEurForUsdtAmount(portfolioStats.eur.available.toString())} error={fieldError('buyEurForUsdtAmount')} hint={`${t('portfolio.currentBalanceEur')}: ${portfolioStats.eur.available.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} EUR`}/>
                                <MoneyField label={t('portfolio.rateEurUsdt')} value={eurUsdtRate} onChange={setEurUsdtRate} error={fieldError('eurUsdtRate')} placeholder="Ex: 0.92"/>
                                <MoneyField label={t('portfolio.buyPriceEur')} value={eurDzdPrice} onChange={setEurDzdPrice} currency="DZD" error={fieldError('eurDzdPrice')} hint={t('transactions.basedOnPamEur')} readOnly/>
                                {(() => {
                    const eurQty = parseAndEvaluate(buyEurForUsdtAmount);
                    const eurPrice = parseAndEvaluate(eurDzdPrice);
                    const rate = parseAndEvaluate(eurUsdtRate);
                    const usdtQty = (eurQty > 0 && rate > 0) ? (eurQty / rate) : 0;
                    if (usdtQty <= 0)
                        return null;
                    const totalAfter = portfolioStats.usdt.available + usdtQty;
                    const incomingUnitCostDzd = eurPrice > 0 && rate > 0 ? eurPrice * rate : 0;
                    const projectedPamUsdt = incomingUnitCostDzd > 0
                        ? (Number(portfolioStats.usdt.costBasis || 0) + (usdtQty * incomingUnitCostDzd))
                          / (Number(portfolioStats.usdt.purchasedQty || 0) + usdtQty)
                        : 0;
                    return (<div className="rounded-button border border-success/20 bg-financial-profit-bg p-3">
                                            <div className="flex items-baseline justify-between gap-3">
                                                <span className="text-xs font-semibold text-financial-profit">{t('transactions.quantity')} USDT</span>
                                                <span dir="ltr" className="text-lg font-extrabold text-financial-profit tabular-nums">{formatNumber(usdtQty, { min: 0, max: 2 })}</span>
                                            </div>
                                            <div className="mt-1 flex items-baseline justify-between gap-3 text-xs text-neutral-600">
                                                <span>{t('transactions.newBalance')}</span>
                                                <span dir="ltr" className="font-semibold tabular-nums">{totalAfter.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT</span>
                                            </div>
                                            {projectedPamUsdt > 0 && (
                                                <div className="mt-1 flex items-baseline justify-between gap-3 text-xs text-neutral-600">
                                                    <span>{t('portfolio.currentPam')} USDT</span>
                                                    <span dir="ltr" className="font-semibold tabular-nums">{formatNumber(projectedPamUsdt, { min: 2, max: 2 })} DZD</span>
                                                </div>
                                            )}
                                        </div>);
                })()}
                                </FormCard>
                                {renderPendingSwitch('receipt')}
                                {renderStockAvailability()}
                            </>)}

                        {/* Sell USDT/EUR */}
                        {/* V13-4: EUR, the source first: dinars here, USDT or RMB in the conversion window */}
                        {isChoosingEurSource && (<FormCard title={isBuyMode ? t('transactions.fundingQuestion') : t('transactions.saleSourceQuestion')}>
                                <div className="-mx-2 -my-1 divide-y divide-border">
                                    {renderSourceChoice(() => setEurDzdChosen(true), <BanknotesIcon className="h-5 w-5"/>, isBuyMode ? t('portfolio.buyWithDzd') : t('portfolio.sellWithDzd'), t('common.dinar'))}
                                    {crossSources('EUR').map((source) => (<React.Fragment key={source}>{renderSourceChoice(() => onCrossTrade!(isBuyMode ? 'buy' : 'sell', 'EUR', source), source !== 'USDT' ? <span className="text-base font-extrabold">{tradeCurrency(source).symbol}</span> : <WalletIcon className="h-5 w-5"/>, isBuyMode ? crossWords.buyWith(source) : crossWords.sellWith(source), isBuyMode ? crossWords.conversion : crossWords.sale)}</React.Fragment>))}
                                </div>
                            </FormCard>)}

                        {isSellMode && !isChoosingEurSource && (mode !== 'sell_usdt' || sellUsdtSourceSelected || !!editingTx) && (<>
                                <FormCard title={t('transactions.stepWhoSell')}>
                                <ClientLinker {...{ linkedClientId, setLinkedClientId, linkedClientDzdId, setLinkedClientDzdId, openClientModal, clientsDzd, fieldBase, clientPaymentStatus, setClientPaymentStatus }} setLinkedClientId={pickSaleClient} setClientPaymentStatus={pickSaleStatus} allowBaridiDzdLink hidePaymentStatus={isUsdtSellSettledInEur} hideLinkedDzdClient={isUsdtSellSettledInEur} {...clientLinkerErrors}/>
                                {!isUsdtSellSettledInEur && clientPaymentStatus === 'credit' && renderCreditDueDateField(true)}
                                </FormCard>
                                {!isUsdtSellSettledInEur && renderAssistant(applySellPriceFromAssistant, parseAndEvaluate(sellPrice))}
                                <FormCard title={t('transactions.stepHowMuch')}>
                                {/* V28-8: the receiving currency only when the sale is settled in EUR: « sell for dinars » already said DZD */}
                                {mode === 'sell_usdt' && !eurHiddenHere && isUsdtSellSettledInEur && (<div>
                                        <p className="mb-1.5 text-sm font-medium text-neutral-700">{t('transactions.settlementCurrency')}</p>
                                        <SegmentedControl size="md" ariaLabel={t('transactions.settlementCurrency') as string} value={sellSettlementCurrency === 'EUR' ? 'EUR' : 'DZD'} onChange={(currency) => (currency === 'EUR' ? chooseSellWithEur() : chooseSellWithDzd())} options={[
                                            { id: 'DZD', label: 'DZD', tone: 'primary' },
                                            { id: 'EUR', label: 'EUR', tone: 'primary' },
                                        ]}/>
                                    </div>)}

                                {isUsdtSellSettledInEur ? (<>
                                    {renderSellTotalField()}
                                    {renderSellPriceField()}
                                    {renderSellQuantityField()}
                                    {renderReadonlyEurRateField()}
                                </>) : (<>
                                    <div data-op-quantity="">{renderSellQuantityField()}</div>
                                    {renderSellPriceField()}
                                    {/* V28-8: the price field first, the suggested prices under it */}
                                    {activeSmartPricing && (
                                    <SmartPricePanel
                                        smartPricing={activeSmartPricing}
                                        currency={activeCurrency as 'USDT' | 'EUR'}
                                        clientId={linkedClientId || 'none'}
                                        quantity={parseAndEvaluate(sellAmount)}
                                        payment={(clientPaymentStatus || 'cash') as 'cash' | 'baridi' | 'credit'}
                                        creditDueDate={creditDueDate}
                                        available={activeStats.available}
                                        currentPrice={parseAndEvaluate(sellPrice)}
                                        isEditing={!!editingTx}
                                        onApplyPrice={applySellPriceFromAssistant}
                                        smartQuoteRef={smartQuoteRef}
                                    />
                                )}
                                    {renderSellTotalField()}
                                </>)}
                                </FormCard>
                                {renderPendingSwitch('delivery')}
                            </>)}

                        {/* Buy EUR */}
                        {mode === 'buy_eur' && !isChoosingEurSource && (<>
                                <FormCard title={t('transactions.stepWhoBuy')}>
                                <ClientLinker {...{ linkedClientId, setLinkedClientId, linkedClientDzdId, setLinkedClientDzdId, openClientModal, clientsDzd, fieldBase, clientPaymentStatus, setClientPaymentStatus }} setClientPaymentStatus={pickBuyStatus} {...clientLinkerErrors}/>
                                {clientPaymentStatus === 'credit' && renderCreditDueDateField(false)}
                                </FormCard>
                                {renderAssistant((price) => applyBuyEurPrice(price.toFixed(2)), parseAndEvaluate(buyEurPrice))}
                                <FormCard title={t('transactions.stepHowMuch')}>
                                <div data-op-quantity=""><MoneyField label={t('transactions.quantity')} value={buyEurAmount} onChange={(val) => {
                    setBuyEurAmount(val);
                    const qty = parseAndEvaluate(val);
                    const price = parseAndEvaluate(buyEurPrice);
                    setIsTotalManual(false);
                    if (qty > 0 && price > 0)
                        setBuyEurTotal((qty * price).toFixed(0));
                    else if (qty === 0 || val === '')
                        setBuyEurTotal('');
                }} currency="EUR" error={fieldError('buyEurAmount')}/></div>
                                <MoneyField label={t('portfolio.buyPriceEur')} value={buyEurPrice} onChange={applyBuyEurPrice} currency="DZD" error={fieldError('buyEurPrice')} hint={t('transactions.basedOnPamEur')}/>
                                <MoneyField label={t('transactions.totalAmount')} value={buyEurTotal} onChange={(val) => {
                    setBuyEurTotal(val);
                    if (val) {
                        setIsTotalManual(true);
                        const total = parseAndEvaluate(val);
                        const price = parseAndEvaluate(buyEurPrice);
                        if (total > 0 && price > 0)
                            setBuyEurAmount((total / price).toFixed(2));
                    }
                    else {
                        setIsTotalManual(false);
                        const qty = parseAndEvaluate(buyEurAmount);
                        const price = parseAndEvaluate(buyEurPrice);
                        if (qty > 0 && price > 0)
                            setBuyEurTotal((qty * price).toFixed(0));
                    }
                }} onBlur={() => {
                    const total = parseAndEvaluate(buyEurTotal);
                    if (!isNaN(total) && total > 0)
                        setBuyEurTotal(Math.round(total).toString());
                }} currency="DZD" error={fieldError('buyEurTotal')} hint={t('transactions.autoCalc')}/>
                                </FormCard>
                            </>)}

                        {/* Notes (optional). The tags input is gone (V11-1): the tags already on operations stay. */}
                        {!isChoosingSource && !notesOpen && !notes && (<button type="button" onClick={() => setNotesOpen(true)} className="flex min-h-11 w-full items-center gap-2 rounded-card border border-dashed border-border-strong bg-surface px-4 text-sm font-semibold text-neutral-600 hover:bg-neutral-50">
                            <span aria-hidden="true" className="text-base leading-none">+</span>{t('common.notesOptional') as string}
                        </button>)}
                        {!isChoosingSource && (notesOpen || !!notes) && (<FormCard>
                            <Textarea
                                label={t('common.notesOptional') as string}
                                value={notes ?? ''}
                                onChange={(e) => setNotes?.(e.target.value)}
                                rows={2}
                                placeholder={t('transactions.notesPlaceholder') as string}
                                className="resize-none text-sm"
                            />
                        </FormCard>)}
                    </>)}
            </ModalContent>

            {!isChoosingSource && (<OperationFooter stats={footerStats} channel={channelStrip} reason={saveBlockedReason} reasonTone={entryToFix ? 'fix' : 'missing'}>
                    <Button onClick={closeForm} variant="outline">
                        {t('common.cancel')}
                    </Button>
                    <Button onClick={mode?.startsWith('buy') ? handleBuy : handleSell} disabled={!formValidation.isValid} loading={isSaving} title={saveBlockedReason}>
                        {isSaving ? t('common.processing') : t('transactions.confirm')}
                    </Button>
                </OperationFooter>)}
        </Modal>
        <ConfirmDialog
            isOpen={!!pendingCreditRisk}
            onClose={cancelCreditRisk}
            onConfirm={confirmCreditRisk}
            title={t('smartPricing.creditRiskTitle')}
            description={pendingCreditRisk ? `${t('smartPricing.creditRiskDescription')} ${t('smartPricing.projectedDebt')}: ${formatNumber(pendingCreditRisk.creditRisk.projectedDebt, { min: 0, max: 0 })} DZD · ${t('smartPricing.creditLimit')}: ${formatNumber(pendingCreditRisk.creditRisk.creditLimit, { min: 0, max: 0 })} DZD · ${t('smartPricing.overdueDays')}: ${pendingCreditRisk.creditRisk.oldestOverdueDays}` : ''}
            confirmLabel={t('smartPricing.creditRiskConfirm')}
            cancelLabel={t('common.cancel')}
            variant="warning"
            loading={isSaving}
        />
    </>);
}
