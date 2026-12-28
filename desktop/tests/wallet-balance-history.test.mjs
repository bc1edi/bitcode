import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedAssetHistory } from '../ui/wallet/balance-history.js';

const BTC = { assetId: 'btc', ticker: 'BTC', precision: 8, source: 'bitcoin', verification: null, spendable: '184200', incoming: '0', reserved: '32000' };
const USDT_ID = 'rgb:lX~ToKsO-Iup7dJ5-UM794sA-9WD21ge-VHYzBGb-E9PA_h0';
const USDT = { assetId: USDT_ID, ticker: 'USDT', precision: 6, source: 'kaleidoswap-test', verification: { method: 'catalog', at: null }, spendable: '21000000', incoming: '3000000', reserved: '0' };
const move = (overrides = {}) => ({ id: 'm', assetId: 'btc', direction: 'in', amount: '100000', feeSats: null, state: 'done', at: 1_700_000_000_000, txid: 'a'.repeat(64), ...overrides });

test('BTC history reconstructs backwards with BigInt, fees and USDT reserves', () => {
  const movements = [
    move({ id: 'm3', assetId: 'btc', direction: 'out', amount: '0', feeSats: '312', at: 3000 }),
    move({ id: 'm2', assetId: 'btc', direction: 'out', amount: '20000', feeSats: '400', at: 2000 }),
    move({ id: 'm1', assetId: 'btc', direction: 'in', amount: '100000', feeSats: null, at: 1000 }),
  ];
  const history = confirmedAssetHistory(BTC, movements);
  // Current total: 184200 + 32000 = 216200n
  assert.deepEqual(history, [
    { time: 1000, value: 236912n },
    { time: 2000, value: 216512n },
    { time: 3000, value: 216200n },
  ]);
});

test('USDT history keeps exact BigInt units beyond Number.MAX_SAFE_INTEGER and includes reserved tokens', () => {
  const huge = { ...USDT, spendable: '9007199254740993', reserved: '1000000' };
  const movements = [
    move({ id: 'u2', assetId: USDT_ID, direction: 'out', amount: '2', feeSats: '500', at: 2000 }),
    move({ id: 'u1', assetId: USDT_ID, direction: 'in', amount: '1000000', feeSats: null, at: 1000 }),
    move({ id: 'u0', assetId: USDT_ID, direction: 'in', amount: '3000000', state: 'waiting', at: 3000, txid: null }),
    move({ id: 'uf', assetId: USDT_ID, direction: 'out', amount: '99999999', state: 'failed', at: 2500 }),
  ];
  assert.deepEqual(confirmedAssetHistory(huge, movements), [
    { time: 1000, value: 9007199255740995n },
    { time: 2000, value: 9007199255740993n },
  ]);
});

test('unordered movements and same-timestamp movements are merged accurately', () => {
  const movements = [
    move({ id: 'a', at: 1000, direction: 'in', amount: '50000' }),
    move({ id: 'b', at: 2000, direction: 'in', amount: '30000' }),
    move({ id: 'c', at: 2000, direction: 'out', amount: '10000', feeSats: '500' }),
  ];
  const btc = { ...BTC, spendable: '100000', reserved: '0' };
  assert.deepEqual(confirmedAssetHistory(btc, movements), [
    { time: 1000, value: 80500n },
    { time: 2000, value: 100000n },
  ]);
});

