import React, { useState, useMemo } from 'react';
import { TreasuryTx, Tx } from '../types';
import { parseAndEvaluate, now } from '../utils';
import { db, fieldValueDelete } from '../firebase';
import { recordTreasuryLegacyDeletionShadow, recordTreasuryShadow } from '../accounting/treasuryShadowDiagnostics';
import { commitLegacyWithReadModelDeltas } from '../readModels/productionSummaryWriter';
import { mustPrepareWriterReadModelDelta } from '../readModels/preparedWriterDeltas';
import { saveErrorAlert } from '../utils/stockLock';
import { operationStamp } from '../utils/editStamp';
import { inventoryFromLegacyPortfolioStats } from '../accounting/portfolioShadowLegacyAdapter';
import { recordPortfolioShadow } from '../accounting/portfolioShadowDiagnostics';
import type { PortfolioStats } from '../types';
import type { FirestoreDocumentReference } from '../firebase';

interface BalanceEditsDeps {
    fieldBase: string;
    isSaving: boolean;
    portfolioStats: PortfolioStats;
    setAlert: React.Dispatch<React.SetStateAction<string>>;
    setIsSaving: React.Dispatch<React.SetStateAction<boolean>>;
    t: (key: string) => any;
    transactions: Tx[];
    treasuryStats: { caisse: number; baridi: number; accounts: Record<string, number>; };
    userDocRef: FirestoreDocumentReference;
}

