import { memo } from 'react';
import { Modal, ModalContent, ModalHeader, ModalTitle, ModalFooter } from '../ui/Modal';
import { Label } from '../ui/Label';
import { Input } from '../ui/Input';
import { Textarea } from '../ui/Textarea';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { NumberInput } from '../ui/NumberInput';
import { SegmentedControl } from '../ui/SegmentedControl';
import type { ClientDuplicateField, ClientDuplicateMatch } from '../../utils/clientRegistry';
import { CLIENT_WALLET_NETWORKS, emptyClientWalletInput, type ClientWalletNetwork } from '../../utils/clientWallets';
type MainClientCrudDialogsProps = Record<string, any>;
const CLIENT_GROUPS = ['Retail', 'Gros compte', 'OTC', 'Particulier', 'Entreprise', 'Autre'];
// How an address begins on each network, shown in the empty field.
const WALLET_PLACEHOLDERS: Partial<Record<ClientWalletNetwork, string>> = { TRC20: 'T…', BEP20: '0x…' };
const NO_WALLET_TEXTS = emptyClientWalletInput();
const DUPLICATE_FIELD_LABEL_KEYS: Record<ClientDuplicateField, string> = {
    name: 'clients.duplicateSameName',
    phone: 'clients.duplicateSamePhone',
    redotpayId: 'clients.duplicateSameRedotpay',
    binanceEmail: 'clients.duplicateSameBinance',
};