test('incomplete, inconsistent or unconfirmed data hides the chart', () => {
  const twoBtc = [move({ id: 'a', at: 1000 }), move({ id: 'b', at: 2000, direction: 'out', amount: '1000', feeSats: '200' })];
  // Computer partial error
  assert.equal(confirmedAssetHistory(BTC, twoBtc, { error: 'timeout' }), null);
  // Missing fee on outgoing BTC
  assert.equal(confirmedAssetHistory(BTC, [move({ id: 'a', at: 1000 }), move({ id: 'b', at: 2000, direction: 'out', amount: '1000', feeSats: null })]), null);
  // Confirmed outgoing USDT may carry unreported BTC delivery sats (wvout)
  assert.equal(confirmedAssetHistory(BTC, [move({ id: 'a', at: 1000 }), move({ id: 'b', assetId: USDT_ID, direction: 'out', amount: '1000', feeSats: '593' })]), null);
  // Missing fee on outgoing USDT also breaks BTC accounting
  assert.equal(confirmedAssetHistory(BTC, [move({ id: 'a', at: 1000 }), move({ id: 'b', assetId: USDT_ID, direction: 'out', amount: '1000', feeSats: null })]), null);
  // Incoming confirmed USDT may carry unreported BTC delivery sats
  assert.equal(confirmedAssetHistory(BTC, [move({ id: 'a', at: 1000 }), move({ id: 'b', assetId: USDT_ID, direction: 'in', amount: '1000', feeSats: null })]), null);
  // 50 movements may be truncated by src/rgb/wallet.mjs MAX_MOVEMENTS cap
  const fifty = Array.from({ length: 50 }, (_, index) => move({ id: `m${index}`, at: 1000 + index, amount: '10' }));
  assert.equal(confirmedAssetHistory({ ...BTC, spendable: '1000', reserved: '0' }, fifty), null);
  assert.equal(confirmedAssetHistory({ ...BTC, spendable: '1000', reserved: '0' }, fifty.slice(0, 49)).length, 49);
  // Unconfirmed BTC movement may already affect spendable
  assert.equal(confirmedAssetHistory(BTC, [...twoBtc, move({ id: 'c', at: 3000, state: 'confirming' })]), null);
  // Unconfirmed broadcast outgoing token may already have spent BTC fee
  assert.equal(confirmedAssetHistory(BTC, [...twoBtc, move({ id: 'c', assetId: USDT_ID, direction: 'out', state: 'waiting', at: 3000, txid: 'b'.repeat(64) })]), null);
  // Unpaid waiting USDT request (no txid) does not hide BTC chart
  assert.ok(confirmedAssetHistory(BTC, [...twoBtc, move({ id: 'c', assetId: USDT_ID, direction: 'in', state: 'waiting', at: 3000, txid: null })]));
  // Uncertain USDT movement hides USDT chart
  assert.equal(confirmedAssetHistory(USDT, [move({ id: 'a', assetId: USDT_ID, at: 1000 }), move({ id: 'b', assetId: USDT_ID, at: 2000 }), move({ id: 'c', assetId: USDT_ID, at: 3000, state: 'uncertain' })]), null);
  // Decimal or negative amounts refused
  assert.equal(confirmedAssetHistory({ ...BTC, spendable: '100.5' }, twoBtc), null);
  assert.equal(confirmedAssetHistory(BTC, [move({ id: 'a', at: 1000, amount: '10.5' }), move({ id: 'b', at: 2000 })]), null);
  // Negative reconstructed balance refused
  assert.equal(confirmedAssetHistory({ ...BTC, spendable: '50000', reserved: '0' }, [move({ id: 'a', at: 1000, amount: '40000' }), move({ id: 'b', at: 2000, amount: '20000' })]), null);
  // Missing or invalid timestamp refused
  assert.equal(confirmedAssetHistory(BTC, [move({ id: 'a', at: 0 }), move({ id: 'b', at: 2000 })]), null);
  // Fewer than two distinct timestamps refused
  assert.equal(confirmedAssetHistory(BTC, [move({ id: 'a', at: 1000 })]), null);
  assert.equal(confirmedAssetHistory(BTC, [move({ id: 'a', at: 1000 }), move({ id: 'b', at: 1000 })]), null);
});

test('unverified and lookalike tokens never get a chart', () => {
  const unverified = { assetId: 'rgb:other', ticker: 'TEST', precision: 6, source: 'unknown', contract: { imitates: null }, verification: null, spendable: '100', reserved: '0' };
  const impostor = { ...unverified, ticker: 'USDT', contract: { imitates: 'USDT' }, verification: { method: 'compared', at: 1 } };
  const moves = [move({ id: 'a', assetId: 'rgb:other', at: 1000, amount: '50' }), move({ id: 'b', assetId: 'rgb:other', at: 2000, amount: '50' })];
  assert.equal(confirmedAssetHistory(unverified, moves), null);
  assert.equal(confirmedAssetHistory(impostor, moves), null);
});
