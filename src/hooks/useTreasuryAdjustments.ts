import { useState } from 'react';
import { type AdjustmentReason, isAdjustmentReasonAllowed, adjustmentReasonBlock, buildMovementReasonData, movementReasonDocId, isMeaningfulReasonNote } from '../utils/movementReason';
import { TreasuryTx, ClientTransactionDzd, ClientDzd, PortfolioStats } from '../types';
import { parseAndEvaluate, now } from '../utils';
import { cashWalletOfAsset, cashBalanceOf, cashAccount, adjustmentAssetForWallet } from '../accounts/cashAccounts';
import { db, type FirestoreDocumentReference } from '../firebase';
import { type ReadModelDelta, transitionClientBalanceDelta } from '../readModels/readModelDeltas';
import { roundM } from '../utils/money';
import { mustPrepareWriterReadModelDelta } from '../readModels/preparedWriterDeltas';
import { clientPositionFromLegacyRows } from '../accounting/clientShadowLegacyAdapter';
import { recordTreasuryShadow } from '../accounting/treasuryShadowDiagnostics';
import { recordClientShadow } from '../accounting/clientShadowDiagnostics';
import { recordPortfolioShadow } from '../accounting/portfolioShadowDiagnostics';
import { commitLegacyWithReadModelDeltas } from '../readModels/productionSummaryWriter';
import { saveErrorAlert } from '../utils/stockLock';
import type { PortfolioInventoryState } from '../accounting/portfolioShadow';

type PortfolioCurrency = 'USDT' | 'EUR';
interface TreasuryAdjustmentsDeps {
    clientTransactionsDzd: ClientTransactionDzd[];
    clientsDzd: ClientDzd[];
    getPortfolioInventory: (currency: PortfolioCurrency) => PortfolioInventoryState;
    getPortfolioRemovalCost: (currency: PortfolioCurrency, quantity: number) => number;
    isSaving: boolean;
    offerSendToClient: (message: string, client: ClientDzd, then?: ClientDzd[]) => void;
    portfolioStats: PortfolioStats;
    setAlert: (msg: string) => void;
    setIsSaving: React.Dispatch<React.SetStateAction<boolean>>;
    setSelectedClientId: (id: string | null) => void;
    setView: (view: "transactions" | "dzd" | "tresorerie" | "statistiques" | "tresorerie" | "investors") => void;
    treasuryStats: { caisse: number; baridi: number; };
    userDocRef: FirestoreDocumentReference;
}