function MainClientCrudDialogsComponent({ txToDelete, setTxToDelete, t, handleDeleteConfirm, clientTxToDelete, setClientTxToDelete, handleDeleteClientTxConfirm, isClientModalOpen, setIsClientModalOpen, editingClient, clientFullName, setClientFullName, clientPhone, setClientPhone, clientRedotpayId, setClientRedotpayId, clientBinanceEmail, setClientBinanceEmail, clientWallets, setClientWallets, clientNotes, setClientNotes, clientCreditLimit, setClientCreditLimit, clientGroup, setClientGroup, clientUsualChannel = '', setClientUsualChannel, clientIsFournisseur, setClientIsFournisseur, clientIsP2P = false, setClientIsP2P, clientIsAgent = false, setClientIsAgent, initialBalance, setInitialBalance, handleSaveClient, clientDuplicateMatches, confirmSaveClientDespiteDuplicates, cancelClientDuplicateWarning, restoreArchivedClient, closeClientModal, clientToDelete, clientDeleteMode, setClientToDelete, handleDeleteClient, isSaving = false }: MainClientCrudDialogsProps) {
    const duplicateMatches: ClientDuplicateMatch[] = clientDuplicateMatches || [];
    const walletTexts = clientWallets || NO_WALLET_TEXTS;
    const isBlockedClientDelete = clientDeleteMode === 'blocked';
    const isBalanceOnlyClientDelete = clientDeleteMode === 'balance_only';
    const isClientOnlyCleanupDelete = clientDeleteMode === 'client_only_cleanup';
    const clientDeleteTitle = t(isBlockedClientDelete
        ? 'clients.deleteBlockedTitle'
        : isBalanceOnlyClientDelete
            ? 'clients.deleteDuplicateTitle'
            : isClientOnlyCleanupDelete
                ? 'clients.deleteClientOnlyTitle'
                : 'clients.deleteTitle');
    const clientDeleteMessage = t(isBlockedClientDelete
        ? 'clients.deleteBlockedBody'
        : isBalanceOnlyClientDelete
            ? 'clients.deleteDuplicateBody'
            : isClientOnlyCleanupDelete
                ? 'clients.deleteClientOnlyBody'
                : 'clients.deleteBody');
    const clientDeleteWarning = t(isBlockedClientDelete
        ? 'clients.deleteBlockedNote'
        : isBalanceOnlyClientDelete
            ? 'clients.deleteDuplicateNote'
            : isClientOnlyCleanupDelete
                ? 'clients.deleteClientOnlyNote'
                : 'clients.deleteNote');
    return (<>
            {/* Delete portfolio tx confirmation */}
            <ConfirmDialog isOpen={txToDelete !== null} onClose={() => setTxToDelete(null)} onConfirm={handleDeleteConfirm} title={t('transactions.deleteTransaction')} description={t('transactions.confirmDeleteTx')} note={t('transactions.undoableDelete')} confirmLabel={t('common.delete')} cancelLabel={t('common.cancel')}/>

            {/* Delete client tx confirmation */}
            <ConfirmDialog isOpen={clientTxToDelete !== null} onClose={() => setClientTxToDelete(null)} onConfirm={handleDeleteClientTxConfirm} title={t('transactions.deleteTransaction')} description={t('transactions.confirmDeleteTx')} note={t('transactions.undoableDelete')} confirmLabel={t('common.delete')} cancelLabel={t('common.cancel')}/>

            {/* Create/Edit Client */}
            <Modal isOpen={isClientModalOpen} onClose={() => setIsClientModalOpen(false)} className="max-w-md bg-surface">
                <ModalHeader onClose={() => setIsClientModalOpen(false)}>
                    <ModalTitle className="text-base sm:text-lg">{editingClient ? t('transactions.editClient') : t('transactions.newClient')}</ModalTitle>
                </ModalHeader>
                <ModalContent className="px-4 py-4 sm:px-5 space-y-3">
                    <div><Label>{t('transactions.fullName')}</Label><Input value={clientFullName} onChange={e => setClientFullName(e.target.value)} className="mt-1"/></div>
                    <div><Label>{t('transactions.phone')}</Label><Input type="tel" inputMode="tel" autoComplete="tel" dir="ltr" value={clientPhone} onChange={e => setClientPhone(e.target.value)} className="mt-1 rtl:text-end"/></div>
                    <div><Label>RedotPay ID</Label><Input dir="ltr" value={clientRedotpayId} onChange={e => setClientRedotpayId(e.target.value)} className="mt-1 rtl:text-end"/></div>
                    <div><Label>Binance Email</Label><Input type="email" inputMode="email" dir="ltr" value={clientBinanceEmail} onChange={e => setClientBinanceEmail(e.target.value)} className="mt-1 rtl:text-end"/></div>
                    {CLIENT_WALLET_NETWORKS.map((network) => (<div key={network}>
                            <Label>{t('clients.walletAddressLabel')} {network}</Label>
                            <Input dir="ltr" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} value={walletTexts[network]} onChange={e => setClientWallets((previous: typeof walletTexts) => ({ ...previous, [network]: e.target.value }))} placeholder={WALLET_PLACEHOLDERS[network]} className="mt-1 font-mono text-xs rtl:text-end"/>
                        </div>))}
                    <div>
                        <Label>{t('clients.groupLabel')}</Label>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                            {CLIENT_GROUPS.map(g => (
                                <button key={g} type="button"
                                    onClick={() => setClientGroup(clientGroup === g ? '' : g)}
                                    aria-pressed={clientGroup === g} className={`min-h-9 rounded-full border px-3 text-xs font-bold transition-colors ${clientGroup === g ? 'bg-primary text-white border-primary' : 'border-border text-neutral-600 hover:border-primary/50 hover:text-primary'}`}>
                                    {g}
                                </button>
                            ))}
                        </div>
                    </div>
                    {/* V12-13: a P2P platform account */}
                    {setClientIsP2P && (<div className="flex items-center justify-between rounded-card border border-border bg-surface-muted px-4 py-3">
                        <div>
                            <p className="text-sm font-semibold text-neutral-700">{t('clients.p2pToggle')}</p>
                            <p className="mt-0.5 text-xs text-neutral-500">{t('clients.p2pToggleHint')}</p>
                        </div>
                        <button type="button" onClick={() => setClientIsP2P(!clientIsP2P)}
                            className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none ${clientIsP2P ? 'bg-secondary' : 'bg-neutral-300'}`}
                            aria-pressed={clientIsP2P} aria-label={t('clients.p2pToggle')}>
                            <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition-transform ${clientIsP2P ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'}`}/>
                        </button>
                    </div>)}
                    {setClientIsAgent && (<div className="flex items-center justify-between rounded-card border border-border bg-surface-muted px-4 py-3">
                        <div>
                            <p className="text-sm font-semibold text-neutral-700">{t('clients.agentToggle')}</p>
                            <p className="mt-0.5 text-xs text-neutral-500">{t('clients.agentToggleHint')}</p>
                        </div>
                        <button type="button" onClick={() => setClientIsAgent(!clientIsAgent)}
                            className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none ${clientIsAgent ? 'bg-secondary' : 'bg-neutral-300'}`}
                            aria-pressed={clientIsAgent} aria-label={t('clients.agentToggle')}>
                            <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition-transform ${clientIsAgent ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'}`}/>
                        </button>
                    </div>)}
                    {/* Fournisseur toggle */}
                    <div className="flex items-center justify-between rounded-card border border-border bg-surface-muted px-4 py-3">
                        <div>
                            <p className="text-sm font-semibold text-neutral-700">{t('clients.supplierToggle')}</p>
                            <p className="mt-0.5 text-xs text-neutral-500">{t('clients.supplierToggleHint')}</p>
                        </div>
                        <button type="button"
                            onClick={() => setClientIsFournisseur(!clientIsFournisseur)}
                            className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none ${clientIsFournisseur ? 'bg-secondary' : 'bg-neutral-300'}`}
                            aria-pressed={clientIsFournisseur} aria-label={t('clients.supplierToggle')}>
                            <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition-transform ${clientIsFournisseur ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'}`}/>
                        </button>
                    </div>
                    <div>
                        <Label>{t('clients.privateNotes')}</Label>
                        <Textarea value={clientNotes} onChange={e => setClientNotes(e.target.value)} className="mt-1 resize-none text-sm" rows={3} placeholder={t('clients.notesPlaceholder')}/>
                    </div>
                    <div>
                        <Label>{t('clients.creditLimit')} (DZD)</Label>
                        <NumberInput value={clientCreditLimit} onChange={e => setClientCreditLimit(e.target.value)} className="mt-1" placeholder={t('clients.creditLimitPlaceholder')}/>
                        <p className="mt-1 text-xs text-neutral-400">{t('clients.creditLimitHint')}</p>
                    </div>
                    {setClientUsualChannel && (<div>
                        <Label>{t('clients.usualChannel')}</Label>
                        <SegmentedControl size="md" className="mt-1" ariaLabel={t('clients.usualChannel') as string} value={clientUsualChannel === 'cash' || clientUsualChannel === 'baridi' ? clientUsualChannel : 'none'} onChange={(id) => setClientUsualChannel(id === 'none' ? '' : id)} options={[
                            { id: 'none', label: t('clients.usualChannelNone') },
                            { id: 'cash', label: t('transactions.cash'), tone: 'profit' },
                            { id: 'baridi', label: t('transactions.baridi'), tone: 'primary' },
                        ]}/>
                        <p className="mt-1 text-xs text-neutral-400">{t('clients.usualChannelHint')}</p>
                    </div>)}
                    {!editingClient && (<div>
                            <Label>{t('transactions.initialBalance')} ({t('common.dinar')})</Label>
                            <NumberInput value={initialBalance} onChange={e => setInitialBalance(e.target.value)} className="mt-1" placeholder="0.00"/>
                        </div>)}
                </ModalContent>
                <ModalFooter>
                    <Button onClick={() => setIsClientModalOpen(false)} variant="outline">{t('common.cancel')}</Button>
                    <Button onClick={handleSaveClient} disabled={isSaving}>{t('common.save')}</Button>
                </ModalFooter>
            </Modal>

            {/* Duplicate client warning */}
            <Modal isOpen={isClientModalOpen && duplicateMatches.length > 0} onClose={cancelClientDuplicateWarning} className="max-w-sm bg-surface">
                <ModalHeader onClose={cancelClientDuplicateWarning}>
                    <ModalTitle className="text-base sm:text-lg">{t('clients.duplicateTitle')}</ModalTitle>
                </ModalHeader>
                <ModalContent className="px-4 py-4 sm:px-5 space-y-2">
                    {duplicateMatches.map(({ client, fields, archived }) => (<div key={client.id} className="rounded-card border border-border bg-surface-muted px-3 py-2">
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-bold text-neutral-800">{client.fullName || client.nom}</p>
                                {archived && (<span className="rounded-full bg-neutral-200 px-2 py-0.5 text-xs font-bold text-neutral-600">{t('clients.duplicateDeleted')}</span>)}
                            </div>
                            <p dir="ltr" className="text-xs text-neutral-500 rtl:text-end">{[client.phone, client.redotpayId, client.binanceEmail].filter(Boolean).join(' · ')}</p>
                            <p className="mt-1 text-xs font-semibold text-warning">{fields.map((field) => t(DUPLICATE_FIELD_LABEL_KEYS[field])).join(' · ')}</p>
                            {archived && (<Button onClick={() => restoreArchivedClient(client.id)} disabled={isSaving} className="mt-2 w-full rounded-card bg-primary/10 py-2 text-xs font-bold text-primary hover:bg-primary/20">{t('clients.duplicateRestore')}</Button>)}
                        </div>))}
                </ModalContent>
                <ModalFooter>
                    <Button onClick={closeClientModal} variant="outline">{t('clients.duplicateUseExisting')}</Button>
                    <Button onClick={confirmSaveClientDespiteDuplicates} disabled={isSaving}>{t('clients.duplicateSaveAnyway')}</Button>
                </ModalFooter>
            </Modal>

            {/* Delete client confirmation */}
            <ConfirmDialog isOpen={clientToDelete !== null} onClose={() => setClientToDelete(null)} onConfirm={handleDeleteClient} title={clientDeleteTitle} description={clientDeleteMessage} note={clientDeleteWarning} confirmLabel={t('transactions.confirmDelete')} cancelLabel={t('common.cancel')} hideConfirm={isBlockedClientDelete}/>
        </>);
}
export const areMainClientCrudDialogsPropsEqual = (prev: MainClientCrudDialogsProps, next: MainClientCrudDialogsProps) => {
    const prevTxDeleteOpen = prev.txToDelete !== null;
    const nextTxDeleteOpen = next.txToDelete !== null;
    const prevClientTxDeleteOpen = prev.clientTxToDelete !== null;
    const nextClientTxDeleteOpen = next.clientTxToDelete !== null;
    const prevClientDeleteOpen = prev.clientToDelete !== null;
    const nextClientDeleteOpen = next.clientToDelete !== null;
    if (prevTxDeleteOpen !== nextTxDeleteOpen
        || prevClientTxDeleteOpen !== nextClientTxDeleteOpen
        || prev.isClientModalOpen !== next.isClientModalOpen
        || prevClientDeleteOpen !== nextClientDeleteOpen
        || prev.isSaving !== next.isSaving) {
        return false;
    }
    if (nextTxDeleteOpen && prev.txToDelete !== next.txToDelete)
        return false;
    if (nextClientTxDeleteOpen && prev.clientTxToDelete !== next.clientTxToDelete)
        return false;
    if (nextClientDeleteOpen && prev.clientToDelete !== next.clientToDelete)
        return false;
    if (prev.clientDeleteMode !== next.clientDeleteMode)
        return false;
    if (next.isClientModalOpen) {
        return (prev.editingClient === next.editingClient
            && prev.clientFullName === next.clientFullName
            && prev.clientPhone === next.clientPhone
            && prev.clientRedotpayId === next.clientRedotpayId
            && prev.clientBinanceEmail === next.clientBinanceEmail
            && prev.clientWallets === next.clientWallets
            && prev.clientNotes === next.clientNotes
            && prev.clientCreditLimit === next.clientCreditLimit
            && prev.clientGroup === next.clientGroup
            && prev.clientUsualChannel === next.clientUsualChannel
            && prev.clientIsFournisseur === next.clientIsFournisseur
            && prev.clientIsP2P === next.clientIsP2P
            && prev.clientIsAgent === next.clientIsAgent
            && prev.initialBalance === next.initialBalance
            && prev.clientDuplicateMatches === next.clientDuplicateMatches);
    }
    return true;
};
export const MainClientCrudDialogs = memo(MainClientCrudDialogsComponent, areMainClientCrudDialogsPropsEqual);
