import React, { useState } from 'react';
import { type TradeCurrencyCode, isExtraCurrency } from '../currency/tradeCurrencies';
import { type RmbTradeInput, rmbTradeRows } from '../utils/rmbTrade';
import { walletOfStatus, cashAccount } from '../accounts/cashAccounts';
import { db } from '../firebase';
import { commitWithStockLockOrBatch, StockChangedError, STOCK_CHANGED_MESSAGE } from '../utils/stockLock';
import { ClientDzd } from '../types';
import type { FirestoreDocumentReference } from '../firebase';

interface ExtraCurrencyTradesDeps {
    clientsDzd: ClientDzd[];
    closeForm: () => void;
    offerSendToClient: (message: string, client: ClientDzd, then?: ClientDzd[]) => void;
    openForm: (newMode: 'buy_usdt' | 'sell_usdt' | 'buy_eur' | 'sell_eur') => void;
    setAlert: React.Dispatch<React.SetStateAction<string>>;
    setSelectedClientId: React.Dispatch<React.SetStateAction<string>>;
    setView: (nextView: string) => void;
    stockLockSeqRef: React.RefObject<number>;
    treasuryStats: { caisse: number; baridi: number; accounts: Record<string, number>; };
    userDocRef: FirestoreDocumentReference;
}

/** V29-4 (moved from MainApp, unchanged): the window of RMB, of added currencies and of conversions, and its save. */
export function useExtraCurrencyTrades({
    clientsDzd, closeForm, offerSendToClient, openForm, setAlert, setSelectedClientId, setView, stockLockSeqRef, treasuryStats, userDocRef,
}: ExtraCurrencyTradesDeps) {
    // V13-3 / V13-4: the RMB and conversion window (null: closed): which side, which currency, which source.
    const [tradeWin, setTradeWin] = useState<{ kind: 'buy' | 'sell'; currency: TradeCurrencyCode; source: 'DZD' | TradeCurrencyCode | null } | null>(null);
    // V14-4: the window of an extra currency (RMB and the next ones), its source chosen there.
    const openExtraTrade = (kind: 'buy' | 'sell', currency: TradeCurrencyCode) => setTradeWin({ kind, currency, source: null });
    const switchTradeWindow = (kind: 'buy' | 'sell', currency: TradeCurrencyCode) => {
        if (isExtraCurrency(currency)) {
            closeForm();
            setTradeWin({ kind, currency, source: null });
            return;
        }
        setTradeWin(null);
        openForm(`${kind}_${currency.toLowerCase()}` as 'buy_usdt');
    };
    const saveRmbTrade = async (input: RmbTradeInput, profitDzd: number, pending = false): Promise<boolean> => {
        // V14-5 (accounting tour): a purchase paid now needs the money in that wallet, as in the USDT and EUR windows.
        if (input.kind === 'buy' && input.source === 'DZD' && input.paymentStatus && input.paymentStatus !== 'credit') {
            const total = Math.round(input.quantity * Number(input.price || 0));
            const wallet = walletOfStatus(input.paymentStatus); // V15-2b: any dinar account
            const held = Number(treasuryStats.accounts?.[wallet] ?? 0);
            if (total > held + 0.005) {
                setAlert(`⚠️ Solde ${wallet === 'Caisse' || wallet === 'BaridiMob' ? wallet : cashAccount(wallet).name} insuffisant.`);
                return false;
            }
        }
        try {
            const batch = db.batch();
            const mainRef = userDocRef.collection('usdt_txs').doc();
            const rows = rmbTradeRows(input, Date.now(), mainRef.id, profitDzd);
            batch.set(mainRef, rows.main);
            for (const row of rows.linked)
                batch.set(userDocRef.collection(row.collection).doc(), row.data);
            // V14-2: paid now, RMB sent (or received) later: followed in `deliveries`, no money, no stock change.
            if (pending && input.source === 'DZD' && input.clientId !== 'none')
                batch.set(userDocRef.collection('deliveries').doc(), {
                    kind: 'commitment', direction: input.kind === 'sell' ? 'to_client' : 'from_supplier', clientId: input.clientId, currency: input.currency ?? 'RMB',
                    quantity: input.quantity, timestamp: Number(rows.main.timestamp) || Date.now(), date: rows.main.date, time: rows.main.time, saleTxId: mainRef.id,
                });
            // V13-7: whatever takes stock out (a sale, or paying with another currency) goes with the stock lock.
            if (input.kind === 'sell' || input.source !== 'DZD')
                await commitWithStockLockOrBatch(db, userDocRef, batch, stockLockSeqRef.current);
            else
                await batch.commit();
            const tradeClient = input.clientId && input.clientId !== 'none' ? clientsDzd.find((c) => c.id === input.clientId) : undefined;
            if (tradeClient) offerSendToClient('✅ Transaction ajoutée.', tradeClient); // V25-2
            else setAlert('✅ Transaction ajoutée.');
            // V14-3: as after a USDT / EUR operation, the page of the client of the operation opens.
            if (input.clientId && input.clientId !== 'none') {
                const clientId = input.clientId;
                setTimeout(() => { setSelectedClientId(clientId); setView('dzd'); }, 100);
            }
            return true;
        }
        catch (error) {
            if (error instanceof StockChangedError) {
                setAlert(`⚠️ ${STOCK_CHANGED_MESSAGE}`);
                return false;
            }
            console.error(error);
            if (!(error instanceof Error && error.name === 'FinancialWriteBlockedError'))
                setAlert('❌ Erreur lors de la sauvegarde.');
            return false;
        }
    };
    return {
        tradeWin, setTradeWin, openExtraTrade, switchTradeWindow, saveRmbTrade,
    };
}
