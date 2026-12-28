import React, { useState } from 'react';
import { TreasuryTx, ClientTransactionDzd, InvestorTransaction, Investor } from '../types';
import { db } from '../firebase';
import { recordTreasuryLegacyDeletionShadow } from '../accounting/treasuryShadowDiagnostics';
import { commitLegacyWithReadModelDeltas } from '../readModels/productionSummaryWriter';
import { saveErrorAlert } from '../utils/stockLock';
import { reopenAfterMoveUndone } from '../utils/investorExit';
import { investorResetForDeletedRow } from '../utils/managerCapital';
import type { FirestoreDocumentReference } from '../firebase';

interface DeleteConfirmsDeps {
    clientTransactionsDzd: ClientTransactionDzd[];
    clientTxToDelete: ClientTransactionDzd;
    findClientTransferCounterpartInState: (tx: ClientTransactionDzd | null) => ClientTransactionDzd;
    handleDeleteTx: (txId: string, type: 'usdt_tx' | 'client_tx' | 'treasury_tx' | 'asset_tx') => Promise<void>;
    investorTransactions: InvestorTransaction[];
    investorTxToDelete: InvestorTransaction;
    investors: Investor[];
    setAlert: React.Dispatch<React.SetStateAction<string>>;
    setClientTxToDelete: React.Dispatch<React.SetStateAction<ClientTransactionDzd>>;
    setInvestorTxToDelete: React.Dispatch<React.SetStateAction<InvestorTransaction>>;
    setIsSaving: React.Dispatch<React.SetStateAction<boolean>>;
    userDocRef: FirestoreDocumentReference;
}

/** V29-4 (moved from MainApp, unchanged): what « Supprimer » does once confirmed, for treasury, client and investor rows. */
export function useDeleteConfirms({
    clientTransactionsDzd, clientTxToDelete, findClientTransferCounterpartInState, handleDeleteTx, investorTransactions,
    investorTxToDelete, investors, setAlert, setClientTxToDelete, setInvestorTxToDelete, setIsSaving, userDocRef,
}: DeleteConfirmsDeps) {
    const [treasuryTxToDelete, setTreasuryTxToDelete] = useState<TreasuryTx | null>(null);
    const handleDeleteTreasuryTxConfirm = async () => {
        if (!treasuryTxToDelete)
            return;
        if (treasuryTxToDelete.origin === 'investor_profit_withdrawal' && treasuryTxToDelete.linkedInvestorTxId) {
            setIsSaving(true);
            try {
                const batch = db.batch();
                recordTreasuryLegacyDeletionShadow({
                    operationId: `shadow:treasury-delete:${treasuryTxToDelete.id}`,
                    actorUid: userDocRef.id,
                    effectiveAt: Date.now(),
                    row: treasuryTxToDelete,
                });
                batch.delete(userDocRef.collection('treasury_txs').doc(treasuryTxToDelete.id));
                batch.delete(userDocRef.collection('investor_transactions').doc(treasuryTxToDelete.linkedInvestorTxId));
                await commitLegacyWithReadModelDeltas({
                    userDocRef,
                    batch,
                    deltas: [],
                });
                setAlert('✅ Retrait investisseur supprimé.');
            }
            catch (e) {
                console.error(e);
                setAlert(saveErrorAlert(e, '❌ Erreur pendant la suppression.'));
            }
            finally {
                setIsSaving(false);
                setTreasuryTxToDelete(null);
            }
            return;
        }
        // A treasury row that belongs to an operation (a sale, a client payment, an old service) is deleted with it:
        // applyTransactionDelete finds the parent (transactionService.resolveDeletionTarget).
        await handleDeleteTx(treasuryTxToDelete.id, 'treasury_tx');
        setTreasuryTxToDelete(null);
    };
    const handleDeleteClientTxConfirm = async () => {
        if (!clientTxToDelete)
            return;
        if (clientTxToDelete.type === 'Transfert Sortant' || clientTxToDelete.type === 'Transfert Entrant') {
            const counterpart = findClientTransferCounterpartInState(clientTxToDelete);
            setIsSaving(true);
            try {
                const batch = db.batch();
                batch.delete(userDocRef.collection('dzd_client_txs').doc(clientTxToDelete.id));
                if (counterpart) {
                    batch.delete(userDocRef.collection('dzd_client_txs').doc(counterpart.id));
                }
                await commitLegacyWithReadModelDeltas({
                    userDocRef,
                    batch,
                    deltas: [],
                });
                setAlert("✅ Transaction supprimée.");
            }
            catch (e) {
                console.error(e);
                setAlert(saveErrorAlert(e, "❌ Erreur lors de la suppression."));
            }
            finally {
                setIsSaving(false);
                setClientTxToDelete(null);
            }
            return;
        }
        await handleDeleteTx(clientTxToDelete.id, 'client_tx');
        setClientTxToDelete(null);
    };
    const handleDeleteInvestorTx = async () => {
        if (!investorTxToDelete)
            return;
        if (investorTxToDelete.origin === 'personal_expense' && investorTxToDelete.linkedTreasuryTxId) {
            const treasuryTxId = investorTxToDelete.linkedTreasuryTxId;
            setInvestorTxToDelete(null);
            await handleDeleteTx(treasuryTxId, 'treasury_tx');
            return;
        }
        setIsSaving(true);
        try {
            const batch = db.batch();
            batch.delete(userDocRef.collection('investor_transactions').doc(investorTxToDelete.id));
            // V28-2: an offset goes as a whole: its other investor row and the client payment.
            if (investorTxToDelete.offsetId) {
                for (const row of investorTransactions) if (row.offsetId === investorTxToDelete.offsetId && row.id !== investorTxToDelete.id) batch.delete(userDocRef.collection('investor_transactions').doc(row.id));
                for (const row of clientTransactionsDzd) if ((row as { offsetId?: string }).offsetId === investorTxToDelete.offsetId) batch.delete(userDocRef.collection('dzd_client_txs').doc(row.id));
                // V28-3: undoing a move to the client account reopens the investor.
                const moved = investors.find((investor) => investor.id === investorTxToDelete.investorId);
                const reopened = moved ? reopenAfterMoveUndone(moved) : null;
                if (moved && reopened) batch.update(userDocRef.collection('investors').doc(moved.id), reopened);
            }
            if (investorTxToDelete.linkedTreasuryTxId) {
                batch.delete(userDocRef.collection('treasury_txs').doc(investorTxToDelete.linkedTreasuryTxId));
            }
            const owner = investors.find((investor) => investor.id === investorTxToDelete.investorId);
            const profileReset = owner ? investorResetForDeletedRow(investorTxToDelete, owner, investorTransactions) : null;
            if (owner && profileReset) {
                batch.update(userDocRef.collection('investors').doc(owner.id), profileReset);
            }
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: [],
            });
            setAlert('✅ Transaction investisseur supprimée.');
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur pendant la suppression.'));
        }
        finally {
            setIsSaving(false);
            setInvestorTxToDelete(null);
        }
    };
    return {
        treasuryTxToDelete, setTreasuryTxToDelete, handleDeleteTreasuryTxConfirm, handleDeleteClientTxConfirm, handleDeleteInvestorTx,
    };
}
