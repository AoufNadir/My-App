import { CASH_ACCOUNT_IDS, CUSTOM_CASH_ACCOUNTS, SHOWN_CUSTOM_CASH_ACCOUNTS, isAccountShown, adjustmentAssetForWallet, cashAccount, cashBalanceOf, cashWalletOfAsset, walletOfStatus } from '../../accounts/cashAccounts';
import { isTradeCurrency, TRADE_CURRENCY_CODES, liveRecord } from '../../currency/tradeCurrencies';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, ModalContent, ModalHeader, ModalTitle } from '../ui/Modal';
import { Label } from '../ui/Label';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { NumberInput } from '../ui/NumberInput';
import { FormCard } from '../ui/FormCard';
import { OperationFooter, type OperationFooterStat } from '../ui/OperationFooter';
import { ChannelStrip } from '../ui/ChannelStrip';
import { SegmentedControl } from '../ui/SegmentedControl';
import { SearchableSelect } from '../ui/SearchableSelect';
import { AdjustmentReasonPicker } from './AdjustmentReasonPicker';
import { WalletPicker, type PickerWallet } from '../ui/WalletPicker';
const ASSET_TO_WALLET: Record<string, PickerWallet> = liveRecord<PickerWallet>(() => ({ 'DZD-Caisse': 'Caisse', 'DZD-Baridi': 'BaridiMob', ...Object.fromEntries(CUSTOM_CASH_ACCOUNTS.map((a) => [adjustmentAssetForWallet(a.id), a.id])), ...Object.fromEntries(TRADE_CURRENCY_CODES.map((code) => [code, code])) }));
const WALLET_TO_ASSET: Partial<Record<PickerWallet, string>> = liveRecord<string>(() => ({ Caisse: 'DZD-Caisse', BaridiMob: 'DZD-Baridi', ...Object.fromEntries(CUSTOM_CASH_ACCOUNTS.map((a) => [a.id, adjustmentAssetForWallet(a.id)])), ...Object.fromEntries(TRADE_CURRENCY_CODES.map((code) => [code, code])) }));
import { ArrowDownIcon } from '../icons/ArrowDownIcon';
import { BanknotesIcon } from '../icons/BanknotesIcon';
import { WalletIcon } from '../icons/WalletIcon';
import { TransactionPreviewCard, type PreviewRow } from '../ui/TransactionPreviewCard';
import { MoneyField } from '../ui/MoneyField';
import { Textarea } from '../ui/Textarea';
import { parseAndEvaluate } from '../../utils';
import { formatMoney } from '../../pages/shared/pageFormat';
import { normalizeLedgerLabel } from '../../utils/financialUx';
import { selectableClients } from '../../utils/clientRegistry';
import { settlementChannel } from '../../utils/channelSummary';
import { usualChannelDiffers, usualChannelOf } from '../../utils/usualChannel';
import { adjustmentAssetOf, adjustmentReasonBlock, isAdjustmentReasonAllowed, type AdjustmentReason } from '../../utils/movementReason';
type MainClientOperationsDialogsProps = Record<string, any>;
const normalizeCardName = (value: string) => value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const formatCardValue = (value: number) => Number(value.toFixed(2)).toString();
type TranslateFn = (key: string) => unknown;
const getDisplayLabel = (t: TranslateFn | undefined, key: string, fallback: string) => {
    const value = t?.(key);
    return typeof value === 'string' && value !== key ? value : fallback;
};
const formatMessage = (t: TranslateFn | undefined, key: string, fallback: string, values: Record<string, string | number> = {}) => Object.entries(values)
    .reduce((message, [name, value]) => message.split(`{${name}}`).join(String(value)), getDisplayLabel(t, key, fallback));
