import { SHOWN_CASH_ACCOUNT_IDS } from '../../accounts/cashAccounts';
import { TRADE_CURRENCY_CODES } from '../../currency/tradeCurrencies';
import { FINANCIAL_WALLETS, WalletPicker, walletBalancesOf } from '../ui/WalletPicker';
import { useEffect, useMemo, useState } from 'react';
import type { ClientDzd, PortfolioStats } from '../../types';
import type { DigitalServicePreview, DigitalServiceSaleWallet, FinancialWallet } from '../../utils/digitalServiceAccounting';
import { getWalletCurrency } from '../../utils/digitalServiceAccounting';
import { useLanguage } from '../../contexts/LanguageContext';
import { Modal, ModalContent, ModalDescription, ModalHeader, ModalTitle } from '../ui/Modal';
import { Button } from '../ui/Button';
import { DatePicker } from '../ui/DatePicker';
import { Input } from '../ui/Input';
import { Label } from '../ui/Label';
import { MoneyField } from '../ui/MoneyField';
import { SearchableSelect } from '../ui/SearchableSelect';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Textarea } from '../ui/Textarea';
import { FormCard } from '../ui/FormCard';
import { OperationFooter, type OperationFooterStat } from '../ui/OperationFooter';
import { formatMoney } from '../../pages/shared/pageFormat';
import { CurrencyAmount } from '../financial/CurrencyAmount';
import { PlusIcon } from '../icons/PlusIcon';
import { selectableClients } from '../../utils/clientRegistry';

type DigitalServiceSaleModalProps = {
    isOpen: boolean;
    onClose: () => void;
    isSaving: boolean;
    clientId: string;
    setClientId: (value: string) => void;
    /** V15-6: who we bought from, when the purchase is on credit */
    supplierId?: string;
    setSupplierId?: (value: string) => void;
    serviceName: string;
    setServiceName: (value: string) => void;
    /** null: not chosen yet (V13-5) */
    purchaseWallet: DigitalServiceSaleWallet | null;
    setPurchaseWallet: (value: DigitalServiceSaleWallet) => void;
    purchaseAmount: string;
    setPurchaseAmount: (value: string) => void;
    saleWallet: DigitalServiceSaleWallet | null;
    setSaleWallet: (value: DigitalServiceSaleWallet) => void;
    saleAmount: string;
    setSaleAmount: (value: string) => void;
    date: string;
    setDate: (value: string) => void;
    note: string;
    setNote: (value: string) => void;
    clientsDzd: ClientDzd[];
    treasuryStats: {
        caisse: number;
        baridi: number;
    };
    portfolioStats: PortfolioStats;
    preview: DigitalServicePreview | null;
    onOpenClientModal: (client: ClientDzd | null) => void;
    onSave: () => void;
};

function getClientName(client: ClientDzd) {
    return client.fullName || client.nom || 'Client';
}


