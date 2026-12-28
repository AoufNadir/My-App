import React, { useState, useCallback, useMemo } from 'react';
import { SHOWN_CASH_ACCOUNTS, CASH_ACCOUNTS } from '../accounts/cashAccounts';
import { TreasuryTx } from '../types';
import { parseAndEvaluate, now } from '../utils';
import { recordTreasuryShadow } from '../accounting/treasuryShadowDiagnostics';
import { db } from '../firebase';
import { commitLegacyWithReadModelDeltas } from '../readModels/productionSummaryWriter';
import { mustPrepareWriterReadModelDelta } from '../readModels/preparedWriterDeltas';
import { saveErrorAlert } from '../utils/stockLock';
import type { FirestoreDocumentReference } from '../firebase';

interface WalletTransfersDeps {
    fieldBase: string;
    isSaving: boolean;
    setAlert: React.Dispatch<React.SetStateAction<string>>;
    setIsSaving: React.Dispatch<React.SetStateAction<boolean>>;
    t: (key: string) => any;
    treasuryStats: { caisse: number; baridi: number; accounts: Record<string, number>; };
    userDocRef: FirestoreDocumentReference;
}

/** V29-4 (moved from MainApp, unchanged): « Virement interne », its form, its checks and its save. */
export function useWalletTransfers({
    fieldBase, isSaving, setAlert, setIsSaving, t, treasuryStats, userDocRef,
}: WalletTransfersDeps) {
    const [isWalletTransferModalOpen, setIsWalletTransferModalOpen] = useState(false);
    const [walletTransferAmount, setWalletTransferAmount] = useState('');
    // Rule 11: neither wallet is picked in advance.
    const [walletTransferSource, setWalletTransferSource] = useState<string>('');
    const [walletTransferDest, setWalletTransferDest] = useState<string>('');
    const [walletTransferNotes, setWalletTransferNotes] = useState('');
    const setWalletTransferSourceAndSync = useCallback((value: string) => {
        setWalletTransferSource(value);
        // V15-2: with only the Caisse and BaridiMob the other one is the destination; with more, the owner picks it.
        setWalletTransferDest(SHOWN_CASH_ACCOUNTS.length === 2 ? (SHOWN_CASH_ACCOUNTS.find((account) => account.id !== value)?.id ?? '') : '');
    }, []);
    const [editingWalletTransferTx, setEditingWalletTransferTx] = useState<TreasuryTx | null>(null);
    const closeWalletTransferModal = () => {
        setIsWalletTransferModalOpen(false);
        setEditingWalletTransferTx(null);
        setWalletTransferAmount('');
        setWalletTransferNotes('');
        setWalletTransferSource('');
        setWalletTransferDest('');
    };
    const openWalletTransferModal = (txToEdit: TreasuryTx | null = null, prefill?: { amount: string; source: 'Caisse' | 'BaridiMob'; destination: 'Caisse' | 'BaridiMob'; notes: string }) => {
        if (!txToEdit && prefill) {
            // V5-3: a transfer the inventory investigator suggests; it is saved only when the user presses Save.
            setEditingWalletTransferTx(null);
            setWalletTransferSource(prefill.source);
            setWalletTransferDest(prefill.destination);
            setWalletTransferAmount(prefill.amount);
            setWalletTransferNotes(prefill.notes);
        }
        else if (txToEdit) {
            const nextSource = txToEdit.source || 'Caisse';
            const nextDestination = txToEdit.destination || (nextSource === 'Caisse' ? 'BaridiMob' : 'Caisse');
            setEditingWalletTransferTx(txToEdit);
            setWalletTransferSource(nextSource);
            setWalletTransferDest(nextDestination);
            setWalletTransferAmount(Math.abs(Number(txToEdit.amount || 0)).toString());
            setWalletTransferNotes(txToEdit.notes || '');
        }
        else {
            setEditingWalletTransferTx(null);
            setWalletTransferSource(''); // rule 11: the owner picks the source (and with two accounts the destination follows)
            setWalletTransferDest('');
            setWalletTransferAmount('');
            setWalletTransferNotes('');
        }
        setIsWalletTransferModalOpen(true);
    };
    const handleWalletTransfer = async () => {
        const amountInput = parseAndEvaluate(walletTransferAmount);
        const amount = Math.round(amountInput);
        if (isNaN(amountInput) || amount <= 0) {
            setAlert("⚠️ Montant invalide.");
            return;
        }
        if (!walletTransferSource) {
            setAlert('⚠️ Choisissez le portefeuille.');
            return;
        }
        if (walletTransferSource === walletTransferDest) {
            setAlert(t('common.sameSourceDest'));
            return;
        }
        if (!walletTransferDest) {
            setAlert('⚠️ Choisissez le portefeuille.');
            return;
        }
        let sourceBalance = Number(treasuryStats.accounts?.[walletTransferSource] ?? 0);
        if (editingWalletTransferTx) {
            if (editingWalletTransferTx.source === walletTransferSource)
                sourceBalance += editingWalletTransferTx.amount;
            if (editingWalletTransferTx.destination === walletTransferSource)
                sourceBalance -= editingWalletTransferTx.amount;
        }
        if (amount > sourceBalance) {
            setAlert(t('common.insufficientBalance'));
            return;
        }
        setIsSaving(true);
        try {
            const ts = Date.now();
            const { date, time } = now();
            const payload = {
                type: 'Transfer',
                source: walletTransferSource,
                destination: walletTransferDest,
                asset: `From ${walletTransferSource} to ${walletTransferDest}`,
                amount,
                notes: walletTransferNotes || 'Transfert interne',
                date, time, timestamp: ts
            };
            const builtIn = (id: unknown) => id === 'Caisse' || id === 'BaridiMob';
            if (builtIn(walletTransferSource) && builtIn(walletTransferDest)) recordTreasuryShadow({
                operationId: `shadow:wallet-transfer:${editingWalletTransferTx?.id || ts}`,
                actorUid: userDocRef.id,
                effectiveAt: ts,
                kind: 'treasury_transfer',
                from: walletTransferSource,
                to: walletTransferDest,
                amountDzd: amount,
            }, [{ type: 'Transfer', source: walletTransferSource, destination: walletTransferDest, amount }]);
            const batch = db.batch();
            const txRef = editingWalletTransferTx
                ? userDocRef.collection('treasury_txs').doc(editingWalletTransferTx.id)
                : userDocRef.collection('treasury_txs').doc();
            if (editingWalletTransferTx) {
                batch.update(txRef, payload);
                setAlert("✅ Transfert mis à jour.");
            }
            else {
                batch.set(txRef, payload);
                setAlert("✅ Transfert enregistré.");
            }
            const walletDeltas: Record<string, number> = { Caisse: 0, BaridiMob: 0 };
            if (editingWalletTransferTx) {
                const oldSource = String(editingWalletTransferTx.source ?? 'Caisse');
                const oldDest = String(editingWalletTransferTx.destination ?? 'BaridiMob');
                walletDeltas[oldSource] = walletDeltas[oldSource] ?? 0;
                walletDeltas[oldDest] = walletDeltas[oldDest] ?? 0;
                walletDeltas[oldSource] += Math.abs(Number(editingWalletTransferTx.amount || 0));
                walletDeltas[oldDest] -= Math.abs(Number(editingWalletTransferTx.amount || 0));
            }
            walletDeltas[walletTransferSource] = (walletDeltas[walletTransferSource] ?? 0) - amount;
            walletDeltas[walletTransferDest] = (walletDeltas[walletTransferDest] ?? 0) + amount;
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: [mustPrepareWriterReadModelDelta('treasury.transfer', {
                    operationId: `legacy:treasury.transfer:${txRef.id}:${editingWalletTransferTx ? 'update' : 'create'}`,
                    effectiveAt: ts,
                    payload: { type: 'treasury_transfer', txId: txRef.id, from: walletTransferSource, to: walletTransferDest, amount, previous: editingWalletTransferTx || null },
                    affectedSummaries: ['dashboard_summary', 'treasury_summary', 'financial_summary'],
                    wallets: walletDeltas,
                    recentOperation: { operationId: `legacy:treasury.transfer:${txRef.id}`, source: 'legacy', type: 'Transfert interne', effectiveAt: ts },
                })],
            });
            closeWalletTransferModal();
        }
        catch (e) {
            setAlert(saveErrorAlert(e, "❌ Erreur lors du transfert."));
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleSwapSourceDest = () => { const s = walletTransferSource; const d = walletTransferDest; setWalletTransferSource(d); setWalletTransferDest(s); };
    const getWalletTransferEditableBalance = (account: string) => {
        let balance = Number(treasuryStats.accounts?.[account] ?? 0);
        if (editingWalletTransferTx) {
            if (editingWalletTransferTx.source === account)
                balance += editingWalletTransferTx.amount;
            if (editingWalletTransferTx.destination === account)
                balance -= editingWalletTransferTx.amount;
        }
        return balance;
    };
    const handleWalletTransferMaxClick = () => {
        const max = getWalletTransferEditableBalance(walletTransferSource);
        setWalletTransferAmount(Math.max(0, Math.floor(max)).toString());
    };
    const walletTransferAmountValue = parseAndEvaluate(walletTransferAmount);
    const walletTransferSourceBalance = getWalletTransferEditableBalance(walletTransferSource);
    const isWalletTransferInvalid = isSaving
        || !walletTransferAmount
        || isNaN(walletTransferAmountValue)
        || walletTransferAmountValue <= 0
        || walletTransferAmountValue > walletTransferSourceBalance
        || !walletTransferSource
        || !walletTransferDest
        || walletTransferSource === walletTransferDest;
    const walletTransferDialogProps = useMemo(() => ({
        isOpen: isWalletTransferModalOpen, onClose: closeWalletTransferModal, fieldBase,
        amount: walletTransferAmount, setAmount: setWalletTransferAmount, source: walletTransferSource, setSource: setWalletTransferSourceAndSync,
        destination: walletTransferDest, setDestination: setWalletTransferDest, notes: walletTransferNotes, setNotes: setWalletTransferNotes,
        onMax: handleWalletTransferMaxClick, onSwap: handleSwapSourceDest, onConfirm: handleWalletTransfer, isInvalid: isWalletTransferInvalid,
        isSaving, caisseBalance: getWalletTransferEditableBalance('Caisse'), baridiBalance: getWalletTransferEditableBalance('BaridiMob'), balances: Object.fromEntries(CASH_ACCOUNTS.map((account) => [account.id, getWalletTransferEditableBalance(account.id)])), title: editingWalletTransferTx ? `${t('common.edit')} ${t('transactions.internalTransferShort')}` : t('transactions.internalTransferShort'),
        subtitle: SHOWN_CASH_ACCOUNTS.length === 2 && CASH_ACCOUNTS.length === 2 ? `${t('transactions.cash')} ↔ ${t('transactions.baridi')}` : SHOWN_CASH_ACCOUNTS.map((account) => (account.id === 'Caisse' ? t('transactions.cash') : account.name)).join(' · '), amountLabel: t('transactions.amount'), fromLabel: t('transactions.from'),
        toLabel: t('transactions.to'), sourceLabel: t('common.source'), destinationLabel: t('common.destination'),
        notesOptionalLabel: t('common.notesOptional'), sameAccountErrorText: t('formErrors.sameWallet'),
        processingText: t('common.processing'), confirmText: editingWalletTransferTx ? t('common.save') : t('transactions.confirmTransfer')
    }), [isWalletTransferModalOpen, closeWalletTransferModal, fieldBase, walletTransferAmount, walletTransferSource, walletTransferDest, walletTransferNotes, setWalletTransferSourceAndSync, handleWalletTransferMaxClick, handleSwapSourceDest, handleWalletTransfer, isWalletTransferInvalid, isSaving, editingWalletTransferTx, treasuryStats.caisse, treasuryStats.baridi, t]);
    return {
        isWalletTransferModalOpen, openWalletTransferModal, walletTransferDialogProps,
    };
}
