import React, { useState } from 'react';
import { TreasuryCard } from '../types';
import { parseAndEvaluate } from '../utils';
import { db } from '../firebase';
import { commitLegacyWithReadModelDeltas } from '../readModels/productionSummaryWriter';
import { mustPrepareWriterReadModelDelta } from '../readModels/preparedWriterDeltas';
import { saveErrorAlert } from '../utils/stockLock';
import type { FirestoreDocumentReference } from '../firebase';

interface TreasuryCardsDeps {
    setAlert: React.Dispatch<React.SetStateAction<string>>;
    setIsSaving: React.Dispatch<React.SetStateAction<boolean>>;
    t: (key: string) => any;
    userDocRef: FirestoreDocumentReference;
}

/** V29-4 (moved from MainApp, unchanged): the treasury's cards, added, edited and deleted. */
export function useTreasuryCards({
    setAlert, setIsSaving, t, userDocRef,
}: TreasuryCardsDeps) {
    const [isTreasuryCardModalOpen, setIsTreasuryCardModalOpen] = useState(false);
    const [editingTreasuryCard, setEditingTreasuryCard] = useState<TreasuryCard | null>(null);
    const [treasuryCardName, setTreasuryCardName] = useState('');
    const [treasuryCardValue, setTreasuryCardValue] = useState('');
    const [treasuryCardNotes, setTreasuryCardNotes] = useState('');
    const [treasuryCardToDelete, setTreasuryCardToDelete] = useState<TreasuryCard | null>(null);
    const openTreasuryCardModal = (card: TreasuryCard | null = null) => {
        setEditingTreasuryCard(card);
        setTreasuryCardName(card ? card.name : '');
        setTreasuryCardValue(card ? card.value.toString() : '');
        setTreasuryCardNotes(card?.notes || '');
        setIsTreasuryCardModalOpen(true);
    };
    const handleSaveTreasuryCard = async () => {
        const name = treasuryCardName.trim();
        const value = parseAndEvaluate(treasuryCardValue);
        const notes = treasuryCardNotes.trim();
        if (!name) {
            setAlert(`⚠️ ${t('common.fillAllFields')}`);
            return;
        }
        if (isNaN(value) || value < 0) {
            setAlert(`⚠️ ${t('common.invalidAmount')}`);
            return;
        }
        setIsSaving(true);
        try {
            const payload = { name, value: Number(value.toFixed(2)), notes };
            const batch = db.batch();
            const cardRef = editingTreasuryCard
                ? userDocRef.collection('treasury_cards').doc(editingTreasuryCard.id)
                : userDocRef.collection('treasury_cards').doc();
            if (editingTreasuryCard) {
                batch.update(cardRef, payload);
            }
            else {
                batch.set(cardRef, payload);
            }
            const previousValue = Number(editingTreasuryCard?.value || 0);
            const nextValue = Number(value.toFixed(2));
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: [mustPrepareWriterReadModelDelta('treasury.cards', {
                    operationId: `legacy:treasury.cards:${cardRef.id}:${editingTreasuryCard ? 'update' : 'create'}`,
                    effectiveAt: Date.now(),
                    payload: { type: 'treasury_card_save', cardId: cardRef.id, previousValue, nextValue },
                    affectedSummaries: ['dashboard_summary', 'treasury_summary', 'financial_summary'],
                    treasuryCardsDelta: nextValue - previousValue,
                })],
            });
            setAlert(`✅ ${t('common.operationSuccess')}`);
            setIsTreasuryCardModalOpen(false);
            setEditingTreasuryCard(null);
            setTreasuryCardName('');
            setTreasuryCardValue('');
            setTreasuryCardNotes('');
        }
        catch (e) {
            setAlert(saveErrorAlert(e, `❌ ${t('common.error')}`));
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleDeleteTreasuryCard = async () => {
        if (!treasuryCardToDelete)
            return;
        setIsSaving(true);
        try {
            const batch = db.batch();
            batch.delete(userDocRef.collection('treasury_cards').doc(treasuryCardToDelete.id));
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: [mustPrepareWriterReadModelDelta('treasury.cards', {
                    operationId: `legacy:treasury.cards:${treasuryCardToDelete.id}:delete`,
                    effectiveAt: Date.now(),
                    payload: { type: 'treasury_card_delete', cardId: treasuryCardToDelete.id, previousValue: treasuryCardToDelete.value || 0 },
                    affectedSummaries: ['dashboard_summary', 'treasury_summary', 'financial_summary'],
                    treasuryCardsDelta: -Number(treasuryCardToDelete.value || 0),
                })],
            });
            setAlert(`✅ ${t('common.operationSuccess')}`);
            setTreasuryCardToDelete(null);
        }
        catch (e) {
            setAlert(saveErrorAlert(e, `❌ ${t('common.error')}`));
        }
        finally {
            setIsSaving(false);
        }
    };
    return {
        isTreasuryCardModalOpen, setIsTreasuryCardModalOpen, editingTreasuryCard, treasuryCardName, setTreasuryCardName, treasuryCardValue,
        setTreasuryCardValue, treasuryCardNotes, setTreasuryCardNotes, treasuryCardToDelete, setTreasuryCardToDelete,
        openTreasuryCardModal, handleSaveTreasuryCard, handleDeleteTreasuryCard,
    };
}