export function DigitalServiceSaleModal({
    isOpen,
    onClose,
    isSaving,
    clientId,
    setClientId,
    supplierId = '',
    setSupplierId = () => {},
    serviceName,
    setServiceName,
    purchaseWallet,
    setPurchaseWallet,
    purchaseAmount,
    setPurchaseAmount,
    saleWallet,
    setSaleWallet,
    saleAmount,
    setSaleAmount,
    date,
    setDate,
    note,
    setNote,
    clientsDzd,
    treasuryStats,
    portfolioStats,
    preview,
    onOpenClientModal,
    onSave,
}: DigitalServiceSaleModalProps) {
    const { t, lang } = useLanguage();
    // V15-5 (owner): the sale is paid now or deferred. Deferred needs nothing more; paid now asks which wallet
    // received the money. Nothing is chosen in advance (rule 11); an existing sale opens on its saved way.
    const [saleWay, setSaleWay] = useState<'now' | 'credit' | null>(saleWallet === 'Credit' ? 'credit' : saleWallet ? 'now' : null);
    useEffect(() => { if (!isOpen) setSaleWay(null); else if (saleWallet) setSaleWay(saleWallet === 'Credit' ? 'credit' : 'now'); }, [isOpen, saleWallet]);
    const [buyWay, setBuyWay] = useState<'now' | 'credit' | null>(purchaseWallet === 'Credit' ? 'credit' : purchaseWallet ? 'now' : null);
    useEffect(() => { if (!isOpen) setBuyWay(null); else if (purchaseWallet) setBuyWay(purchaseWallet === 'Credit' ? 'credit' : 'now'); }, [isOpen, purchaseWallet]);
    const supplierWords = lang === 'ar' ? { supplier: 'المورد (من اشتريت منه)', hint: 'يُسجَّل في حسابه أن له عندك هذا المبلغ.' } : { supplier: 'Fournisseur (à qui vous achetez)', hint: 'Son compte indiquera que vous lui devez ce montant.' };
    // Same words as the buy and sell windows (« Statut du paiement client », « Paiement différé », « Réglé »).
    const wayWords = { ask: t('transactions.paymentStatus') as string, now: lang === 'ar' ? 'مدفوع الآن' : 'Réglé maintenant', credit: t('transactions.credit') as string, where: lang === 'ar' ? 'أين يذهب المال؟' : 'Où va l’argent ?' };
    const fieldBase = 'rounded-card border-border bg-surface text-neutral-900';
    const clientOptions = useMemo(() => selectableClients(clientsDzd, [clientId]).map((client) => ({
        value: client.id,
        label: getClientName(client),
    })), [clientsDzd, clientId]);
    // V13-5: no wallet until the owner picks one.
    const balances = walletBalancesOf(treasuryStats, portfolioStats);
    const purchaseCurrency = purchaseWallet ? getWalletCurrency(purchaseWallet) : 'DZD';
    const saleCurrency = saleWallet ? getWalletCurrency(saleWallet) : 'DZD';
    const purchaseAvailable = purchaseWallet && purchaseWallet !== 'Credit' ? Number(balances[purchaseWallet] || 0) : 0;
    const supplierOptions = useMemo(() => selectableClients(clientsDzd, [supplierId]).filter((client) => client.id !== clientId).map((client) => ({ value: client.id, label: getClientName(client) })), [clientsDzd, supplierId, clientId]);

    // Display only: once a sale price is typed, the sale and its margin stay visible at the bottom
    // (the same numbers as the summary above).
    const footerStats: OperationFooterStat[] = preview && saleAmount.trim() !== '' ? [
        { label: t('digitalServices.saleValueDzd'), value: formatMoney(preview.saleAmountDzd, 'DZD', { min: 0, max: 0 }) },
        { label: t('digitalServices.margin'), value: formatMoney(preview.profitDzd, 'DZD', { min: 0, max: 0, showSign: true }), tone: preview.profitDzd < 0 ? 'loss' : 'profit' },
    ] : [];

    return (
        <Modal isOpen={isOpen} onClose={onClose} className="max-w-lg bg-surface text-neutral-900">
            <ModalHeader onClose={onClose}>
                <ModalTitle className="text-base sm:text-lg">{t('digitalServices.title')}</ModalTitle>
                <ModalDescription>{t('digitalServices.subtitle')}</ModalDescription>
            </ModalHeader>

            <ModalContent className="space-y-3 bg-app-bg px-4 py-4 sm:px-5">
                <FormCard>
                <div>
                    <Label>{t('transactions.primaryClient')}</Label>
                    <div className="mt-1 flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                            <SearchableSelect
                                value={clientId}
                                onChange={setClientId}
                                options={clientOptions}
                                fieldClassName={fieldBase}
                                searchPlaceholder={t('transactions.searchClient') as string}
                                emptyOptionLabel={t('transactions.noClient') as string}
                                emptyValue=""
                                noResultsLabel={t('transactions.noClientFound') as string}
                                clearable
                                clearLabel={t('transactions.clearClient') as string}
                            />
                        </div>
                        <button type="button" onClick={() => onOpenClientModal(null)} aria-label={t('common.newClient') as string} title={t('common.newClient') as string} className="inline-flex h-touch w-touch shrink-0 items-center justify-center rounded-button border border-border-strong bg-surface text-primary transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-primary-light">
                            <PlusIcon aria-hidden="true" className="h-5 w-5"/>
                        </button>
                    </div>
                </div>

                <div>
                    <Label>{t('digitalServices.serviceName')}</Label>
                    <Input value={serviceName} onChange={(event) => setServiceName(event.target.value)} className="mt-1" placeholder={t('digitalServices.servicePlaceholder') as string}/>
                </div>
                </FormCard>

                <FormCard title={t('digitalServices.purchaseWallet')}>
                    <div>
                        <Label>{wayWords.ask}</Label>
                        <div className="mt-1 grid grid-cols-2 gap-2" role="radiogroup" aria-label={wayWords.ask}>
                            {(['now', 'credit'] as const).map((way) => (<button key={way} type="button" role="radio" aria-checked={buyWay === way} onClick={() => { setBuyWay(way); if (way === 'credit') setPurchaseWallet('Credit'); else if (purchaseWallet === 'Credit') setPurchaseWallet(null as never); }} className={`h-11 rounded-button border text-sm font-semibold ${buyWay === way ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-neutral-700'}`}>{wayWords[way]}</button>))}
                        </div>
                    </div>
                    {buyWay === 'credit' && (<div>
                        <Label>{supplierWords.supplier}</Label>
                        <div className="mt-1"><SearchableSelect value={supplierId} onChange={setSupplierId} options={supplierOptions} fieldClassName={fieldBase} searchPlaceholder={t('transactions.searchClient') as string} emptyOptionLabel={t('transactions.noClient') as string} emptyValue="" noResultsLabel={t('transactions.noClientFound') as string}/></div>
                        <p className="mt-1 text-xs text-neutral-600">{supplierWords.hint}</p>
                    </div>)}
                    {buyWay === 'now' && (<div>
                        <Label>{lang === 'ar' ? 'من أين يخرج المال؟' : 'D’où sort l’argent ?'}</Label>
                                            <WalletPicker value={purchaseWallet} onChange={(next) => setPurchaseWallet(next as DigitalServiceSaleWallet)} wallets={FINANCIAL_WALLETS} labels={{ Caisse: t('transactions.cash') as string, BaridiMob: t('transactions.baridi') as string }} balances={balances} ariaLabel={t('digitalServices.purchaseWallet') as string} chooseLabel={t('transactions.walletChoose') as string}/>
                    </div>)}
                    <MoneyField
                        label={t('digitalServices.purchaseAmount')}
                        value={purchaseAmount}
                        onChange={setPurchaseAmount}
                        onMax={buyWay === 'credit' ? undefined : () => setPurchaseAmount(String(Math.max(0, Math.round(purchaseAvailable * 100) / 100)))}
                        maxDisabled={!(purchaseAvailable > 0)}
                        currency={purchaseCurrency}
                        placeholder="0"
                        hint={buyWay === 'credit' ? undefined : (
                            <span className="inline-flex flex-wrap items-center gap-1">
                                {t('delivery.availableBalance')}:
                                <CurrencyAmount value={purchaseAvailable} currency={purchaseCurrency} semantic="plain" size="sm" decimals={purchaseCurrency === 'DZD' ? 0 : 2}/>
                            </span>
                        )}
                    />
                </FormCard>

                <FormCard title={t('digitalServices.saleWallet')}>
                    <div>
                        <Label>{wayWords.ask}</Label>
                        <div className="mt-1 grid grid-cols-2 gap-2" role="radiogroup" aria-label={wayWords.ask}>
                            {(['now', 'credit'] as const).map((way) => (<button key={way} type="button" role="radio" aria-checked={saleWay === way} onClick={() => { setSaleWay(way); if (way === 'credit') setSaleWallet('Credit' as DigitalServiceSaleWallet); else if (saleWallet === 'Credit') setSaleWallet(null as never); }} className={`h-11 rounded-button border text-sm font-semibold ${saleWay === way ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-neutral-700'}`}>{wayWords[way]}</button>))}
                        </div>
                    </div>
                    {saleWay === 'now' && (<div>
                        <Label>{wayWords.where}</Label>
                        <WalletPicker value={saleWallet} onChange={(next) => setSaleWallet(next as DigitalServiceSaleWallet)} wallets={[...SHOWN_CASH_ACCOUNT_IDS, ...TRADE_CURRENCY_CODES]} labels={{ Caisse: t('transactions.cash') as string, BaridiMob: t('transactions.baridi') as string, Credit: t('transactions.credit') as string }} balances={balances} ariaLabel={t('digitalServices.saleWallet') as string} chooseLabel={t('transactions.walletChoose') as string}/>
                    </div>)}
                    <MoneyField
                        label={t('digitalServices.saleAmount')}
                        value={saleAmount}
                        onChange={setSaleAmount}
                        currency={saleCurrency}
                        placeholder="0"
                    />
                    {preview && (
                        <div className="rounded-button bg-surface-muted p-3 text-sm">
                            <div className="flex items-center justify-between gap-3">
                                <span className="text-neutral-500">{t('digitalServices.purchaseValueDzd')}</span>
                                <CurrencyAmount value={preview.purchaseAmountDzd} currency="DZD" semantic="loss" size="sm" decimals={0}/>
                            </div>
                            <div className="mt-2 flex items-center justify-between gap-3">
                                <span className="text-neutral-500">{t('digitalServices.saleValueDzd')}</span>
                                <CurrencyAmount value={preview.saleAmountDzd} currency="DZD" semantic="profit" size="sm" decimals={0}/>
                            </div>
                            <div className="mt-2 flex items-center justify-between gap-3 border-t border-border pt-2 font-bold">
                                <span>{t('digitalServices.margin')}</span>
                                <CurrencyAmount value={preview.profitDzd} currency="DZD" semantic="auto" size="md" decimals={0} showSign/>
                            </div>
                        </div>
                    )}
                </FormCard>

                <FormCard>
                <div>
                    <Label>{t('delivery.date')}</Label>
                    <DatePicker value={date} onChange={setDate} className="mt-1"/>
                </div>

                <Textarea
                    label={t('delivery.notesOptional')}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder={t('digitalServices.notePlaceholder')}
                    rows={3}
                />
                </FormCard>
            </ModalContent>

            <OperationFooter stats={footerStats}>
                <Button type="button" variant="outline" onClick={onClose}>
                    {t('common.cancel')}
                </Button>
                <Button type="button" onClick={onSave} loading={isSaving}>
                    {isSaving ? t('common.processing') : t('common.save')}
                </Button>
            </OperationFooter>
        </Modal>
    );
}
