import { SHOWN_CUSTOM_CASH_ACCOUNTS as CUSTOM_CASH_ACCOUNTS, cashBalanceOf, cashAccount, isAccountShown } from '../../accounts/cashAccounts';
import { Modal, ModalContent, ModalHeader, ModalTitle, ModalFooter } from '../ui/Modal';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Label } from '../ui/Label';
import { Input } from '../ui/Input';
import { NumberInput } from '../ui/NumberInput';
import { Select } from '../ui/Select';
import { MoneyField } from '../ui/MoneyField';
import { TransactionPreviewCard, type PreviewRow } from '../ui/TransactionPreviewCard';
import { parseAndEvaluate } from '../../utils';
import { formatMoney } from '../../pages/shared/pageFormat';
import { investorWithdrawLimit } from '../../utils/investorWithdraw';
type MainInvestorDialogsProps = Record<string, any>;
export function MainInvestorDialogs({ isInvestorModalOpen, setIsInvestorModalOpen, editingInvestor, handleSaveInvestor, investorName, setInvestorName, fieldBase, investorInitialCapital, setInvestorInitialCapital, investorInitialCapitalSource, setInvestorInitialCapitalSource, investorNotes, setInvestorNotes, isManager, setIsManager, derivedInvestors, selectedInvestorId, isInvestorTxModalOpen, setIsInvestorTxModalOpen, investorTxType, investorTxAmount, setInvestorTxAmount, investorTxPaymentSource, setInvestorTxPaymentSource, treasuryStats, investorTxNotes, setInvestorTxNotes, handleInvestorTransaction, t, investorToDelete, setInvestorToDelete, handleDeleteInvestor, investorTxToDelete, setInvestorTxToDelete, handleDeleteInvestorTx, isReinvestModalOpen, setIsReinvestModalOpen, reinvestInput, setReinvestInput, handleReinvestProfit, setAlert }: MainInvestorDialogsProps) {
    const template = (key: string, values: Record<string, string>) => Object.entries(values).reduce((text, [name, value]) => text.replace(new RegExp(`\\{${name}\\}`, 'g'), value), String(t(key)));
    return (<>
            {/* INVESTOR CREATION / EDIT MODAL */}
            <Modal isOpen={isInvestorModalOpen} onClose={() => setIsInvestorModalOpen(false)} className="max-w-md bg-surface">
                <ModalHeader onClose={() => setIsInvestorModalOpen(false)}>
                    <ModalTitle className="text-base sm:text-lg">{editingInvestor ? t('investorDialog.editInvestor') : t('investorDialog.newInvestor')}</ModalTitle>
                </ModalHeader>
                <form onSubmit={(e) => {
            e.preventDefault();
            handleSaveInvestor();
        }}>
                    <ModalContent className="px-4 py-4 sm:px-5 space-y-3">
                        <div>
                            <Label>{t('investorDialog.fullName')}</Label>
                            <Input value={investorName} onChange={e => setInvestorName(e.target.value)} className="mt-1" placeholder={t('investorDialog.namePlaceholder')} required/>
                        </div>
                        {!editingInvestor && (<div>
                                <Label>{t('investorDialog.initialCapital')}</Label>
                                <NumberInput value={investorInitialCapital} onChange={e => setInvestorInitialCapital(e.target.value)} className="mt-1" placeholder="0.00"/>
                            </div>)}

                        {!editingInvestor && parseAndEvaluate(investorInitialCapital) > 0 && (
                            <div>
                                <Label>{t('investorDialog.capitalSource')}</Label>
                                <div className="mt-1 grid grid-cols-3 gap-2">
                                    {([
                                        { v: 'none', label: t('investorDialog.openingBalance') },
                                        ...(isAccountShown('Caisse') ? [{ v: 'Caisse', label: t('transactions.cash') }] : []),
                                        ...(isAccountShown('BaridiMob') ? [{ v: 'BaridiMob', label: 'BaridiMob' }] : []),
                                        ...CUSTOM_CASH_ACCOUNTS.map((account) => ({ v: account.id, label: account.name })),
                                    ] as Array<{ v: string; label: string }>).map(opt => (
                                        <button
                                            key={opt.v}
                                            type="button"
                                            onClick={() => setInvestorInitialCapitalSource(opt.v)}
                                            className={`rounded-card border px-2 py-2 text-xs font-semibold transition-colors ${investorInitialCapitalSource === opt.v ? 'border-primary bg-primary/10 text-primary' : 'border-border text-neutral-500'}`}
                                        >
                                            {opt.label}
                                        </button>
                                    ))}
                                </div>
                                {investorInitialCapitalSource && <p className="mt-1 text-xs text-neutral-400">
                                    {investorInitialCapitalSource === 'none'
                                        ? t('investorDialog.openingBalanceHint')
                                        : template('investorDialog.cashAddedHint', { source: investorInitialCapitalSource === 'Caisse' || investorInitialCapitalSource === 'BaridiMob' ? investorInitialCapitalSource : cashAccount(investorInitialCapitalSource).name })}
                                </p>}
                            </div>
                        )}

                        <div>
                            <Label>{t('common.notes')}</Label>
                            <Input value={investorNotes} onChange={e => setInvestorNotes(e.target.value)} className="mt-1" placeholder={t('investorDialog.notesPlaceholder')}/>
                        </div>

                        <label htmlFor="isManager" className="mt-2 flex min-h-touch cursor-pointer items-center gap-3 rounded-card bg-surface-muted p-3 transition-colors hover:bg-neutral-100">
                            <input type="checkbox" id="isManager" checked={isManager} onChange={e => setIsManager(e.target.checked)} className="h-5 w-5 rounded accent-primary"/>
                            <span className="text-sm font-medium select-none">
                                <span>{t('investorDialog.managerFlag')}</span>
                                <span className="mt-0.5 block text-xs font-normal text-neutral-500">{t('investorDialog.singleManagerHint')}</span>
                            </span>
                        </label>
                    </ModalContent>
                    <ModalFooter>
                        <Button type="button" onClick={() => setIsInvestorModalOpen(false)} variant="outline">
                            {t('common.cancel')}
                        </Button>
                        <Button type="submit">
                            {editingInvestor ? t('investorDialog.update') : t('investorDialog.create')}
                        </Button>
                    </ModalFooter>
                </form>
            </Modal>

            {/* INVESTOR TRANSACTION MODAL */}
            {(() => {
            const selectedInv = derivedInvestors.find(i => i.id === selectedInvestorId);
            const amt = parseAndEvaluate(investorTxAmount);
            const validAmount = Number.isFinite(amt) && amt > 0;
            const availableProfit = selectedInv?.availableProfit || 0;
            const capitalInvested = selectedInv?.capitalInvested || 0;
            const paymentSource = investorTxPaymentSource || '';
            const paymentSourceBalance = cashBalanceOf(treasuryStats, paymentSource); // V15-2c: any dinar account
            let cap = 0;
            let capLabel = '';
            let nextLabel = '';
            let nextValue = 0;
            let exceedsCap = false;
            let exceedsPaymentSource = false;
            let titleStr = '';
            if (investorTxType === 'withdraw_profit') {
                cap = availableProfit;
                capLabel = t('investors.availableProfit');
                nextLabel = t('investorDialog.profitAfterWithdrawal');
                nextValue = availableProfit - amt;
                exceedsCap = amt > availableProfit;
                exceedsPaymentSource = amt > paymentSourceBalance;
                titleStr = t('investorDialog.withdrawProfitTitle');
            }
            else if (investorTxType === 'withdraw_capital') {
                cap = capitalInvested;
                capLabel = t('investors.capitalInvested');
                nextLabel = t('investorDialog.capitalAfterWithdrawal');
                nextValue = capitalInvested - amt;
                exceedsCap = amt > capitalInvested;
                exceedsPaymentSource = amt > paymentSourceBalance;
                titleStr = t('investorDialog.withdrawCapitalTitle');
            }
            else if (investorTxType === 'deposit_capital') {
                capLabel = t('investorDialog.currentCapital');
                cap = capitalInvested;
                nextLabel = t('investorDialog.capitalAfterDeposit');
                nextValue = capitalInvested + amt;
                titleStr = t('investorDialog.depositCapitalTitle');
            }
            else {
                capLabel = t('investorDialog.currentProfit');
                cap = availableProfit;
                nextLabel = t('investorDialog.profitAfterDistribution');
                nextValue = availableProfit + amt;
                titleStr = t('investorDialog.distributeProfitTitle');
            }
            const isInvalid = !validAmount || exceedsCap || exceedsPaymentSource || !paymentSource;
            // V5-1: what the investor can take is always in sight, and Max fills it in: the smaller of
            // their profit (or capital) and the chosen register's balance, never a cent above either.
            const isWithdrawal = investorTxType === 'withdraw_profit' || investorTxType === 'withdraw_capital';
            const withdrawLimit = investorWithdrawLimit({ entitlement: cap, sourceBalance: paymentSourceBalance });
            const maxAmount = isWithdrawal ? withdrawLimit.max : 0;
            const maxLimitedBySource = isWithdrawal && withdrawLimit.limitedBySource;
            const amountHint = (<>{capLabel}: <span dir="ltr">{formatMoney(cap, 'DZD')}</span>{isWithdrawal && maxLimitedBySource && <span className="block">{template('investorDialog.maxLimitedBySource', { source: paymentSource })}</span>}</>);
            const errorMsg = !validAmount
                ? t('common.invalidAmount')
                : exceedsCap
                    ? template('investorDialog.amountAbove', { label: String(capLabel).toLowerCase() })
                    : exceedsPaymentSource
                        ? template('personalWithdrawal.sourceInsufficient', { source: paymentSource })
                        : '';
            return (<Modal isOpen={isInvestorTxModalOpen} onClose={() => setIsInvestorTxModalOpen(false)} className="max-w-md bg-surface">
                        <ModalHeader onClose={() => setIsInvestorTxModalOpen(false)}>
                            <ModalTitle className="text-base sm:text-lg">{titleStr}</ModalTitle>
                        </ModalHeader>
                        <ModalContent className="px-4 py-4 sm:px-5 space-y-3">
                            <MoneyField label={t('transactions.amount') as string} value={investorTxAmount} onChange={setInvestorTxAmount} currency="DZD" placeholder="0.00" hint={amountHint} onMax={isWithdrawal ? () => setInvestorTxAmount(maxAmount.toFixed(2)) : undefined} maxDisabled={maxAmount <= 0} error={errorMsg && validAmount ? errorMsg : undefined}/>

                            {investorTxType === 'withdraw_profit' && (<div>
                                    <Label>{t('investorDialog.paymentSource')}</Label>
                                    <Select value={paymentSource} onChange={(event) => setInvestorTxPaymentSource(event.target.value)} className="mt-1">
                                        <option value="" disabled>{t('transactions.walletChoose')}</option>
                                        {isAccountShown('Caisse') && <option value="Caisse">{t('transactions.cash')}</option>}
                                        {isAccountShown('BaridiMob') && <option value="BaridiMob">{t('transactions.baridi')}</option>}
                                        {CUSTOM_CASH_ACCOUNTS.map((account) => (<option key={account.id} value={account.id}>{account.name}</option>))}
                                    </Select>
                                    <p className="mt-1 text-xs text-neutral-500">
                                        {t('investorDialog.availableBalance')}: <span dir="ltr">{formatMoney(paymentSourceBalance, 'DZD')}</span>
                                    </p>
                                </div>)}

                            {investorTxType === 'deposit_capital' && (<div>
                                    <Label>{t('investorDialog.depositDestination')}</Label>
                                    <Select value={paymentSource} onChange={(event) => setInvestorTxPaymentSource(event.target.value)} className="mt-1">
                                        <option value="" disabled>{t('transactions.walletChoose')}</option>
                                        {isAccountShown('Caisse') && <option value="Caisse">{t('transactions.cash')}</option>}
                                        {isAccountShown('BaridiMob') && <option value="BaridiMob">{t('transactions.baridi')}</option>}
                                        {CUSTOM_CASH_ACCOUNTS.map((account) => (<option key={account.id} value={account.id}>{account.name}</option>))}
                                    </Select>
                                    <p className="mt-1 text-xs text-neutral-500">
                                        {t('investorDialog.currentBalance')}: <span dir="ltr">{formatMoney(paymentSourceBalance, 'DZD')}</span>
                                    </p>
                                </div>)}

                            {investorTxType === 'withdraw_capital' && (<div>
                                    <Label>{t('investorDialog.withdrawalSource')}</Label>
                                    <Select value={paymentSource} onChange={(event) => setInvestorTxPaymentSource(event.target.value)} className="mt-1">
                                        <option value="" disabled>{t('transactions.walletChoose')}</option>
                                        {isAccountShown('Caisse') && <option value="Caisse">{t('transactions.cash')}</option>}
                                        {isAccountShown('BaridiMob') && <option value="BaridiMob">{t('transactions.baridi')}</option>}
                                        {CUSTOM_CASH_ACCOUNTS.map((account) => (<option key={account.id} value={account.id}>{account.name}</option>))}
                                    </Select>
                                    <p className="mt-1 text-xs text-neutral-500">
                                        {t('investorDialog.availableBalance')}: <span dir="ltr">{formatMoney(paymentSourceBalance, 'DZD')}</span>
                                    </p>
                                </div>)}

                            {validAmount && selectedInv && (() => {
                    const rows: PreviewRow[] = [
                        { label: capLabel, value: cap, currency: 'DZD' },
                        { label: t('transactions.amount'), value: amt, currency: 'DZD' },
                        { label: nextLabel, value: nextValue, currency: 'DZD', semantic: 'auto', emphasize: true }
                    ];
                    if (investorTxType === 'withdraw_profit') {
                        rows.push({
                            label: template('investorDialog.afterPayment', { source: paymentSource }),
                            value: paymentSourceBalance - amt,
                            currency: 'DZD',
                            semantic: 'auto'
                        });
                    }
                    if (investorTxType === 'deposit_capital') {
                        rows.push({
                            label: template('investorDialog.afterDeposit', { source: paymentSource }),
                            value: paymentSourceBalance + amt,
                            currency: 'DZD',
                            semantic: 'auto'
                        });
                    }
                    if (investorTxType === 'withdraw_capital') {
                        rows.push({
                            label: template('investorDialog.afterWithdrawal', { source: paymentSource }),
                            value: paymentSourceBalance - amt,
                            currency: 'DZD',
                            semantic: 'auto'
                        });
                    }
                    return (<TransactionPreviewCard title={t('investorDialog.summary')} rows={rows} error={(exceedsCap || exceedsPaymentSource) ? errorMsg : undefined}/>);
                })()}
                        </ModalContent>
                        <ModalFooter>
                            <Button onClick={() => setIsInvestorTxModalOpen(false)} variant="outline">
                                {t('common.cancel')}
                            </Button>
                            <Button onClick={handleInvestorTransaction} disabled={isInvalid} title={isInvalid ? errorMsg : undefined}>
                                {t('common.confirm')}
                            </Button>
                        </ModalFooter>
                    </Modal>);
        })()}

            {/* INVESTOR DELETE CONFIRMATION */}
            <ConfirmDialog isOpen={investorToDelete !== null} onClose={() => setInvestorToDelete(null)} onConfirm={() => handleDeleteInvestor(investorToDelete?.id)} title={t('common.confirmDelete')} description={t('investorDialog.deleteInvestorConfirm')} note={t('transactions.irreversibleAction')} confirmLabel={t('common.delete')} cancelLabel={t('common.cancel')}/>

            {/* INVESTOR TRANSACTION DELETE CONFIRMATION */}
            <ConfirmDialog isOpen={investorTxToDelete !== null} onClose={() => setInvestorTxToDelete(null)} onConfirm={handleDeleteInvestorTx} title={t('common.confirmDelete')} description={t('investorDialog.deleteTransactionConfirm')} confirmLabel={t('common.delete')} cancelLabel={t('common.cancel')}/>

            {/* REINVEST PROFIT MODAL */}
            {isReinvestModalOpen && (() => {
            const selectedInv = derivedInvestors.find(i => i.id === selectedInvestorId);
            const availableProfit = selectedInv?.availableProfit || 0;
            const capitalInvested = selectedInv?.capitalInvested || 0;
            const reinvestAmt = parseAndEvaluate(reinvestInput);
            const validAmount = Number.isFinite(reinvestAmt) && reinvestAmt > 0;
            const exceedsAvailable = reinvestAmt > availableProfit;
            const isInvalid = !validAmount || exceedsAvailable;
            const errorMsg = !validAmount
                ? t('common.invalidAmount')
                : exceedsAvailable
                    ? template('investorDialog.amountAbove', { label: String(t('investors.availableProfit')).toLowerCase() })
                    : '';
            return (<Modal isOpen={isReinvestModalOpen} onClose={() => setIsReinvestModalOpen(false)} className="max-w-md bg-surface">
                    <ModalHeader onClose={() => setIsReinvestModalOpen(false)}>
                        <ModalTitle className="text-base sm:text-lg">{t('investorDialog.reinvestTitle')}</ModalTitle>
                    </ModalHeader>
                    <ModalContent className="px-4 py-4 sm:px-5 space-y-3">
                        <MoneyField label={t('investorDialog.amountToReinvest') as string} value={reinvestInput} onChange={setReinvestInput} currency="DZD" placeholder="0.00" hint={<>{t('investorDialog.available')}: <span dir="ltr">{formatMoney(availableProfit, 'DZD')}</span></>} error={validAmount && exceedsAvailable ? errorMsg : undefined}/>
                        <div className="grid grid-cols-2 gap-2">
                            <button type="button" onClick={() => setReinvestInput(availableProfit.toFixed(2))} className="min-h-touch rounded-card bg-primary/10 px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/15">
                                {t('investorDialog.reinvestAll')}
                            </button>
                            <button type="button" onClick={() => setReinvestInput((availableProfit / 2).toFixed(2))} className="min-h-touch rounded-card bg-neutral-100 px-3 py-2 text-sm font-semibold text-neutral-700 transition-colors hover:bg-neutral-200">
                                {t('investorDialog.half')}
                            </button>
                        </div>

                        {validAmount && selectedInv && (<TransactionPreviewCard title={t('investorDialog.summary')} rows={[
                        { label: t('investors.availableProfit'), value: availableProfit, currency: 'DZD' },
                        { label: t('investorDialog.amountToReinvest'), value: reinvestAmt, currency: 'DZD' },
                        { label: t('investorDialog.profitRemaining'), value: availableProfit - reinvestAmt, currency: 'DZD', semantic: 'auto' },
                        { label: t('investorDialog.newCapital'), value: capitalInvested + reinvestAmt, currency: 'DZD', emphasize: true }
                    ]} error={exceedsAvailable ? errorMsg : undefined}/>)}
                    </ModalContent>
                    <ModalFooter>
                        <Button onClick={() => setIsReinvestModalOpen(false)} variant="outline">{t('common.cancel')}</Button>
                        <Button onClick={() => {
                  if (isInvalid) {
                      setAlert(`⚠️ ${errorMsg}`);
                      return;
                  }
                  handleReinvestProfit(selectedInvestorId!, reinvestAmt);
                  setIsReinvestModalOpen(false);
              }} disabled={isInvalid} title={isInvalid ? errorMsg : undefined}>
                            {t('common.confirm')}
                        </Button>
                    </ModalFooter>
                </Modal>);
        })()}
        </>);
}
