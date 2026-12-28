import { useState, useMemo } from 'react';
import { ClientTransactionDzd, ClientDzd } from '../types';
import { parseAndEvaluate, now } from '../utils';
import { db, type FirestoreDocumentReference } from '../firebase';
import { recordClientShadow } from '../accounting/clientShadowDiagnostics';
import { clientPositionFromLegacyRows } from '../accounting/clientShadowLegacyAdapter';
import { combineClientPositionDeltas, transitionClientBalanceDelta } from '../readModels/readModelDeltas';
import { mustPrepareWriterReadModelDelta } from '../readModels/preparedWriterDeltas';
import { commitLegacyWithReadModelDeltas } from '../readModels/productionSummaryWriter';
import { saveErrorAlert } from '../utils/stockLock';
import { transferStamp } from '../utils/transferStamp';

interface ClientTransfersDeps {
    clientTransactionsDzd: ClientTransactionDzd[];
    clientsDzd: ClientDzd[];
    isSaving: boolean;
    offerSendToClient: (message: string, client: ClientDzd, then?: ClientDzd[]) => void;
    setAlert: (msg: string) => void;
    setIsSaving: React.Dispatch<React.SetStateAction<boolean>>;
    userDocRef: FirestoreDocumentReference;
}

/** V29-4 (moved from useTransactionHandlers, unchanged): a transfer between two clients, new or edited. */
export function useClientTransfers({
    clientTransactionsDzd, clientsDzd, isSaving, offerSendToClient, setAlert, setIsSaving, userDocRef,
}: ClientTransfersDeps) {
    // Transfer State
    const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
    const [transferAmount, setTransferAmount] = useState('');
    const [transferFromClientId, setTransferFromClientId] = useState('');
    const [transferToClientId, setTransferToClientId] = useState('');
    const [transferNotes, setTransferNotes] = useState('');
    const [transferDate, setTransferDate] = useState('');
    const [transferTime, setTransferTime] = useState('');
    const [editingTransferTx, setEditingTransferTx] = useState<ClientTransactionDzd | null>(null);
    // Transfer Balance Logic
    const getClientBalance = (clientId: string): number => {
        return clientTransactionsDzd
            .filter(tx => tx.clientId === clientId && tx.affectsBalance !== false)
            .reduce((acc, tx) => acc + tx.montant, 0);
    };
    const transferFromBalance = useMemo(() => {
        if (!transferFromClientId)
            return 0;
        return getClientBalance(transferFromClientId);
    }, [transferFromClientId, clientTransactionsDzd]);
    const transferToBalance = useMemo(() => {
        if (!transferToClientId)
            return 0;
        return getClientBalance(transferToClientId);
    }, [transferToClientId, clientTransactionsDzd]);
    const findTransferCounterpart = (tx: ClientTransactionDzd) => {
        if (tx.type !== 'Transfert Sortant' && tx.type !== 'Transfert Entrant')
            return null;
        const counterpartType = tx.type === 'Transfert Sortant' ? 'Transfert Entrant' : 'Transfert Sortant';
        const counterpartAmount = -tx.montant;
        const candidates = clientTransactionsDzd.filter((candidate) => candidate.id !== tx.id
            && candidate.clientId !== tx.clientId
            && candidate.type === counterpartType
            && candidate.date === tx.date
            && candidate.time === tx.time
            && Math.abs(candidate.montant - counterpartAmount) <= 0.01
            && Math.abs(candidate.timestamp - tx.timestamp) <= 1);
        if (candidates.length === 0)
            return null;
        return [...candidates].sort((left, right) => Math.abs(left.timestamp - tx.timestamp) - Math.abs(right.timestamp - tx.timestamp))[0];
    };
    const resetTransferForm = () => {
        setEditingTransferTx(null);
        setTransferAmount('');
        setTransferFromClientId('');
        setTransferToClientId('');
        setTransferNotes('');
        setTransferDate('');
        setTransferTime('');
    };
    const closeTransferModal = () => {
        setIsTransferModalOpen(false);
        resetTransferForm();
    };
    const openTransferModal = (txToEdit: ClientTransactionDzd | null = null) => {
        if (!txToEdit) {
            resetTransferForm();
            setIsTransferModalOpen(true);
            return;
        }
        const counterpart = findTransferCounterpart(txToEdit);
        if (!counterpart) {
            setAlert('⚠️ Impossible de retrouver le transfert lié.');
            return;
        }
        const outgoingTx = txToEdit.type === 'Transfert Sortant' ? txToEdit : counterpart;
        const incomingTx = outgoingTx.id === txToEdit.id ? counterpart : txToEdit;
        setEditingTransferTx(outgoingTx);
        setTransferFromClientId(outgoingTx.clientId);
        setTransferToClientId(incomingTx.clientId);
        setTransferAmount(Math.abs(outgoingTx.montant).toString());
        setTransferNotes(outgoingTx.notes || incomingTx.notes || '');
        // V13-7 (audit): the editor opens on the transfer's own date and time, not empty fields.
        const [day, month, year] = String(outgoingTx.date || '').split('/');
        setTransferDate(year && month && day ? `${year}-${month}-${day}` : '');
        setTransferTime(String(outgoingTx.time || '').slice(0, 5));
        setIsTransferModalOpen(true);
    };
    const handleSaveTransfer = async () => {
        if (isSaving)
            return;
        const amt = parseAndEvaluate(transferAmount);
        if (amt <= 0 || !transferFromClientId || !transferToClientId || transferFromClientId === transferToClientId) {
            setAlert('⚠️ Paramètres de transfert invalides.');
            return;
        }
        setIsSaving(true);
        try {
            const { date, time, timestamp } = now();
            const batch = db.batch();
            const note = transferNotes.trim();
            const outgoingTransferRef = userDocRef.collection('dzd_client_txs').doc();
            const incomingTransferRef = userDocRef.collection('dzd_client_txs').doc();
            // Source (De) advances money -> Credit (+amt)
            batch.set(outgoingTransferRef, {
                clientId: transferFromClientId, timestamp, date, time, montant: amt,
                type: 'Transfert Sortant', notes: note,
                paymentMethod: 'Crédit'
            });
            // Destination (À) receives benefit -> Debit (-amt)
            batch.set(incomingTransferRef, {
                clientId: transferToClientId, timestamp: timestamp + 1, date, time, montant: -amt,
                type: 'Transfert Entrant', notes: note,
                paymentMethod: 'Crédit', linkedTxId: outgoingTransferRef.id
            });
            recordClientShadow({
                operationId: `shadow:client-advance-transfer:${transferFromClientId}:${transferToClientId}:${timestamp}`,
                actorUid: userDocRef.id,
                effectiveAt: timestamp,
                kind: 'client_advance_transfer',
                fromClientId: transferFromClientId,
                toClientId: transferToClientId,
                amountDzd: amt,
                fromPositionBefore: clientPositionFromLegacyRows(clientTransactionsDzd, transferFromClientId, timestamp),
                toPositionBefore: clientPositionFromLegacyRows(clientTransactionsDzd, transferToClientId, timestamp),
            }, { clientDeltas: { [transferFromClientId]: -amt, [transferToClientId]: amt }, clientAdvanceDzd: 0 });
            const fromBefore = clientPositionFromLegacyRows(clientTransactionsDzd, transferFromClientId, timestamp).balanceDzd;
            const toBefore = clientPositionFromLegacyRows(clientTransactionsDzd, transferToClientId, timestamp).balanceDzd;
            const clientsDelta = combineClientPositionDeltas([
                transitionClientBalanceDelta(fromBefore, fromBefore + amt),
                transitionClientBalanceDelta(toBefore, toBefore - amt),
            ]);
            const readModelDelta = mustPrepareWriterReadModelDelta('clients.transfer', {
                operationId: `legacy:clients.transfer:${outgoingTransferRef.id}`,
                effectiveAt: timestamp,
                payload: { type: 'client_transfer', fromClientId: transferFromClientId, toClientId: transferToClientId, amount: amt, outgoingId: outgoingTransferRef.id, incomingId: incomingTransferRef.id },
                affectedSummaries: ['dashboard_summary', 'clients_summary', 'financial_summary'],
                clients: clientsDelta,
                recentOperation: {
                    operationId: `legacy:clients.transfer:${outgoingTransferRef.id}`,
                    source: 'legacy',
                    type: 'Transfert client',
                    effectiveAt: timestamp,
                },
            });
            await commitLegacyWithReadModelDeltas({ userDocRef, batch, deltas: [readModelDelta] });
            { const from = clientsDzd.find((c) => c.id === transferFromClientId); const to = clientsDzd.filter((c) => c.id === transferToClientId); if (from && offerSendToClient) offerSendToClient('✅ Transfert réussi.', from, to); else setAlert('✅ Transfert réussi.'); } // V25-2
            setIsTransferModalOpen(false);
            setTransferAmount('');
            setTransferFromClientId('');
            setTransferToClientId('');
            setTransferNotes('');
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors du transfert.'));
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleSaveTransferWithEditing = async () => {
        if (isSaving)
            return;
        const amt = parseAndEvaluate(transferAmount);
        if (amt <= 0 || !transferFromClientId || !transferToClientId || transferFromClientId === transferToClientId) {
            setAlert('⚠️ Paramètres de transfert invalides.');
            return;
        }
        if (!editingTransferTx) {
            await handleSaveTransfer();
            return;
        }
        setIsSaving(true);
        try {
            const counterpart = findTransferCounterpart(editingTransferTx);
            if (!counterpart) {
                setAlert('⚠️ Impossible de retrouver le transfert lié.');
                return;
            }
            // Both rows move together: the date typed in the window (V13-6, it was shown but never saved), else the old one.
            const stamp = transferStamp(transferDate, transferTime);
            if (stamp && stamp.timestamp > Date.now()) {
                setAlert('⚠️ La date ne peut pas être dans le futur.');
                return;
            }
            // Unchanged date and time (as the editor now opens on them): the rows keep their exact moment.
            const sameMoment = stamp && stamp.date === editingTransferTx.date && stamp.time === String(editingTransferTx.time || '').slice(0, 5);
            const moved = stamp && !sameMoment && stamp.timestamp !== Number(editingTransferTx.timestamp)
                ? { date: stamp.date, time: stamp.time, timestamp: stamp.timestamp } : null;
            const batch = db.batch();
            const note = transferNotes.trim();
            batch.update(userDocRef.collection('dzd_client_txs').doc(editingTransferTx.id), {
                clientId: transferFromClientId,
                montant: amt,
                type: 'Transfert Sortant',
                notes: note,
                paymentMethod: 'Crédit',
                ...(moved ?? {})
            });
            batch.update(userDocRef.collection('dzd_client_txs').doc(counterpart.id), {
                clientId: transferToClientId,
                montant: -amt,
                type: 'Transfert Entrant',
                notes: note,
                paymentMethod: 'Crédit',
                linkedTxId: editingTransferTx.id,
                ...(moved ? { ...moved, timestamp: moved.timestamp + 1 } : {})
            });
            await commitLegacyWithReadModelDeltas({ userDocRef, batch, deltas: [] });
            { const from = clientsDzd.find((c) => c.id === transferFromClientId); const to = clientsDzd.filter((c) => c.id === transferToClientId); if (from && offerSendToClient) offerSendToClient('✅ Transfert mis à jour.', from, to); else setAlert('✅ Transfert mis à jour.'); } // V25-2
            closeTransferModal();
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors du transfert.'));
        }
        finally {
            setIsSaving(false);
        }
    };
    return {
        isTransferModalOpen, setIsTransferModalOpen, transferAmount, setTransferAmount, transferFromClientId, setTransferFromClientId,
        transferToClientId, setTransferToClientId, transferNotes, setTransferNotes, transferDate, setTransferDate, transferTime,
        setTransferTime, editingTransferTx, transferFromBalance, transferToBalance, closeTransferModal, openTransferModal,
        handleSaveTransferWithEditing,
    };
}