const resolveAdjustmentAutoPrice = (asset: string, treasuryCards: Array<{
    name?: string;
    value?: number;
}>, portfolioStats: any, t?: TranslateFn) => {
    if (!isTradeCurrency(asset)) {
        return { value: '', sourceLabel: '', sourceType: 'none' as const };
    }
    const currency = asset;
    const pamLabel = getDisplayLabel(t, 'portfolio.currentPam', 'PAM');
    const cardCandidates = [
        `pma ${currency.toLowerCase()}`,
        `pam ${currency.toLowerCase()}`,
        `${currency.toLowerCase()} pma`,
        `${currency.toLowerCase()} pam`
    ];
    const matchedCard = (treasuryCards || []).find((card) => {
        const normalizedName = normalizeCardName(card?.name || '');
        return cardCandidates.some((candidate) => normalizedName === candidate || normalizedName.includes(candidate));
    });
    const rawCardValue = Number(matchedCard?.value || 0);
    if (rawCardValue > 0) {
        return {
            value: formatCardValue(rawCardValue),
            sourceLabel: (matchedCard?.name || `${pamLabel} ${currency}`).replace(/\bpma\b/gi, 'PAM'),
            sourceType: 'card' as const
        };
    }
    const fallbackValue = Number(currency === 'USDT'
        ? (portfolioStats?.usdt?.avgBuy || 0)
        : (portfolioStats?.eur?.avgBuy || 0));
    if (fallbackValue > 0) {
        return {
            value: formatCardValue(fallbackValue),
            sourceLabel: `${pamLabel} ${currency} — ${getDisplayLabel(t, 'nav.portfolio', 'portefeuille')}`,
            sourceType: 'portfolio' as const
        };
    }
    return {
        value: '',
        sourceLabel: getDisplayLabel(t, 'transactions.pamCardMissing', 'Carte PAM {currency} introuvable').replace('{currency}', currency),
        sourceType: 'missing' as const
    };
};
const adjustmentAssetOptions = [
    { value: 'DZD-Caisse', label: 'DZD - Caisse', labelKey: 'transactions.assetDzdCaisse' },
    { value: 'DZD-Baridi', label: 'DZD - Baridi', labelKey: 'transactions.assetDzdBaridi' },
    ...TRADE_CURRENCY_CODES.map((code) => ({ value: code, label: code, labelKey: '' })),
];
type AdjustmentAssetOption = typeof adjustmentAssetOptions[number];
const assetOptionLabel = (option: AdjustmentAssetOption, t?: TranslateFn) => (option.labelKey ? getDisplayLabel(t, option.labelKey, option.label) : option.label);
const getAdjustmentAssetLabel = (asset: string, t?: TranslateFn) => {
    const option = adjustmentAssetOptions.find((item) => item.value === asset);
    return option ? assetOptionLabel(option, t) : asset;
};
function AdjustmentAssetDropdown({ value, options, onChange, t }: {
    value: string;
    options: readonly AdjustmentAssetOption[];
    onChange: (value: AdjustmentAssetOption['value']) => void;
    t?: TranslateFn;
}) {
    const [isOpen, setIsOpen] = useState(false);
    const ref = useRef<HTMLDivElement | null>(null);
    const selected = options.find((option) => option.value === value) || options[0];
    useEffect(() => {
        if (!isOpen)
            return;
        const handlePointerDown = (event: PointerEvent) => {
            if (!ref.current?.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setIsOpen(false);
            }
        };
        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen]);
    return (<div ref={ref} className="relative">
        <button type="button" onClick={() => setIsOpen((open) => !open)} className="flex min-h-input w-full items-center justify-between rounded-button border border-border-strong bg-surface px-3 py-2 text-start text-sm font-semibold text-neutral-900 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1" aria-haspopup="listbox" aria-expanded={isOpen}>
            <span>{assetOptionLabel(selected, t)}</span>
            <ArrowDownIcon className={`h-4 w-4 text-neutral-500 transition-transform ${isOpen ? 'rotate-180' : ''}`}/>
        </button>
        {isOpen && (<div className="absolute z-40 mt-2 w-full overflow-hidden rounded-card border border-border bg-surface shadow-dialog">
            <div role="listbox" aria-label={getDisplayLabel(t, 'transactions.assetType', "Type d'Actif")} className="py-1">
                {options.map((option) => {
            const isSelected = option.value === value;
            return (<button key={option.value} type="button" role="option" aria-selected={isSelected} onClick={() => {
                    onChange(option.value);
                    setIsOpen(false);
                }} className={`flex min-h-touch w-full items-center justify-between px-4 py-3 text-start text-sm font-semibold transition-colors ${isSelected
                    ? 'bg-primary/10 text-primary'
                    : 'text-neutral-800 hover:bg-neutral-100'}`}>
                        <span>{assetOptionLabel(option, t)}</span>
                        {isSelected && <span className="h-2 w-2 rounded-full bg-primary"/>}
                    </button>);
        })}
            </div>
        </div>)}
    </div>);
}
const formatDisplayMetric = (value: number, digits = 2) => new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits
}).format(Number.isFinite(value) ? value : 0);
function MainClientOperationsDialogsComponent({ isClientTxModalOpen, setIsClientTxModalOpen, editingClientTx, t, clientTxType, setClientTxType, fieldBase, clientTxUsdtAmount, setClientTxUsdtAmount, clientTxSellPrice, setClientTxSellPrice, clientTxEurAmount, setClientTxEurAmount, clientTxEurPrice, setClientTxEurPrice, clientTxAmount, setClientTxAmount, clientTxNotes, setClientTxNotes, clientTxPaymentStatus = 'cash', setClientTxPaymentStatus, clientTxLinkedClientId, clientTxReceiverClientId = 'none', setClientTxReceiverClientId, handleSaveClientTx, selectedClientId, isAdjustmentModalOpen, setIsAdjustmentModalOpen, editingTreasuryTx, adjustmentTab, setAdjustmentTab, adjustmentTabChosen = false, setAdjustmentTabChosen, adjustmentAssetChosen = false, setAdjustmentAssetChosen, adjustmentAsset, setAdjustmentAsset, adjustmentAmount, setAdjustmentAmount, adjustmentClientId, adjustmentReason = '', setAdjustmentReason, onAdjustmentRedirect, clientBalances, portfolioStats, treasuryStats, clientsDzd, getClientFullName, setAdjustmentClientId, adjustmentPrice, setAdjustmentPrice, adjustmentNote, setAdjustmentNote, treasuryCards, handleGlobalAdjustment, isSaving, showEur = true, showRmb = true }: MainClientOperationsDialogsProps) {
    const lastAutoPriceRef = useRef('');
    const normalizedClientTxType = normalizeLedgerLabel(clientTxType || '');
    const isClientSettlementTx = normalizedClientTxType === 'Règlement Reçu' || normalizedClientTxType === 'Paiement Effectué';
    const isClientPaymentReceived = normalizedClientTxType === 'Règlement Reçu';
    const isClientPaymentMade = normalizedClientTxType === 'Paiement Effectué';
    // V15-2c: cash, baridi or another dinar account's id ('' while none is chosen)
    const settlementPaymentStatus: string = clientTxPaymentStatus && clientTxPaymentStatus !== 'credit' ? clientTxPaymentStatus : '';
    const clientSettlementWalletLabel = String(settlementPaymentStatus === 'baridi' ? t('transactions.baridi') : settlementPaymentStatus === 'cash' || !settlementPaymentStatus ? t('transactions.cash') : cashAccount(settlementPaymentStatus).name);
    const clientSettlementHint = !settlementPaymentStatus ? String(t('transactions.walletChoose')) : String(isClientPaymentReceived ? t('transactions.clientTreasuryAddHint') : t('transactions.clientTreasuryRetraitHint'))
        .replace('{wallet}', clientSettlementWalletLabel);
    const parsedClientTxAmount = parseAndEvaluate(clientTxAmount);
    const clientTxTargetClientId = clientTxLinkedClientId && clientTxLinkedClientId !== 'none'
        ? clientTxLinkedClientId
        : selectedClientId;
    const receiverClientOptions = useMemo(() => selectableClients(clientsDzd || [], [clientTxReceiverClientId])
        .filter((client: any) => client.id !== clientTxTargetClientId)
        .map((client: any) => ({ value: client.id, label: getClientFullName(client) })), [clientsDzd, clientTxTargetClientId, clientTxReceiverClientId, getClientFullName]);
    const receiverClient = (clientsDzd || []).find((client: any) => client.id === clientTxReceiverClientId) || null;
    const canUseReceiverClient = !editingClientTx && isClientSettlementTx;
    const hasReceiverClient = canUseReceiverClient && clientTxReceiverClientId !== 'none' && Boolean(receiverClient);
    const receiverClientName = receiverClient ? getClientFullName(receiverClient) : '';
    const clientTxMaxAmount = Math.abs(Number(clientBalances?.get?.(clientTxTargetClientId) || 0));
    const clientTxMaxDisabled = !isClientSettlementTx || clientTxMaxAmount <= 0.005;
    // V15-2c: the balance of the chosen account itself. (It compared the translated label with « Caisse »: in Arabic
    // the label is « الصندوق », so a payment from the Caisse was checked against BaridiMob.)
    const clientSettlementWalletBalance = cashBalanceOf(treasuryStats, walletOfStatus(settlementPaymentStatus || 'cash'));
    const clientSettlementWalletInsufficient = (isClientSettlementTx
        && !editingClientTx
        && !isClientPaymentReceived
        && !hasReceiverClient
        && Number.isFinite(parsedClientTxAmount)
        && Math.abs(parsedClientTxAmount) > clientSettlementWalletBalance + 0.01);
    const adjustmentAuto = useMemo(() => resolveAdjustmentAutoPrice(adjustmentAsset, treasuryCards || [], portfolioStats, t), [adjustmentAsset, treasuryCards, portfolioStats, t]);
    // V7-2: a reason that the new wallet or direction does not offer is dropped (and its client with it).
    const dropReasonNotOffered = (asset: string, tab: 'add' | 'subtract') => {
        if (adjustmentReason && !isAdjustmentReasonAllowed(asset, tab, adjustmentReason)) {
            if (adjustmentReason === 'client')
                setAdjustmentClientId('');
            setAdjustmentReason?.('');
        }
    };
    const handleAdjustmentTabChange = (tab: 'add' | 'subtract') => {
        setAdjustmentTab(tab);
        setAdjustmentTabChosen?.(true);
        dropReasonNotOffered(adjustmentAsset, tab);
    };
    const handleAdjustmentReasonChange = (reason: AdjustmentReason) => {
        if (reason !== 'client')
            setAdjustmentClientId('');
        setAdjustmentReason?.(reason);
    };
    const handleAdjustmentAssetChange = (value: string) => {
        setAdjustmentAsset(value);
        setAdjustmentAssetChosen?.(true);
        dropReasonNotOffered(value, adjustmentTab);
        if (editingTreasuryTx)
            return;
        const nextAuto = resolveAdjustmentAutoPrice(value, treasuryCards || [], portfolioStats, t);
        setAdjustmentPrice(nextAuto.value);
        lastAutoPriceRef.current = nextAuto.value;
    };
    useEffect(() => {
        if (isClientTxModalOpen && isClientSettlementTx && clientTxPaymentStatus === 'credit') {
            setClientTxPaymentStatus?.('cash');
        }
    }, [isClientTxModalOpen, isClientSettlementTx, clientTxPaymentStatus, setClientTxPaymentStatus]);
    useEffect(() => {
        if (!isClientTxModalOpen || !setClientTxReceiverClientId)
            return;
        if (!isClientSettlementTx && clientTxReceiverClientId !== 'none') {
            setClientTxReceiverClientId('none');
            return;
        }
        if (clientTxReceiverClientId !== 'none' && clientTxReceiverClientId === clientTxTargetClientId) {
            setClientTxReceiverClientId('none');
        }
    }, [isClientTxModalOpen, isClientSettlementTx, clientTxReceiverClientId, clientTxTargetClientId, setClientTxReceiverClientId]);
    useEffect(() => {
        if (!isAdjustmentModalOpen || editingTreasuryTx)
            return;
        if (!isTradeCurrency(adjustmentAsset)) {
            if (adjustmentPrice === lastAutoPriceRef.current && adjustmentPrice !== '') {
                setAdjustmentPrice('');
            }
            lastAutoPriceRef.current = '';
            return;
        }
        if (!adjustmentPrice || adjustmentPrice === lastAutoPriceRef.current) {
            if (adjustmentPrice !== adjustmentAuto.value) {
                setAdjustmentPrice(adjustmentAuto.value);
            }
        }
        lastAutoPriceRef.current = adjustmentAuto.value;
    }, [isAdjustmentModalOpen, editingTreasuryTx, adjustmentAsset, adjustmentAuto.value, adjustmentPrice, setAdjustmentPrice]);
    const isCryptoAdjustment = isTradeCurrency(adjustmentAsset);
    const isDzdAdjustment = adjustmentAsset === 'DZD-Caisse' || adjustmentAsset === 'DZD-Baridi';
    const selectedAssetLabel = getAdjustmentAssetLabel(adjustmentAsset, t);
    // V7-2: only the « client » reason carries a client.
    const reasonClientId = isDzdAdjustment && adjustmentReason === 'client' ? adjustmentClientId : '';
    const reasonBlock = isAdjustmentReasonAllowed(adjustmentAsset, adjustmentTab, adjustmentReason)
        ? adjustmentReasonBlock({ reason: adjustmentReason, clientId: reasonClientId, note: adjustmentNote ?? '' })
        : 'reason';
    const selectedClient = (clientsDzd || []).find((client: any) => client.id === reasonClientId);
    const selectedClientName = selectedClient ? getClientFullName(selectedClient) : getDisplayLabel(t, 'transactions.noClient', 'Aucun client');
    const linkedClientBalance = Number(clientBalances?.get?.(reasonClientId) || 0);
    // V14-4: any currency of the list reads its own balance (portfolioStats under its lower-case code).
    const currencyBalance = isTradeCurrency(adjustmentAsset) ? Number(portfolioStats?.[adjustmentAsset.toLowerCase()]?.available || 0) : 0;
    const adjustedCashWallet = cashWalletOfAsset(adjustmentAsset); // V15-2c: any dinar account
    const selectedAssetMax = Number(adjustedCashWallet ? cashBalanceOf(treasuryStats, adjustedCashWallet) : currencyBalance);
    const availableAssetBalance = currencyBalance;
    const parsedAdjustmentAmount = Number.parseFloat(adjustmentAmount || '0');
    const exceedsAvailableBalance = adjustmentTab === 'subtract' && (isTradeCurrency(adjustmentAsset)
        ? parsedAdjustmentAmount > currencyBalance
        : adjustedCashWallet
            ? parsedAdjustmentAmount > cashBalanceOf(treasuryStats, adjustedCashWallet)
            : false);
    const adjustmentReady = adjustmentTabChosen && adjustmentAssetChosen;
    const isConfirmDisabled = (isSaving ||
        !adjustmentReady ||
        reasonBlock !== null ||
        !adjustmentAmount ||
        parsedAdjustmentAmount <= 0 ||
        exceedsAvailableBalance);
    const linkedClientMax = isDzdAdjustment
        ? (adjustmentTab === 'add'
            ? Math.max(0, -linkedClientBalance)
            : Math.max(0, linkedClientBalance))
        : 0;
    const usesClientMax = isDzdAdjustment && !!reasonClientId;
    const usesAssetMax = !usesClientMax && !(adjustmentTab === 'add' && isDzdAdjustment);
    const maxValue = usesClientMax ? linkedClientMax : (usesAssetMax ? selectedAssetMax : 0);
    const maxDisabled = maxValue <= 0;
    const maxButtonTitle = maxDisabled
        ? (usesClientMax
            ? (adjustmentTab === 'add'
                ? getDisplayLabel(t, 'transactions.noClientDebtToSettle', 'Aucune dette client à régler')
                : getDisplayLabel(t, 'transactions.noClientCreditToRefund', 'Aucun solde en faveur du client à rembourser'))
            : (adjustmentTab === 'add' && isDzdAdjustment
                ? getDisplayLabel(t, 'transactions.selectClientFirst', 'Sélectionnez un client')
                : getDisplayLabel(t, 'transactions.noMaximumAvailable', 'Aucune valeur maximale disponible')))
        : getDisplayLabel(t, 'transactions.useMaximumValue', 'Utiliser la valeur maximale');
    const amountHint = usesClientMax
        ? (linkedClientMax > 0
            ? formatMessage(t, 'transactions.maxClientBalance', 'Maximum applicable au client : {amount} DZD.', { amount: formatDisplayMetric(linkedClientMax) })
            : (adjustmentTab === 'add'
                ? getDisplayLabel(t, 'transactions.noClientDebtToSettle', 'Aucune dette client à régler')
                : getDisplayLabel(t, 'transactions.noClientCreditToRefund', 'Aucun solde en faveur du client à rembourser')))
        : adjustmentTab === 'add' && isDzdAdjustment
            // Money entering a wallet has no maximum, except what a chosen client still owes.
            ? (adjustmentReason === 'client' ? getDisplayLabel(t, 'transactions.maxAfterClientSelection', 'Maximum disponible après sélection du client.') : undefined)
            : formatMessage(t, 'transactions.maxAssetBalance', 'Maximum selon {asset} : {amount} {currency}.', {
                asset: selectedAssetLabel,
                amount: formatDisplayMetric(selectedAssetMax),
                currency: isCryptoAdjustment ? adjustmentAsset : 'DZD'
            });
    const confirmHelperText = isSaving
        ? getDisplayLabel(t, 'common.processing', 'Traitement...')
        : !adjustmentTabChosen
            ? getDisplayLabel(t, 'transactions.adjustmentChooseDirection', 'Choisissez : argent entré ou argent sorti.')
        : !adjustmentAssetChosen
            ? getDisplayLabel(t, 'transactions.adjustmentChooseWallet', 'Choisissez le portefeuille.')
        : reasonBlock
            ? getDisplayLabel(t, `movementReason.blocked.${reasonBlock}`, 'Choisissez la raison du mouvement.')
            : !adjustmentAmount || parsedAdjustmentAmount <= 0
            ? getDisplayLabel(t, 'transactions.enterValidAmount', 'Saisissez un montant valide.')
            : exceedsAvailableBalance
                ? formatMessage(t, 'transactions.amountExceedsAssetBalance', 'Le montant dépasse le solde {asset}.', { asset: adjustmentAsset })
                : adjustmentTab === 'add'
                    ? getDisplayLabel(t, 'transactions.balanceWillBeAdded', 'Le solde sera ajouté.')
                    : getDisplayLabel(t, 'transactions.balanceWillBeRemoved', 'Le solde sera retiré.');
    const amountErrorText = !adjustmentAmount || parsedAdjustmentAmount <= 0
        ? getDisplayLabel(t, 'common.invalidAmount', 'Montant invalide')
        : exceedsAvailableBalance
            ? formatMessage(t, 'transactions.insufficientAssetBalance', 'Solde {asset} insuffisant', { asset: selectedAssetLabel })
            : '';
    // Save rule of the client operation window, unchanged; also used below to say why Save is off.
    const isVenteUsdt = normalizedClientTxType === 'Vente USDT';
    const isAchatEur = normalizedClientTxType === 'Achat EUR';
    const qtyVal = isVenteUsdt
        ? parseAndEvaluate(clientTxUsdtAmount)
        : isAchatEur
            ? parseAndEvaluate(clientTxEurAmount)
            : 0;
    const priceVal = isVenteUsdt
        ? parseAndEvaluate(clientTxSellPrice)
        : isAchatEur
            ? parseAndEvaluate(clientTxEurPrice)
            : 0;
    const amtVal = parseAndEvaluate(clientTxAmount);
    const exceedsUsdt = isVenteUsdt && qtyVal > (portfolioStats?.usdt?.available || 0);
    const isClientTxInvalid = (isVenteUsdt || isAchatEur)
        ? (qtyVal <= 0 || priceVal <= 0 || exceedsUsdt)
        : (!Number.isFinite(amtVal) || amtVal === 0 || (isClientSettlementTx && amtVal <= 0) || clientSettlementWalletInsufficient);
    const isClientTxDisabled = isSaving || isClientTxInvalid;
    // Display only from here: the reason next to the button, the amount kept at the bottom.
    const insufficientUsdtText = formatMessage(t, 'transactions.insufficientAssetBalance', 'Solde {asset} insuffisant', { asset: 'USDT' });
    const insufficientWalletText = formatMessage(t, 'transactions.insufficientAssetBalance', 'Solde {asset} insuffisant', { asset: clientSettlementWalletLabel });
    const clientTxTyped = (isVenteUsdt || isAchatEur) ? Boolean(qtyVal > 0 || priceVal > 0) : clientTxAmount !== '' && clientTxAmount !== undefined;
    const clientTxBlockedReason = isSaving || !isClientTxInvalid
        ? undefined
        : (isVenteUsdt || isAchatEur)
            ? (exceedsUsdt ? insufficientUsdtText : qtyVal <= 0 ? getDisplayLabel(t, 'formErrors.quantityRequired', 'Quantité requise') : getDisplayLabel(t, 'formErrors.priceRequired', 'Prix requis'))
            : clientSettlementWalletInsufficient
                ? insufficientWalletText
                : (!Number.isFinite(amtVal) || amtVal === 0)
                    ? getDisplayLabel(t, 'transactions.enterValidAmount', 'Saisissez un montant valide.')
                    : getDisplayLabel(t, 'transactions.enterPositiveSettlementAmount', 'Entrez un montant positif.');
    const clientTxStats: OperationFooterStat[] = [];
    if ((isVenteUsdt || isAchatEur) && qtyVal > 0 && priceVal > 0)
        clientTxStats.push({ label: t('transactions.totalAmount'), value: formatMoney(qtyVal * priceVal, 'DZD') });
    else if (!isVenteUsdt && !isAchatEur && Number.isFinite(amtVal) && amtVal !== 0)
        clientTxStats.push({ label: t('transactions.clientBalanceImpact'), value: formatMoney(Math.abs(amtVal), 'DZD') });
    // V5-4: where a payment from or to a client is recorded, in the colour of the channel. Only for a
    // payment (not a sale or a purchase made from the client page), and only a payment received can
    // warn about the client's usual channel.
    const settlementSummary = isClientSettlementTx && Number.isFinite(amtVal) && settlementPaymentStatus
        ? settlementChannel({ received: isClientPaymentReceived, status: settlementPaymentStatus, receiverClientId: hasReceiverClient ? clientTxReceiverClientId : undefined, amount: Math.abs(amtVal) })
        : null;
    const settlementTargetClient = (clientsDzd || []).find((client: any) => client.id === clientTxTargetClientId) || null;
    const settlementStrip = settlementSummary
        ? (<ChannelStrip summary={settlementSummary} operation="settlement" t={t} clientName={receiverClientName || undefined} amountLabel={formatMoney(Math.abs(amtVal), 'DZD')} usualDiffers={isClientPaymentReceived ? usualChannelDiffers(usualChannelOf(settlementTargetClient), settlementSummary.kind) : null}/>)
        : undefined;
    const adjustmentTyped = !!adjustmentAmount;
    // What the chosen client's balance becomes, said before Save. Not for an edit: his balance already holds the old effect.
    const adjustmentClientBalanceHint = selectedClient && !editingTreasuryTx && Number.isFinite(parsedAdjustmentAmount) && parsedAdjustmentAmount > 0
        ? formatMessage(t, 'movementReason.clientBalance', 'Solde du client : {before} avant, {after} après', {
            before: `\u2066${formatMoney(linkedClientBalance, 'DZD')}\u2069`,
            after: `\u2066${formatMoney(linkedClientBalance + (adjustmentTab === 'add' ? 1 : -1) * parsedAdjustmentAmount, 'DZD')}\u2069`,
        })
        : '';
    const adjustmentBlockedReason = isConfirmDisabled && !isSaving ? confirmHelperText : undefined;
    const adjustmentStats: OperationFooterStat[] = [];
    if (Number.isFinite(parsedAdjustmentAmount) && parsedAdjustmentAmount > 0) {
        adjustmentStats.push({ label: isCryptoAdjustment ? t('transactions.quantity') : t('transactions.amount'), value: formatMoney(parsedAdjustmentAmount, isCryptoAdjustment ? (adjustmentAsset as 'USDT' | 'EUR') : 'DZD'), tone: adjustmentTab === 'add' ? 'profit' : 'loss' });
        const adjustmentPriceValue = parseAndEvaluate(adjustmentPrice);
        if (isCryptoAdjustment && adjustmentPriceValue > 0)
            adjustmentStats.push({ label: t('transactions.equivalentDzd'), value: formatMoney(parsedAdjustmentAmount * adjustmentPriceValue, 'DZD') });
    }
    return (<>
            <Modal isOpen={isClientTxModalOpen} onClose={() => setIsClientTxModalOpen(false)} className="max-w-lg bg-surface">
                <ModalHeader onClose={() => setIsClientTxModalOpen(false)}>
                    <ModalTitle className="text-base sm:text-lg">{editingClientTx ? t('transactions.editOperation') : t('transactions.newOperation')}</ModalTitle>
                </ModalHeader>
                <ModalContent className="space-y-3 bg-app-bg px-4 py-4 sm:px-5">
                    {isClientSettlementTx && (<FormCard>
                        {!editingClientTx && (<div>
                                <Label>{t('transactions.operationType')}</Label>
                                <SegmentedControl size="md" ariaLabel={t('transactions.operationType') as string} value={normalizedClientTxType} onChange={(type) => setClientTxType(type as any)} options={[
                                    { id: 'Règlement Reçu', label: t('transactions.paymentReceived'), tone: 'profit' },
                                    { id: 'Paiement Effectué', label: t('transactions.paymentMade'), tone: 'loss' },
                                ]}/>
                            </div>)}

                        <div>
                            <div className="mb-1.5 flex items-center justify-between gap-3">
                                <p className="text-sm font-semibold leading-snug text-neutral-700">{t('transactions.settlementMethod')}</p>
                                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${isClientPaymentReceived ? 'bg-financial-profit-bg text-financial-profit' : 'bg-financial-loss-bg text-financial-loss'}`}>
                                    {isClientPaymentReceived ? t('transactions.add') : t('transactions.withdraw')}
                                </span>
                            </div>
                            <SegmentedControl size="md" ariaLabel={t('transactions.settlementMethod') as string} value={settlementPaymentStatus} onChange={(value) => setClientTxPaymentStatus?.(value)} options={[
                                { id: 'cash', label: <><WalletIcon aria-hidden="true" className="h-4 w-4 shrink-0"/>{t('transactions.cash')}</>, tone: 'profit' as const },
                                { id: 'baridi', label: <><BanknotesIcon aria-hidden="true" className="h-4 w-4 shrink-0"/>{t('transactions.baridi')}</>, tone: 'primary' as const },
                                ...SHOWN_CUSTOM_CASH_ACCOUNTS.map((account) => ({ id: account.id, label: <><BanknotesIcon aria-hidden="true" className="h-4 w-4 shrink-0"/>{account.name}</>, tone: 'primary' as const })),
                            ].filter((option) => option.id === settlementPaymentStatus || isAccountShown(walletOfStatus(option.id)))} columns={SHOWN_CUSTOM_CASH_ACCOUNTS.length > 0 ? 2 : undefined}/>
                            <p className={`mt-1.5 text-xs leading-5 ${clientSettlementWalletInsufficient ? 'font-medium text-financial-loss' : 'text-neutral-500'}`}>
                                {clientSettlementWalletInsufficient
                ? formatMessage(t, 'transactions.insufficientAssetBalance', 'Solde {asset} insuffisant.', { asset: clientSettlementWalletLabel })
                : clientSettlementHint}
                            </p>
                        </div>

                        {canUseReceiverClient && (<div>
                            <Label>{t('transactions.receivedBy')}</Label>
                            <SearchableSelect
                                value={clientTxReceiverClientId}
                                onChange={(value) => setClientTxReceiverClientId?.(value)}
                                options={receiverClientOptions}
                                fieldClassName={fieldBase}
                                searchPlaceholder={t('transactions.searchReceivingClient')}
                                emptyOptionLabel={isClientPaymentReceived ? t('transactions.walletSelf') : t('transactions.selectedClientWallet')}
                                emptyValue="none"
                                noResultsLabel={t('transactions.noOtherClientFound')}
                                clearable
                                clearLabel={isClientPaymentReceived ? t('transactions.walletSelf') : t('transactions.selectedClientWallet')}
                            />
                            <p className="mt-1 text-xs text-neutral-500">
                                {hasReceiverClient && isClientPaymentReceived
                                    ? formatMessage(t, 'transactions.receiptTransferredDebt', 'Aucun encaissement dans {wallet}. La dette est transférée à {client}.', { wallet: clientSettlementWalletLabel, client: receiverClientName })
                                    : hasReceiverClient && isClientPaymentMade
                                        ? formatMessage(t, 'transactions.payoutTransferredCredit', 'Aucun remboursement depuis {wallet}. Le solde en faveur du client est transféré à {client}.', { wallet: clientSettlementWalletLabel, client: receiverClientName })
                                        : isClientPaymentReceived
                                            ? formatMessage(t, 'transactions.receiptWalletFallback', 'Laissez vide si vous avez encaissé vous-même dans {wallet}.', { wallet: clientSettlementWalletLabel })
                                            : formatMessage(t, 'transactions.payoutWalletFallback', 'Laissez vide si le client sélectionné a reçu le remboursement depuis {wallet}.', { wallet: clientSettlementWalletLabel })}
                            </p>
                        </div>)}
                    </FormCard>)}

                    <FormCard>
                    {normalizedClientTxType === 'Vente USDT' ? (<div className="space-y-3">
                            <div>
                                <Label>{t('portfolio.qtyUsdt')}</Label>
                                <NumberInput value={clientTxUsdtAmount} onChange={e => setClientTxUsdtAmount(e.target.value)}/>
                            </div>
                            <div>
                                <Label>{t('portfolio.sellingPriceDzd')}</Label>
                                <NumberInput value={clientTxSellPrice} onChange={e => setClientTxSellPrice(e.target.value)}/>
                            </div>
                        </div>) : normalizedClientTxType === 'Achat EUR' ? (<div className="space-y-3">
                            <div>
                                <Label>{t('transactions.qtyEur')}</Label>
                                <NumberInput value={clientTxEurAmount} onChange={e => setClientTxEurAmount(e.target.value)}/>
                            </div>
                            <div>
                                <Label>{t('portfolio.buyPrice')}</Label>
                                <NumberInput value={clientTxEurPrice} onChange={e => setClientTxEurPrice(e.target.value)}/>
                            </div>
                        </div>) : (<div>
                            <Label>{t('transactions.amountDzd')}</Label>
                            <div className="relative">
                                <Input type="text" inputMode="decimal" value={clientTxAmount} onChange={e => setClientTxAmount(e.target.value)} className={`pe-20 ${clientTxTyped && clientTxBlockedReason ? 'border-danger ring-1 ring-danger' : ''}`} placeholder={t('transactions.signedAmountPlaceholder')}/>
                                {isClientSettlementTx && (<button type="button" onClick={() => {
                    if (clientTxMaxDisabled)
                        return;
                    setClientTxAmount(formatCardValue(clientTxMaxAmount));
                }} disabled={clientTxMaxDisabled} className={`absolute end-1 top-1/2 flex h-button-sm min-w-button-sm -translate-y-1/2 items-center justify-center rounded-button px-2 text-xs font-bold transition-colors ${clientTxMaxDisabled
                    ? 'cursor-not-allowed bg-neutral-200 text-neutral-400'
                    : 'bg-primary text-white hover:bg-primary-dark'}`}>
                                        {t('common.max')}
                                    </button>)}
                            </div>
                            <p className="mt-1 text-xs text-neutral-500">
                                {isClientSettlementTx ? t('transactions.enterPositiveSettlementAmount') : t('transactions.enterPositiveNegativeValue')}
                            </p>
                        </div>)}
                    {(() => {
            let rows: PreviewRow[] = [];
            let error: string | undefined;
            let valid = false;
            if (normalizedClientTxType === 'Vente USDT') {
                const qty = parseAndEvaluate(clientTxUsdtAmount);
                const price = parseAndEvaluate(clientTxSellPrice);
                if (qty > 0 && price > 0) {
                    valid = true;
                    rows = [
                        { label: t('portfolio.qtyUsdt'), value: qty, currency: 'USDT' },
                        { label: t('portfolio.sellingPriceDzd'), value: price, currency: 'DZD' },
                        { label: t('transactions.totalAmount'), value: qty * price, currency: 'DZD', emphasize: true }
                    ];
                    if (qty > (portfolioStats?.usdt?.available || 0))
                        error = formatMessage(t, 'transactions.insufficientAssetBalance', 'Solde {asset} insuffisant', { asset: 'USDT' });
                }
            }
            else if (normalizedClientTxType === 'Achat EUR') {
                const qty = parseAndEvaluate(clientTxEurAmount);
                const price = parseAndEvaluate(clientTxEurPrice);
                if (qty > 0 && price > 0) {
                    valid = true;
                    rows = [
                        { label: t('transactions.qtyEur'), value: qty, currency: 'EUR' },
                        { label: t('portfolio.buyPrice'), value: price, currency: 'DZD' },
                        { label: t('transactions.totalAmount'), value: qty * price, currency: 'DZD', emphasize: true }
                    ];
                }
            }
            else {
                const amt = parseAndEvaluate(clientTxAmount);
                if (Number.isFinite(amt) && amt !== 0) {
                    valid = true;
                    const isReceived = normalizedClientTxType === 'Règlement Reçu';
                    // Edited balance rows (Solde Initial, Ajustement Solde) keep the sign typed in the form.
                    const increasesClientBalance = isClientSettlementTx ? isReceived : amt > 0;
                    rows = [
                        { label: t('transactions.clientBalanceImpact'), value: Math.abs(amt), currency: 'DZD', semantic: increasesClientBalance ? 'profit' : 'loss', emphasize: true }
                    ];
                    if (isClientSettlementTx && hasReceiverClient) {
                        rows.push({
                            label: isReceived
                                ? formatMessage(t, 'transactions.transferredDebt', 'Dette transférée à {client}', { client: receiverClientName })
                                : formatMessage(t, 'transactions.transferredClientCredit', 'Solde en faveur transféré à {client}', { client: receiverClientName }),
                            value: Math.abs(amt),
                            currency: 'DZD',
                            semantic: isReceived ? 'loss' : 'profit'
                        });
                    }
                    else if (isClientSettlementTx) {
                        rows.push({
                            label: `${t('transactions.treasuryMovement')} (${clientSettlementWalletLabel})`,
                            value: Math.abs(amt),
                            currency: 'DZD',
                            semantic: isReceived ? 'profit' : 'loss'
                        });
                    }
                    if (clientSettlementWalletInsufficient)
                        error = formatMessage(t, 'transactions.insufficientAssetBalance', 'Solde {asset} insuffisant', { asset: clientSettlementWalletLabel });
                }
            }
            if (!valid)
                return null;
            return (<TransactionPreviewCard title={t('transactions.confirmAndSave')} rows={rows.filter(r => r.label !== 'Type')} error={error}/>);
        })()}
                    </FormCard>

                    <FormCard>
                        <Textarea id="client_tx_notes" label={t('common.notesOptional') as string} value={clientTxNotes ?? ''} onChange={(e) => setClientTxNotes(e.target.value)} rows={2} placeholder={t('transactions.notesPlaceholder') as string} className="resize-none text-sm"/>
                    </FormCard>
                </ModalContent>
                <OperationFooter stats={clientTxStats} channel={settlementStrip} reason={clientTxBlockedReason} reasonTone={clientTxTyped ? 'fix' : 'missing'}>
                    <Button variant="outline" onClick={() => setIsClientTxModalOpen(false)}>{t('common.cancel')}</Button>
                    <Button onClick={() => handleSaveClientTx(selectedClientId)} disabled={isClientTxDisabled} title={clientTxBlockedReason}>
                        {isSaving ? t('common.processing') : t('common.save')}
                    </Button>
                </OperationFooter>
            </Modal>

            <Modal isOpen={isAdjustmentModalOpen} onClose={() => setIsAdjustmentModalOpen(false)} className="max-w-md bg-surface">
                <ModalHeader onClose={() => setIsAdjustmentModalOpen(false)}>
                    <ModalTitle className="text-base sm:text-lg">{editingTreasuryTx ? t('transactions.editAdjustment') : t('transactions.treasuryAdjustment')}</ModalTitle>
                </ModalHeader>
                <ModalContent className="space-y-3 bg-app-bg px-4 py-4 sm:px-5">
                    <FormCard>
                    {/* V13-7: nothing pre-chosen: the direction, then the wallet, pressed by the owner (rule 11) */}
                    <div role="radiogroup" aria-label={t('transactions.operationType') as string} className="grid grid-cols-2 gap-2">
                        {(['add', 'subtract'] as const).map((tab) => {
            const on = adjustmentTabChosen && adjustmentTab === tab;
            const tone = tab === 'add' ? 'border-financial-profit bg-financial-profit-bg text-financial-profit' : 'border-financial-loss bg-financial-loss-bg text-financial-loss';
            return (<button key={tab} type="button" role="radio" aria-checked={on} onClick={() => handleAdjustmentTabChange(tab)} className={`min-h-14 rounded-card border-2 px-3 py-2 text-center text-sm font-bold transition-colors ${on ? tone : 'border-border bg-surface text-neutral-800 hover:bg-surface-muted'}`}>
                                <span className="block text-lg leading-none">{tab === 'add' ? '+' : '−'}</span>
                                {tab === 'add' ? t('transactions.adjustmentMoneyIn') : t('transactions.adjustmentMoneyOut')}
                            </button>);
        })}
                    </div>

                    {adjustmentTabChosen && (<div>
                        <Label>{t('transactions.assetType')}</Label>
                        <div className="mt-1">
                            <WalletPicker value={adjustmentAssetChosen ? (ASSET_TO_WALLET[adjustmentAsset] ?? null) : null} onChange={(wallet) => handleAdjustmentAssetChange(WALLET_TO_ASSET[wallet] ?? wallet)} wallets={[...CASH_ACCOUNT_IDS, ...TRADE_CURRENCY_CODES]} labels={{ Caisse: 'Caisse (DZD)', BaridiMob: 'BaridiMob (DZD)', ...Object.fromEntries(CUSTOM_CASH_ACCOUNTS.map((a) => [a.id, `${a.name} (DZD)`])) }} balances={{ Caisse: Number(treasuryStats?.caisse || 0), BaridiMob: Number(treasuryStats?.baridi || 0), ...Object.fromEntries(CUSTOM_CASH_ACCOUNTS.map((a) => [a.id, cashBalanceOf(treasuryStats, a.id)])), ...Object.fromEntries(TRADE_CURRENCY_CODES.map((code) => [code, Number(portfolioStats?.[code.toLowerCase()]?.available || 0)])) }} ariaLabel={t('transactions.assetType') as string}/>
                        </div>
                    </div>)}
                    </FormCard>

                    {adjustmentReady && (<>
                    <FormCard>
                        <AdjustmentReasonPicker t={t} asset={adjustmentAssetOf(adjustmentAsset) || 'DZD-Caisse'} direction={adjustmentTab === 'subtract' ? 'subtract' : 'add'} value={adjustmentReason} onChange={handleAdjustmentReasonChange} allowRedirects={!editingTreasuryTx} onRedirect={(reason) => onAdjustmentRedirect?.({ reason, asset: adjustmentAsset, direction: adjustmentTab === 'subtract' ? 'subtract' : 'add', amount: adjustmentAmount })}>
                            {adjustmentReason === 'client' && isDzdAdjustment && (<div>
                                <Label>{t('movementReason.clientField')}</Label>
                                <div className="mt-1">
                                    <SearchableSelect fieldClassName={fieldBase} value={adjustmentClientId} onChange={setAdjustmentClientId} options={selectableClients(clientsDzd || [], [adjustmentClientId]).map((client: any) => ({ value: client.id, label: getClientFullName(client) }))} searchPlaceholder={t('transactions.searchClient')} noResultsLabel={t('transactions.noClientFound')}/>
                                </div>
                                {adjustmentClientBalanceHint && <p className="mt-1.5 text-xs leading-snug text-neutral-500">{adjustmentClientBalanceHint}</p>}
                            </div>)}
                            {adjustmentReason === 'other' && (<Textarea id="adjustment_reason_note" label={t('movementReason.otherNoteLabel') as string} value={adjustmentNote ?? ''} onChange={(e) => setAdjustmentNote(e.target.value)} rows={2} placeholder={t('movementReview.reasonPlaceholder') as string} className="resize-none text-sm" error={reasonBlock === 'note' && (adjustmentNote ?? '').trim() !== '' ? t('movementReason.noteRequired') as string : undefined} helperText={reasonBlock === 'note' && (adjustmentNote ?? '').trim() === '' ? t('movementReason.noteRequired') as string : undefined}/>)}
                        </AdjustmentReasonPicker>
                    </FormCard>

                    <FormCard>
                    <MoneyField label={isCryptoAdjustment ? t('transactions.quantity') : t('transactions.amount')} value={adjustmentAmount} onChange={setAdjustmentAmount} currency={isCryptoAdjustment ? (adjustmentAsset as 'USDT' | 'EUR') : 'DZD'} placeholder="0.00" onMax={() => {
            if (maxDisabled)
                return;
            setAdjustmentAmount(formatCardValue(maxValue));
        }} maxDisabled={maxDisabled} hint={amountHint} error={adjustmentTyped ? (amountErrorText || undefined) : undefined}/>

                    {isCryptoAdjustment && (<MoneyField label={t('transactions.unitPrice')} value={adjustmentPrice} onChange={setAdjustmentPrice} placeholder="Ex: 240.00" hint={adjustmentAuto.sourceType === 'missing'
                ? adjustmentAuto.sourceLabel
                : `${t('transactions.pamAuto')}: ${adjustmentAuto.sourceLabel}`}/>)}

                    {(() => {
            const qty = parsedAdjustmentAmount;
            if (!Number.isFinite(qty) || qty <= 0)
                return null;
            const sign = adjustmentTab === 'add' ? 1 : -1;
            const rows: PreviewRow[] = [];
            if (isCryptoAdjustment) {
                const price = parseAndEvaluate(adjustmentPrice);
                const totalDzd = qty * price;
                const nextAvailable = availableAssetBalance + sign * qty;
                rows.push({ label: t('transactions.quantity'), value: qty, currency: adjustmentAsset as 'USDT' | 'EUR' });
                if (price > 0) {
                    rows.push({ label: t('transactions.unitPrice'), value: price, currency: 'DZD' });
                    rows.push({ label: t('transactions.equivalentDzd'), value: totalDzd, currency: 'DZD', emphasize: true });
                }
                rows.push({ label: t('transactions.balanceAfterOperation'), value: nextAvailable, currency: adjustmentAsset as 'USDT' | 'EUR', semantic: 'auto' });
            }
            else {
                const nextTreasury = selectedAssetMax + sign * qty;
                rows.push({ label: t('transactions.amount'), value: qty, currency: 'DZD' });
                rows.push({ label: formatMessage(t, 'transactions.balanceAfterOperationForAsset', 'Solde après l’opération ({asset})', { asset: selectedAssetLabel }), value: nextTreasury, currency: 'DZD', semantic: 'auto' });
            }
            return (<TransactionPreviewCard title={t('transactions.confirmAndSave')} rows={rows} error={exceedsAvailableBalance ? formatMessage(t, 'transactions.insufficientAssetBalance', 'Solde {asset} insuffisant', { asset: selectedAssetLabel }) : undefined}/>);
        })()}
                    </FormCard>

                    {adjustmentReason !== 'other' && (<FormCard>
                        <Textarea id="adjustment_notes" label={t('common.notesOptional') as string} value={adjustmentNote ?? ''} onChange={(e) => setAdjustmentNote(e.target.value)} rows={2} placeholder={t('transactions.notesPlaceholder') as string} className="resize-none text-sm"/>
                    </FormCard>)}
                    </>)}
                </ModalContent>
                <OperationFooter stats={adjustmentStats} reason={adjustmentBlockedReason} reasonTone={adjustmentTyped ? 'fix' : 'missing'}>
                    <Button variant="outline" onClick={() => setIsAdjustmentModalOpen(false)}>
                        {t('common.cancel')}
                    </Button>
                    <Button onClick={handleGlobalAdjustment} disabled={isConfirmDisabled} title={!isConfirmDisabled ? undefined : confirmHelperText}>
                        {isSaving ? t('common.processing') : t('common.confirm')}
                    </Button>
                </OperationFooter>
            </Modal>
        </>);
}
const areMainClientOperationsDialogsPropsEqual = (prev: MainClientOperationsDialogsProps, next: MainClientOperationsDialogsProps) => {
    if (prev.isClientTxModalOpen !== next.isClientTxModalOpen
        || prev.isAdjustmentModalOpen !== next.isAdjustmentModalOpen
        || prev.showEur !== next.showEur
        || prev.showRmb !== next.showRmb) {
        return false;
    }
    if (!next.isClientTxModalOpen && !next.isAdjustmentModalOpen) {
        return true;
    }
    if (next.isClientTxModalOpen) {
        const sameClientTxDialog = prev.editingClientTx === next.editingClientTx
            && prev.clientTxType === next.clientTxType
            && prev.clientTxUsdtAmount === next.clientTxUsdtAmount
            && prev.clientTxSellPrice === next.clientTxSellPrice
            && prev.clientTxEurAmount === next.clientTxEurAmount
            && prev.clientTxEurPrice === next.clientTxEurPrice
            && prev.clientTxAmount === next.clientTxAmount
            && prev.clientTxNotes === next.clientTxNotes
            && prev.clientTxPaymentStatus === next.clientTxPaymentStatus
            && prev.clientTxLinkedClientId === next.clientTxLinkedClientId
            && prev.clientTxReceiverClientId === next.clientTxReceiverClientId
            && prev.selectedClientId === next.selectedClientId
            && prev.clientsDzd === next.clientsDzd
            && prev.clientBalances === next.clientBalances
            && prev.treasuryStats === next.treasuryStats
            && prev.isSaving === next.isSaving;
        if (!sameClientTxDialog)
            return false;
    }
    if (next.isAdjustmentModalOpen) {
        return (prev.editingTreasuryTx === next.editingTreasuryTx
            && prev.adjustmentTab === next.adjustmentTab
        && prev.adjustmentTabChosen === next.adjustmentTabChosen
        && prev.adjustmentAssetChosen === next.adjustmentAssetChosen
            && prev.adjustmentAsset === next.adjustmentAsset
            && prev.adjustmentAmount === next.adjustmentAmount
            && prev.adjustmentClientId === next.adjustmentClientId
            && prev.adjustmentReason === next.adjustmentReason
            && prev.clientBalances === next.clientBalances
            && prev.portfolioStats === next.portfolioStats
            && prev.treasuryStats === next.treasuryStats
            && prev.clientsDzd === next.clientsDzd
            && prev.adjustmentPrice === next.adjustmentPrice
            && prev.adjustmentNote === next.adjustmentNote
            && prev.treasuryCards === next.treasuryCards
            && prev.isSaving === next.isSaving);
    }
    return true;
};
export const MainClientOperationsDialogs = memo(MainClientOperationsDialogsComponent, areMainClientOperationsDialogsPropsEqual);