/** V29-4 (moved from useTransactionHandlers, unchanged): « Ajustement Trésorerie », a movement typed by hand with its reason. */
export function useTreasuryAdjustments({
    clientTransactionsDzd, clientsDzd, getPortfolioInventory, getPortfolioRemovalCost, isSaving, offerSendToClient, portfolioStats,
    setAlert, setIsSaving, setSelectedClientId, setView, treasuryStats, userDocRef,
}: TreasuryAdjustmentsDeps) {
    const [isAdjustmentModalOpen, setIsAdjustmentModalOpen] = useState(false);
    const [adjustmentTab, setAdjustmentTab] = useState<'add' | 'subtract'>('add');
    const [adjustmentAsset, setAdjustmentAsset] = useState('DZD-Caisse');
    // V13-7: a new movement starts with no direction and no wallet: the owner presses both himself (rule 11).
    const [adjustmentTabChosen, setAdjustmentTabChosen] = useState(false);
    const [adjustmentAssetChosen, setAdjustmentAssetChosen] = useState(false);
    const [adjustmentAmount, setAdjustmentAmount] = useState('');
    const [adjustmentPrice, setAdjustmentPrice] = useState('');
    const [adjustmentNote, setAdjustmentNote] = useState('');
    const [adjustmentClientId, setAdjustmentClientId] = useState('');
    // V7-2: why this movement (a client, a correction...). Empty until the user chooses.
    const [adjustmentReason, setAdjustmentReason] = useState<AdjustmentReason | ''>('');
    const [editingTreasuryTx, setEditingTreasuryTx] = useState<TreasuryTx | null>(null);
    const handleGlobalAdjustment = async () => {
        if (!adjustmentTabChosen || !adjustmentAssetChosen) {
            setAlert('⚠️ Choisissez l’entrée ou la sortie, puis le portefeuille.');
            return;
        }
        const amountNum = parseAndEvaluate(adjustmentAmount);
        if (isNaN(amountNum) || amountNum <= 0) {
            setAlert('⚠️ Montant invalide.');
            return;
        }
        // V7-2: every movement typed by hand says why. Only a client reason carries a client; the window
        // already refuses Save in these cases, this is the same rule once more where the money is written.
        const isCashAdjustment = cashWalletOfAsset(adjustmentAsset) !== null; // V15-2c: any dinar account
        const adjustedClientId = isCashAdjustment && adjustmentReason === 'client' ? adjustmentClientId : '';
        const reasonBlock = isAdjustmentReasonAllowed(adjustmentAsset, adjustmentTab, adjustmentReason)
            ? adjustmentReasonBlock({ reason: adjustmentReason, clientId: adjustedClientId, note: adjustmentNote })
            : 'reason';
        if (reasonBlock) {
            setAlert(reasonBlock === 'client' ? '⚠️ Choisissez le client.' : reasonBlock === 'note' ? '⚠️ Écrivez la raison du mouvement.' : '⚠️ Choisissez la raison du mouvement.');
            return;
        }
        const epsilon = 0.005;
        // When editing an existing subtract adjustment on the same wallet, restore
        // its old effect before checking affordability — otherwise the balance
        // already reflects the old withdrawal and a valid same-or-larger edit gets
        // wrongly rejected. Mirrors the compensation pattern used for investor and
        // personal withdrawal edits.
        const oldSubtractAmountOnWallet = (wallet: 'Caisse' | 'BaridiMob') =>
            editingTreasuryTx
                && (editingTreasuryTx.type === 'Retrait' || editingTreasuryTx.type === 'Adjustment (-)')
                && editingTreasuryTx.source === wallet
                ? Number(editingTreasuryTx.amount || 0)
                : 0;
        if (adjustmentTab === 'subtract') {
            if (adjustmentAsset === 'USDT' && amountNum > (portfolioStats.usdt.available + epsilon)) {
                setAlert('⚠️ Solde USDT insuffisant.');
                return;
            }
            if (adjustmentAsset === 'EUR' && amountNum > (portfolioStats.eur.available + epsilon)) {
                setAlert('⚠️ Solde EUR insuffisant.');
                return;
            }
            const adjustedWallet = cashWalletOfAsset(adjustmentAsset);
            if (adjustedWallet && amountNum > (cashBalanceOf(treasuryStats, adjustedWallet) + oldSubtractAmountOnWallet(adjustedWallet as 'Caisse') + epsilon)) {
                setAlert(`⚠️ Solde ${adjustedWallet === 'Caisse' || adjustedWallet === 'BaridiMob' ? adjustedWallet : cashAccount(adjustedWallet).name} insuffisant.`);
                return;
            }
        }
        if (isSaving)
            return;
        setIsSaving(true);
        try {
            const batch = db.batch();
            const stamp = now();
            const readModelDeltas: ReadModelDelta[] = [];
            if (adjustmentAsset === 'USDT' || adjustmentAsset === 'EUR') {
                const type = adjustmentTab === 'add' ? 'Ajout Manuel' : 'Retrait Manuel';
                const priceNum = parseAndEvaluate(adjustmentPrice);
                const txData: any = {
                    timestamp: stamp.timestamp, type, currency: adjustmentAsset,
                    quantity: roundM(amountNum), date: stamp.date, time: stamp.time,
                    notes: adjustmentNote || 'Ajustement Manuel'
                };
                if (priceNum > 0) {
                    txData.price = priceNum;
                    txData.total = Number((amountNum * priceNum).toFixed(2));
                }
                const txRef = userDocRef.collection('usdt_txs').doc();
                batch.set(txRef, txData);
                if (adjustmentReason === 'other') {
                    // The reason in words sits beside the movement, in a collection that holds no money.
                    const reasonData = buildMovementReasonData('crypto', txRef.id, adjustmentNote, stamp.timestamp, 'adjustment');
                    if (reasonData)
                        batch.set(userDocRef.collection('movement_reasons').doc(movementReasonDocId('crypto', txRef.id)), reasonData);
                }
                readModelDeltas.push(mustPrepareWriterReadModelDelta('portfolio.manual-adjustment', {
                    operationId: `legacy:portfolio.manual-adjustment:${txRef.id}`,
                    effectiveAt: stamp.timestamp,
                    payload: { type: 'global_portfolio_adjustment', txId: txRef.id, asset: adjustmentAsset, amount: amountNum, price: priceNum, direction: adjustmentTab },
                    affectedSummaries: ['dashboard_summary', 'portfolio_summary', 'financial_summary'],
                    portfolio: {
                        [adjustmentAsset]: {
                            quantityDelta: adjustmentTab === 'add' ? roundM(amountNum) : -roundM(amountNum),
                            costBasisDeltaDzd: adjustmentTab === 'add'
                                ? Number((amountNum * Math.max(0, priceNum)).toFixed(2))
                                : -getPortfolioRemovalCost(adjustmentAsset, roundM(amountNum)),
                        },
                    },
                    recentOperation: {
                        operationId: `legacy:portfolio.manual-adjustment:${txRef.id}`,
                        source: 'legacy',
                        type: `Ajustement ${adjustmentAsset}`,
                        effectiveAt: stamp.timestamp,
                    },
                }));
            }
            else {
                const type = adjustmentTab === 'add' ? 'Ajout' : 'Retrait';
                const source = cashWalletOfAsset(adjustmentAsset) ?? 'Caisse';
                const note = adjustmentNote || 'Ajustement Trésorerie';
                const clientTxType = adjustmentTab === 'add' ? 'Règlement Reçu' : 'Paiement Effectué';
                const clientAmount = adjustmentTab === 'add' ? amountNum : -amountNum;
                // The client page saves how the client paid on his row; so does this window (V7-1), which
                // lets the client reports word a BaridiMob or cash payment the same whichever way it was recorded.
                const clientPaymentMethod = source === 'Caisse' ? 'Espèces' : 'BaridiMob';
                if (editingTreasuryTx) {
                    const linkedAdjustmentClientTx = clientTransactionsDzd.find((tx) => tx.linkedTxId === editingTreasuryTx.id && tx.origin === 'adjustment');
                    const linkedTimestamp = editingTreasuryTx.timestamp || stamp.timestamp;
                    const linkedDate = editingTreasuryTx.date || stamp.date;
                    const linkedTime = editingTreasuryTx.time || stamp.time;
                    batch.update(userDocRef.collection('treasury_txs').doc(editingTreasuryTx.id), {
                        type, source, amount: amountNum, notes: note
                    });
                    if (adjustmentReason === 'other') {
                        const reasonData = buildMovementReasonData('treasury', editingTreasuryTx.id, adjustmentNote, stamp.timestamp, 'adjustment');
                        if (reasonData)
                            batch.set(userDocRef.collection('movement_reasons').doc(movementReasonDocId('treasury', editingTreasuryTx.id)), reasonData);
                    }
                    if (linkedAdjustmentClientTx && adjustedClientId) {
                        batch.update(userDocRef.collection('dzd_client_txs').doc(linkedAdjustmentClientTx.id), {
                            clientId: adjustedClientId,
                            timestamp: linkedTimestamp,
                            date: linkedDate,
                            time: linkedTime,
                            montant: clientAmount,
                            type: clientTxType,
                            paymentMethod: clientPaymentMethod,
                            notes: `${note} (${source})`
                        });
                    }
                    else if (linkedAdjustmentClientTx) {
                        batch.delete(userDocRef.collection('dzd_client_txs').doc(linkedAdjustmentClientTx.id));
                    }
                    else if (adjustedClientId) {
                        batch.set(userDocRef.collection('dzd_client_txs').doc(), {
                            clientId: adjustedClientId, timestamp: linkedTimestamp,
                            date: linkedDate, time: linkedTime, montant: clientAmount,
                            type: clientTxType, paymentMethod: clientPaymentMethod, notes: `${note} (${source})`,
                            linkedTxId: editingTreasuryTx.id, origin: 'adjustment'
                        });
                    }
                }
                else {
                    const treasuryTxRef = userDocRef.collection('treasury_txs').doc();
                    batch.set(treasuryTxRef, { timestamp: stamp.timestamp, date: stamp.date, time: stamp.time, type, source, amount: amountNum, notes: note });
                    if (adjustmentReason === 'other') {
                        const reasonData = buildMovementReasonData('treasury', treasuryTxRef.id, adjustmentNote, stamp.timestamp, 'adjustment');
                        if (reasonData)
                            batch.set(userDocRef.collection('movement_reasons').doc(movementReasonDocId('treasury', treasuryTxRef.id)), reasonData);
                    }
                    readModelDeltas.push(mustPrepareWriterReadModelDelta('treasury.adjustment', {
                        operationId: `legacy:treasury.adjustment:${treasuryTxRef.id}`,
                        effectiveAt: stamp.timestamp,
                        payload: { type: 'global_treasury_adjustment', txId: treasuryTxRef.id, source, amount: amountNum, direction: adjustmentTab },
                        affectedSummaries: ['dashboard_summary', 'treasury_summary', 'financial_summary'],
                        wallets: { [source]: adjustmentTab === 'add' ? amountNum : -amountNum },
                        recentOperation: {
                            operationId: `legacy:treasury.adjustment:${treasuryTxRef.id}`,
                            source: 'legacy',
                            type: 'Ajustement trésorerie',
                            effectiveAt: stamp.timestamp,
                        },
                    }));
                    if (adjustedClientId) {
                        const client = clientsDzd.find(c => c.id === adjustedClientId);
                        if (client) {
                            const clientTxRef = userDocRef.collection('dzd_client_txs').doc();
                            batch.set(clientTxRef, {
                                clientId: adjustedClientId, timestamp: stamp.timestamp,
                                date: stamp.date, time: stamp.time, montant: clientAmount,
                                type: clientTxType, paymentMethod: clientPaymentMethod, notes: `${note} (${source})`,
                                linkedTxId: treasuryTxRef.id, origin: 'adjustment'
                            });
                            const beforeBalance = clientPositionFromLegacyRows(clientTransactionsDzd, adjustedClientId, stamp.timestamp).balanceDzd;
                            readModelDeltas.push(mustPrepareWriterReadModelDelta('clients.initial-adjustment-remise', {
                                operationId: `legacy:clients.initial-adjustment-remise:${clientTxRef.id}`,
                                effectiveAt: stamp.timestamp,
                                payload: { type: 'linked_treasury_client_adjustment', txId: clientTxRef.id, treasuryTxId: treasuryTxRef.id, clientId: adjustedClientId, amount: clientAmount },
                                affectedSummaries: ['dashboard_summary', 'clients_summary', 'financial_summary'],
                                clients: transitionClientBalanceDelta(beforeBalance, beforeBalance + clientAmount),
                                recentOperation: {
                                    operationId: `legacy:clients.initial-adjustment-remise:${clientTxRef.id}`,
                                    source: 'legacy',
                                    type: clientTxType,
                                    effectiveAt: stamp.timestamp,
                                },
                            }));
                        }
                    }
                }
            }
            if (adjustmentAsset === 'DZD-Caisse' || adjustmentAsset === 'DZD-Baridi') { // diagnostics: the two built-in accounts only
                const wallet = adjustmentAsset === 'DZD-Caisse' ? 'Caisse' : 'BaridiMob';
                const kind = adjustmentTab === 'add' ? 'treasury_adjustment_in' : 'treasury_adjustment_out';
                recordTreasuryShadow({
                    operationId: `shadow:treasury-adjustment:${editingTreasuryTx?.id || stamp.timestamp}`,
                    actorUid: userDocRef.id,
                    effectiveAt: stamp.timestamp,
                    kind,
                    wallet,
                    amountDzd: amountNum,
                }, [{ type: adjustmentTab === 'add' ? 'Ajout' : 'Retrait', source: wallet, amount: amountNum }]);
                if (!editingTreasuryTx && adjustedClientId) {
                    const clientAmount = adjustmentTab === 'add' ? amountNum : -amountNum;
                    recordClientShadow({
                        operationId: `shadow:client-linked-cash-adjustment:${adjustedClientId}:${stamp.timestamp}`,
                        actorUid: userDocRef.id,
                        effectiveAt: stamp.timestamp,
                        kind: adjustmentTab === 'add' ? 'client_cash_receipt' : 'client_cash_payout',
                        clientId: adjustedClientId,
                        amountDzd: amountNum,
                        positionBefore: clientPositionFromLegacyRows(clientTransactionsDzd, adjustedClientId, stamp.timestamp),
                        wallet,
                    }, {
                        clientDeltas: { [adjustedClientId]: clientAmount },
                        cashDeltasDzd: { [wallet]: adjustmentTab === 'add' ? amountNum : -amountNum },
                    });
                }
            }
            else if (adjustmentAsset === 'USDT' || adjustmentAsset === 'EUR') {
                const currency = adjustmentAsset;
                const quantity = roundM(amountNum);
                const price = parseAndEvaluate(adjustmentPrice);
                const valueDzd = roundM(quantity * price);
                const isAddition = adjustmentTab === 'add';
                recordPortfolioShadow(isAddition ? {
                    operationId: `shadow:portfolio-adjustment:${stamp.timestamp}:${currency}`,
                    actorUid: userDocRef.id,
                    effectiveAt: stamp.timestamp,
                    kind: 'portfolio_manual_add',
                    currency,
                    quantity,
                    inventoryBefore: getPortfolioInventory(currency),
                    valueDzd,
                } : {
                    operationId: `shadow:portfolio-adjustment:${stamp.timestamp}:${currency}`,
                    actorUid: userDocRef.id,
                    effectiveAt: stamp.timestamp,
                    kind: 'portfolio_manual_remove',
                    currency,
                    quantity,
                    inventoryBefore: getPortfolioInventory(currency),
                }, {
                    quantityDeltas: { [currency]: isAddition ? quantity : -quantity },
                    costBasisDeltasDzd: { [currency]: isAddition ? valueDzd : -getPortfolioRemovalCost(currency, quantity) },
                    ...(isAddition && price <= 0 ? { warnings: ['Legacy manual addition has no DZD value and cannot become a balanced V2 posting.'] } : {}),
                });
            }
            await commitLegacyWithReadModelDeltas({ userDocRef, batch, deltas: editingTreasuryTx ? [] : readModelDeltas });
            // V25-2: a movement for a client (he paid, or was paid) offers « Envoyer au client ».
            const adjustedClient = adjustmentClientId && adjustmentClientId !== 'none' ? clientsDzd.find((c) => c.id === adjustmentClientId) : undefined;
            if (adjustedClient && offerSendToClient) offerSendToClient('✅ Ajustement enregistré.', adjustedClient);
            else setAlert('✅ Ajustement enregistré.');
            setIsAdjustmentModalOpen(false);
            if (adjustedClientId) {
                setTimeout(() => {
                    setSelectedClientId(adjustedClientId);
                    setView('dzd');
                }, 100);
            }
        }
        catch (e) {
            console.error(e);
            setAlert(saveErrorAlert(e, '❌ Erreur lors de l’ajustement.'));
        }
        finally {
            setIsSaving(false);
        }
    };
    const openAdjustmentModal = (type: 'add' | 'subtract' = 'add', txToEdit: TreasuryTx | null = null) => {
        setAdjustmentTab(type);
        setAdjustmentTabChosen(Boolean(txToEdit));
        setAdjustmentAssetChosen(Boolean(txToEdit));
        setEditingTreasuryTx(txToEdit);
        setAdjustmentPrice('');
        if (txToEdit) {
            const linkedAdjustmentClientTx = clientTransactionsDzd.find((tx) => tx.linkedTxId === txToEdit.id && tx.origin === 'adjustment');
            setAdjustmentAmount(txToEdit.amount.toString());
            setAdjustmentAsset(adjustmentAssetForWallet(String(txToEdit.source || 'Caisse')));
            setAdjustmentNote(txToEdit.notes || '');
            setAdjustmentClientId(linkedAdjustmentClientTx?.clientId || '');
            // V7-2: a movement already tied to a client keeps that reason; one whose note says something
            // is a written reason; the rest has to be given a reason now.
            setAdjustmentReason(linkedAdjustmentClientTx ? 'client' : isMeaningfulReasonNote(txToEdit.notes) ? 'other' : '');
        }
        else {
            setAdjustmentAmount('');
            setAdjustmentNote('');
            setAdjustmentAsset('DZD-Caisse');
            setAdjustmentClientId('');
            setAdjustmentReason('');
        }
        setIsAdjustmentModalOpen(true);
    };
    return {
        adjustmentAsset, adjustmentReason, isAdjustmentModalOpen, setIsAdjustmentModalOpen, adjustmentTab, setAdjustmentTab,
        setAdjustmentAsset, adjustmentTabChosen, setAdjustmentTabChosen, adjustmentAssetChosen, setAdjustmentAssetChosen, adjustmentAmount,
        setAdjustmentAmount, adjustmentPrice, setAdjustmentPrice, adjustmentNote, setAdjustmentNote, adjustmentClientId,
        setAdjustmentClientId, setAdjustmentReason, editingTreasuryTx, setEditingTreasuryTx, handleGlobalAdjustment, openAdjustmentModal,
    };
}