/** V29-4 (moved from MainApp, unchanged): the two windows that edit an old balance correction (dinars, then USDT / EUR). */
export function useBalanceEdits({
    fieldBase, isSaving, portfolioStats, setAlert, setIsSaving, t, transactions, treasuryStats, userDocRef,
}: BalanceEditsDeps) {
    const [isTreasuryBalanceEditModalOpen, setIsTreasuryBalanceEditModalOpen] = useState(false);
    const [isPortfolioBalanceEditModalOpen, setIsPortfolioBalanceEditModalOpen] = useState(false);
    const [treasuryBalanceEditAsset, setTreasuryBalanceEditAsset] = useState<'Caisse' | 'BaridiMob'>('Caisse');
    const [treasuryBalanceEditValue, setTreasuryBalanceEditValue] = useState('');
    const [treasuryBalanceEditNotes, setTreasuryBalanceEditNotes] = useState('');
    const [editingTreasuryBalanceTx, setEditingTreasuryBalanceTx] = useState<TreasuryTx | null>(null);
    const [portfolioBalanceEditAsset, setPortfolioBalanceEditAsset] = useState<'USDT' | 'EUR'>('USDT');
    const [portfolioBalanceEditValue, setPortfolioBalanceEditValue] = useState('');
    const [portfolioBalanceEditNotes, setPortfolioBalanceEditNotes] = useState('');
    const [editingPortfolioBalanceTx, setEditingPortfolioBalanceTx] = useState<Tx | null>(null);
    const getTreasuryBalanceEditEffect = (tx: TreasuryTx | null) => {
        if (!tx)
            return 0;
        return tx.type === 'Retrait' ? -Math.abs(Number(tx.amount || 0)) : Math.abs(Number(tx.amount || 0));
    };
    const getPortfolioBalanceEditEffect = (tx: Tx | null) => {
        if (!tx)
            return 0;
        return tx.type === 'Retrait Manuel' ? -Math.abs(Number(tx.quantity || 0)) : Math.abs(Number(tx.quantity || 0));
    };
    const closeTreasuryBalanceEditModal = () => {
        setIsTreasuryBalanceEditModalOpen(false);
        setEditingTreasuryBalanceTx(null);
        setTreasuryBalanceEditNotes('');
    };
    const openTreasuryBalanceEditModal = (asset: 'Caisse' | 'BaridiMob', txToEdit: TreasuryTx | null = null) => {
        const currentBalance = asset === 'Caisse' ? treasuryStats.caisse : treasuryStats.baridi;
        setEditingTreasuryBalanceTx(txToEdit);
        setTreasuryBalanceEditAsset(asset);
        setTreasuryBalanceEditValue(Math.round(currentBalance).toString());
        setTreasuryBalanceEditNotes(txToEdit?.notes || '');
        setIsTreasuryBalanceEditModalOpen(true);
    };
    const closePortfolioBalanceEditModal = () => {
        setIsPortfolioBalanceEditModalOpen(false);
        setEditingPortfolioBalanceTx(null);
        setPortfolioBalanceEditNotes('');
    };
    const openPortfolioBalanceEditModal = (asset: 'USDT' | 'EUR', txToEdit: Tx | null = null) => {
        const currentBalance = asset === 'USDT' ? portfolioStats.usdt.available : portfolioStats.eur.available;
        const normalizedBalance = (Object.is(currentBalance, -0) || Math.abs(currentBalance) < 0.005) ? 0 : currentBalance;
        setEditingPortfolioBalanceTx(txToEdit);
        setPortfolioBalanceEditAsset(asset);
        setPortfolioBalanceEditValue(Number(normalizedBalance || 0).toFixed(2));
        setPortfolioBalanceEditNotes(txToEdit?.notes || '');
        setIsPortfolioBalanceEditModalOpen(true);
    };
    const handleSaveTreasuryBalanceEdit = async () => {
        const parsedNewVal = parseAndEvaluate(treasuryBalanceEditValue);
        if (isNaN(parsedNewVal) || parsedNewVal < 0) {
            setAlert(t('common.invalidAmount'));
            return;
        }
        const newVal = Math.round(parsedNewVal);
        setIsSaving(true);
        try {
            const currentVal = treasuryBalanceEditAsset === 'Caisse' ? treasuryStats.caisse : treasuryStats.baridi;
            const baseVal = Math.round(currentVal - getTreasuryBalanceEditEffect(editingTreasuryBalanceTx));
            const diff = Math.round(newVal - baseVal);
            const batch = db.batch();
            if (diff === 0) {
                if (editingTreasuryBalanceTx) {
                    recordTreasuryLegacyDeletionShadow({
                        operationId: `shadow:treasury-balance-delete:${editingTreasuryBalanceTx.id}`,
                        actorUid: userDocRef.id,
                        effectiveAt: Date.now(),
                        row: editingTreasuryBalanceTx,
                    });
                    batch.delete(userDocRef.collection('treasury_txs').doc(editingTreasuryBalanceTx.id));
                    const deletedEffect = -getTreasuryBalanceEditEffect(editingTreasuryBalanceTx);
                    await commitLegacyWithReadModelDeltas({
                        userDocRef,
                        batch,
                        deltas: [mustPrepareWriterReadModelDelta('treasury.adjustment', {
                            operationId: `legacy:treasury.adjustment:delete:${editingTreasuryBalanceTx.id}`,
                            effectiveAt: Date.now(),
                            payload: { type: 'treasury_balance_delete', txId: editingTreasuryBalanceTx.id, deletedEffect },
                            affectedSummaries: ['dashboard_summary', 'treasury_summary', 'financial_summary'],
                            wallets: { [editingTreasuryBalanceTx.source === 'BaridiMob' ? 'BaridiMob' : 'Caisse']: deletedEffect },
                            recentOperation: { operationId: `legacy:treasury.adjustment:delete:${editingTreasuryBalanceTx.id}`, source: 'legacy', type: 'Correction solde supprimée', effectiveAt: Date.now() },
                        })],
                    });
                    setAlert("✅ Correction supprimée.");
                }
                closeTreasuryBalanceEditModal();
                return;
            }
            const { date, time, timestamp } = now();
            const payload = {
                type: diff > 0 ? 'Ajout' : 'Retrait',
                source: treasuryBalanceEditAsset,
                amount: Math.abs(diff),
                asset: `DZD-${treasuryBalanceEditAsset}`,
                notes: `Correction Solde ${treasuryBalanceEditAsset}: ${treasuryBalanceEditNotes || 'Aucun motif'}`,
                date,
                time,
                timestamp,
                origin: 'balance_edit'
            };
            const txRef = editingTreasuryBalanceTx
                ? userDocRef.collection('treasury_txs').doc(editingTreasuryBalanceTx.id)
                : userDocRef.collection('treasury_txs').doc();
            recordTreasuryShadow({
                operationId: `shadow:treasury-balance-edit:${editingTreasuryBalanceTx?.id || timestamp}`,
                actorUid: userDocRef.id,
                effectiveAt: timestamp,
                kind: diff > 0 ? 'treasury_adjustment_in' : 'treasury_adjustment_out',
                wallet: treasuryBalanceEditAsset,
                amountDzd: Math.abs(diff),
            }, [{ type: diff > 0 ? 'Ajout' : 'Retrait', source: treasuryBalanceEditAsset, amount: Math.abs(diff) }]);
            if (editingTreasuryBalanceTx) {
                batch.update(txRef, payload);
            }
            else {
                batch.set(txRef, payload);
            }
            const oldEffect = getTreasuryBalanceEditEffect(editingTreasuryBalanceTx);
            const effectDelta = diff - oldEffect;
            await commitLegacyWithReadModelDeltas({
                userDocRef,
                batch,
                deltas: [mustPrepareWriterReadModelDelta('treasury.adjustment', {
                    operationId: `legacy:treasury.adjustment:${txRef.id}:${editingTreasuryBalanceTx ? 'update' : 'create'}`,
                    effectiveAt: timestamp,
                    payload: { type: 'treasury_balance_edit', txId: txRef.id, oldEffect, newEffect: diff, effectDelta },
                    affectedSummaries: ['dashboard_summary', 'treasury_summary', 'financial_summary'],
                    wallets: { [treasuryBalanceEditAsset]: effectDelta },
                    recentOperation: { operationId: `legacy:treasury.adjustment:${txRef.id}`, source: 'legacy', type: 'Correction solde', effectiveAt: timestamp },
                })],
            });
            setAlert("✅ Solde mis à jour.");
            closeTreasuryBalanceEditModal();
        }
        catch (e) {
            setAlert(saveErrorAlert(e, "❌ Erreur lors de la mise à jour du solde."));
        }
        finally {
            setIsSaving(false);
        }
    };
    const handleSavePortfolioBalanceEdit = async () => {
        const rawInput = portfolioBalanceEditValue.replace(',', '.').trim();
        const parsedInput = parseAndEvaluate(rawInput);
        if (isNaN(parsedInput)) {
            setAlert(t('common.invalidAmount'));
            return;
        }
        const currentValRaw = portfolioBalanceEditAsset === 'USDT'
            ? portfolioStats.usdt.available
            : portfolioStats.eur.available;
        const baseVal = Number((currentValRaw - getPortfolioBalanceEditEffect(editingPortfolioBalanceTx)).toFixed(2));
        const isSignedAdjustment = /^[+-]/.test(rawInput);
        const targetVal = isSignedAdjustment ? baseVal + parsedInput : parsedInput;
        const newVal = Math.abs(targetVal) < 0.005 ? 0 : Number(targetVal.toFixed(2));
        if (newVal < 0) {
            setAlert(`⚠️ Solde ${portfolioBalanceEditAsset} insuffisant.`);
            return;
        }
        setIsSaving(true);
        try {
            const diff = Number((newVal - baseVal).toFixed(2));
            if (Math.abs(diff) < 0.005) {
                if (editingPortfolioBalanceTx) {
                    const batch = db.batch();
                    batch.delete(userDocRef.collection('usdt_txs').doc(editingPortfolioBalanceTx.id));
                    await commitLegacyWithReadModelDeltas({ userDocRef, batch, deltas: [] });
                    setAlert(t('common.operationSuccess'));
                }
                closePortfolioBalanceEditModal();
                return;
            }
            const { date, time, timestamp } = operationStamp(editingPortfolioBalanceTx);
            const type = diff > 0 ? 'Ajout Manuel' : 'Retrait Manuel';
            const quantity = Math.abs(diff);
            const avgBuy = portfolioBalanceEditAsset === 'USDT'
                ? (portfolioStats.usdt.avgBuy || 0)
                : (portfolioStats.eur.avgBuy || 0);
            const getFallbackPrice = (currency: 'USDT' | 'EUR') => {
                const latestPricedTx = [...transactions]
                    .sort((a, b) => b.timestamp - a.timestamp)
                    .find((tx) => {
                    if (tx.currency !== currency)
                        return false;
                    if ((tx.type === 'buy' || tx.type === 'Ajout Manuel') && typeof tx.price === 'number' && tx.price > 0)
                        return true;
                    if (tx.type === 'sell' && typeof tx.sell === 'number' && tx.sell > 0)
                        return true;
                    return false;
                });
                if (latestPricedTx) {
                    if (latestPricedTx.type === 'sell')
                        return Number(latestPricedTx.sell || 0);
                    return Number(latestPricedTx.price || 0);
                }
                return 0;
            };
            const referencePrice = avgBuy > 0 ? avgBuy : getFallbackPrice(portfolioBalanceEditAsset);
            const txPayload: any = {
                timestamp,
                date,
                time,
                type,
                currency: portfolioBalanceEditAsset,
                quantity,
                notes: portfolioBalanceEditNotes.trim() || `Correction solde ${portfolioBalanceEditAsset} (${diff > 0 ? '+' : ''}${diff.toFixed(2)})`,
                origin: 'balance_edit'
            };
            if (editingPortfolioBalanceTx) {
                if (type === 'Ajout Manuel' && referencePrice > 0) {
                    txPayload.price = Number(referencePrice.toFixed(2));
                    txPayload.total = Number((quantity * referencePrice).toFixed(2));
                }
                else {
                    txPayload.price = fieldValueDelete();
                    txPayload.total = fieldValueDelete();
                }
                const batch = db.batch();
                batch.update(userDocRef.collection('usdt_txs').doc(editingPortfolioBalanceTx.id), txPayload);
                await commitLegacyWithReadModelDeltas({ userDocRef, batch, deltas: [] });
            }
            else {
                const batch = db.batch();
                const txRef = userDocRef.collection('usdt_txs').doc();
                if (type === 'Ajout Manuel' && referencePrice > 0) {
                    txPayload.price = Number(referencePrice.toFixed(2));
                    txPayload.total = Number((quantity * referencePrice).toFixed(2));
                }
                batch.set(txRef, txPayload);
                const valueDzd = Number((quantity * referencePrice).toFixed(2));
                await commitLegacyWithReadModelDeltas({
                    userDocRef,
                    batch,
                    deltas: [mustPrepareWriterReadModelDelta('portfolio.manual-adjustment', {
                        operationId: `legacy:portfolio.manual-adjustment:${txRef.id}`,
                        effectiveAt: timestamp,
                        payload: { type: 'portfolio_balance_correction', txId: txRef.id, currency: portfolioBalanceEditAsset, quantity, direction: type, valueDzd },
                        affectedSummaries: ['dashboard_summary', 'portfolio_summary', 'financial_summary'],
                        portfolio: {
                            [portfolioBalanceEditAsset]: {
                                quantityDelta: type === 'Ajout Manuel' ? quantity : -quantity,
                                costBasisDeltaDzd: type === 'Ajout Manuel' ? valueDzd : -Number((avgBuy * quantity).toFixed(2)),
                            },
                        },
                        recentOperation: {
                            operationId: `legacy:portfolio.manual-adjustment:${txRef.id}`,
                            source: 'legacy',
                            type: `Correction ${portfolioBalanceEditAsset}`,
                            effectiveAt: timestamp,
                        },
                    })],
                });
            }
            const valueDzd = Number((quantity * referencePrice).toFixed(2));
            const inventoryBefore = inventoryFromLegacyPortfolioStats(portfolioStats, portfolioBalanceEditAsset);
            const portfolioShadowWarnings = [
                ...(type === 'Ajout Manuel' && referencePrice <= 0 ? ['Legacy balance addition has no DZD value and cannot become a balanced V2 posting.'] : []),
                ...(editingPortfolioBalanceTx ? ['Legacy update replaces an existing Portfolio row; V2 immutable reversal is prepared only.'] : []),
            ];
            recordPortfolioShadow(type === 'Ajout Manuel' ? {
                operationId: `shadow:portfolio-balance-edit:${editingPortfolioBalanceTx?.id || timestamp}`,
                actorUid: userDocRef.id,
                effectiveAt: timestamp,
                kind: 'portfolio_manual_add',
                currency: portfolioBalanceEditAsset,
                quantity,
                inventoryBefore,
                valueDzd,
            } : {
                operationId: `shadow:portfolio-balance-edit:${editingPortfolioBalanceTx?.id || timestamp}`,
                actorUid: userDocRef.id,
                effectiveAt: timestamp,
                kind: 'portfolio_manual_remove',
                currency: portfolioBalanceEditAsset,
                quantity,
                inventoryBefore,
            }, {
                quantityDeltas: { [portfolioBalanceEditAsset]: type === 'Ajout Manuel' ? quantity : -quantity },
                costBasisDeltasDzd: { [portfolioBalanceEditAsset]: type === 'Ajout Manuel' ? valueDzd : -Number((avgBuy * quantity).toFixed(2)) },
                ...(portfolioShadowWarnings.length > 0 ? { warnings: portfolioShadowWarnings } : {}),
            });
            setAlert(t('common.operationSuccess'));
            closePortfolioBalanceEditModal();
        }
        catch (e) {
            setAlert(saveErrorAlert(e, t('common.error')));
        }
        finally {
            setIsSaving(false);
        }
    };
    const treasuryBalanceEditDialogProps = useMemo(() => ({
        isOpen: isTreasuryBalanceEditModalOpen, onClose: closeTreasuryBalanceEditModal, fieldBase,
        asset: treasuryBalanceEditAsset, value: treasuryBalanceEditValue, notes: treasuryBalanceEditNotes, setNotes: setTreasuryBalanceEditNotes,
        onSave: handleSaveTreasuryBalanceEdit, title: `${t('common.edit')} ${t(treasuryBalanceEditAsset === 'Caisse' ? 'common.caisseBalance' : 'common.baridiBalance')}`, descriptionText: t('transactions.editBalanceDesc'),
        newBalanceLabel: t('transactions.newBalance'), notesOptionalLabel: t('common.notesOptional'),
        reasonPlaceholder: t('transactions.reason'), saveLabel: t('common.save'), cancelLabel: t('common.cancel'),
        onValueChange: (value: string) => {
            const normalized = value.replace(',', '.').trim();
            if (normalized === '') {
                setTreasuryBalanceEditValue('');
                return;
            }
            if (/^\d+$/.test(normalized))
                setTreasuryBalanceEditValue(normalized);
        },
        onValueBlur: () => {
            const parsed = parseAndEvaluate(treasuryBalanceEditValue);
            if (!isNaN(parsed))
                setTreasuryBalanceEditValue(Math.round(parsed).toString());
        }
    }), [isTreasuryBalanceEditModalOpen, closeTreasuryBalanceEditModal, fieldBase, treasuryBalanceEditAsset, treasuryBalanceEditValue, treasuryBalanceEditNotes, handleSaveTreasuryBalanceEdit, t]);
    const portfolioBalanceEditDialogProps = useMemo(() => ({
        isOpen: isPortfolioBalanceEditModalOpen, onClose: closePortfolioBalanceEditModal, fieldBase,
        asset: portfolioBalanceEditAsset, value: portfolioBalanceEditValue, notes: portfolioBalanceEditNotes, setNotes: setPortfolioBalanceEditNotes,
        onSave: handleSavePortfolioBalanceEdit, isSaving, titlePrefix: t('transactions.editBalance'), descriptionText: `${t('transactions.editBalanceDesc')} ${t('transactions.editBalanceSignHint')}`,
        newBalanceLabel: `${t('transactions.newBalance')} / ${t('transactions.adjustmentWord')}`, notesOptionalLabel: t('common.notesOptional'), reasonPlaceholder: t('transactions.reason'),
        saveLabel: t('common.save'), savingLabel: t('common.saving'), cancelLabel: t('common.cancel'),
        onValueChange: (value: string) => {
            const normalized = value.replace(',', '.').trim();
            if (normalized === '') {
                setPortfolioBalanceEditValue('');
                return;
            }
            if (/^[+-]?$/.test(normalized) || /^[+-]?\d+(\.\d{0,2})?$/.test(normalized))
                setPortfolioBalanceEditValue(normalized);
        },
        onValueBlur: () => {
            const raw = portfolioBalanceEditValue.replace(',', '.').trim();
            if (raw === '+' || raw === '-')
                return;
            const parsed = parseAndEvaluate(raw);
            if (!isNaN(parsed)) {
                const formatted = Math.abs(parsed).toFixed(2);
                setPortfolioBalanceEditValue(raw.startsWith('+') ? `+${formatted}` : Number(parsed).toFixed(2));
            }
        }
    }), [isPortfolioBalanceEditModalOpen, closePortfolioBalanceEditModal, fieldBase, portfolioBalanceEditAsset, portfolioBalanceEditValue, portfolioBalanceEditNotes, handleSavePortfolioBalanceEdit, isSaving, t]);
    return {
        isTreasuryBalanceEditModalOpen, isPortfolioBalanceEditModalOpen, openTreasuryBalanceEditModal, openPortfolioBalanceEditModal,
        treasuryBalanceEditDialogProps, portfolioBalanceEditDialogProps,
    };
}
