import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dottedGlowPaths, nearestPointIndex, stepAreaPath, stepPath, timePositions, valuePositions } from '../src/ui/wallet/chartGeometry.ts';
import { confirmedAssetHistory } from '../src/wallet/balanceHistory.ts';
import { assets } from './wallet-fake-engine.mjs';

const BTC_BALANCE = { asset: assets.btc, spendable: '184200', incoming: '0', reserved: '32000' };
const USDT_BALANCE = { asset: assets.usdt, spendable: '21000000', incoming: '3000000', reserved: '0' };
const move = (overrides = {}) => ({
  id: 'm',
  kind: 'payment',
  asset: assets.btc,
  direction: 'in',
  amount: '100000',
  feeSats: null,
  state: 'confirmed',
  at: 1_700_000_000_000,
  txid: 'a'.repeat(64),
  ...overrides,
});

test('BTC history reconstructs backwards with BigInt, fees and reserves', () => {
  const movements = [
    move({ id: 'm3', kind: 'reserve', asset: assets.btc, direction: 'out', amount: '0', feeSats: '312', at: 3000 }),
    move({ id: 'm2', asset: assets.btc, direction: 'out', amount: '20000', feeSats: '400', at: 2000 }),
    move({ id: 'm1', asset: assets.btc, direction: 'in', amount: '100000', feeSats: null, at: 1000 }),
  ];
  // Current total: 184200 + 32000 = 216200n
  assert.deepEqual(confirmedAssetHistory(BTC_BALANCE, movements), [
    { time: 1000, value: 236912n },
    { time: 2000, value: 216512n },
    { time: 3000, value: 216200n },
  ]);
});

test('a reserve movement costs only its fee even if amount is non-zero', () => {
  const balance = { ...BTC_BALANCE, spendable: '90000', reserved: '10000' };
  const movements = [
    move({ id: 'r1', kind: 'payment', direction: 'in', amount: '100350', at: 1000 }),
    move({ id: 'r2', kind: 'reserve', direction: 'out', amount: '10000', feeSats: '350', at: 2000 }),
  ];
  assert.deepEqual(confirmedAssetHistory(balance, movements), [
    { time: 1000, value: 100350n },
    { time: 2000, value: 100000n },
  ]);
});

test('USDT history keeps exact BigInt units beyond Number.MAX_SAFE_INTEGER and includes reserved tokens', () => {
  const huge = { ...USDT_BALANCE, spendable: '9007199254740993', reserved: '1000000' };
  const movements = [
    move({ id: 'u2', asset: assets.usdt, direction: 'out', amount: '2', feeSats: '500', at: 2000 }),
    move({ id: 'u1', asset: assets.usdt, direction: 'in', amount: '1000000', feeSats: null, at: 1000 }),
    move({ id: 'u0', asset: assets.usdt, direction: 'in', amount: '3000000', state: 'pending', at: 3000, txid: null }),
    move({ id: 'uf', asset: assets.usdt, direction: 'out', amount: '99999999', state: 'failed', at: 2500 }),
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
  const btc = { ...BTC_BALANCE, spendable: '100000', reserved: '0' };
  assert.deepEqual(confirmedAssetHistory(btc, movements), [
    { time: 1000, value: 80500n },
    { time: 2000, value: 100000n },
  ]);
});

test('incomplete, inconsistent or unconfirmed data hides the chart', () => {
  const twoBtc = [move({ id: 'a', at: 1000 }), move({ id: 'b', at: 2000, direction: 'out', amount: '1000', feeSats: '200' })];
  assert.equal(confirmedAssetHistory(BTC_BALANCE, twoBtc, { error: 'SERVER_UNREACHABLE' }), null);
  // Missing fee on outgoing BTC
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [move({ id: 'a', at: 1000 }), move({ id: 'b', at: 2000, direction: 'out', amount: '1000', feeSats: null })]), null);
  // Missing fee on reserve
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [move({ id: 'a', at: 1000 }), move({ id: 'b', kind: 'reserve', at: 2000, direction: 'out', amount: '0', feeSats: null })]), null);
  // Invalid incoming reserve direction
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [move({ id: 'a', at: 1000 }), move({ id: 'b', kind: 'reserve', at: 2000, direction: 'in', amount: '0', feeSats: '200' })]), null);
  // Confirmed outgoing token hides BTC chart because Movement omits carrierSats
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [...twoBtc, move({ id: 'c', asset: assets.usdt, direction: 'out', amount: '1000', feeSats: '593', at: 3000 })]), null);
  // Missing fee on outgoing USDT also hides BTC chart
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [move({ id: 'a', at: 1000 }), move({ id: 'b', asset: assets.usdt, direction: 'out', amount: '1000', feeSats: null })]), null);
  // Incoming confirmed USDT may carry unreported BTC delivery sats
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [move({ id: 'a', at: 1000 }), move({ id: 'b', asset: assets.usdt, direction: 'in', amount: '1000', feeSats: null })]), null);
  // Pending BTC movement may already affect spendable
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [...twoBtc, move({ id: 'c', at: 3000, state: 'pending' })]), null);
  // Pending broadcast outgoing token may already have spent BTC fee
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [...twoBtc, move({ id: 'c', asset: assets.usdt, direction: 'out', state: 'pending', at: 3000, txid: 'b'.repeat(64) })]), null);
  // Pending incoming RGB transfer can already affect colored.future (reserved BTC)
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [...twoBtc, move({ id: 'c', asset: assets.usdt, direction: 'in', state: 'pending', at: 3000, txid: 'd'.repeat(64) })]), null);
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [...twoBtc, move({ id: 'c', asset: assets.usdt, direction: 'in', state: 'pending', at: 3000, txid: null })]), null);
  // Uncertain USDT movement hides USDT chart
  assert.equal(confirmedAssetHistory(USDT_BALANCE, [move({ id: 'a', asset: assets.usdt, at: 1000 }), move({ id: 'b', asset: assets.usdt, at: 2000 }), move({ id: 'c', asset: assets.usdt, at: 3000, state: 'uncertain' })]), null);
  // Broadcast pending outgoing USDT movement hides USDT chart
  assert.equal(confirmedAssetHistory(USDT_BALANCE, [move({ id: 'a', asset: assets.usdt, at: 1000 }), move({ id: 'b', asset: assets.usdt, at: 2000 }), move({ id: 'c', asset: assets.usdt, direction: 'out', state: 'pending', at: 3000, txid: 'c'.repeat(64) })]), null);
  // Missing assets warning hides token chart
  assert.equal(confirmedAssetHistory(USDT_BALANCE, [move({ id: 'a', asset: assets.usdt, at: 1000 }), move({ id: 'b', asset: assets.usdt, at: 2000 })], { assetsMissing: true }), null);
  // Decimal or negative amounts refused
  assert.equal(confirmedAssetHistory({ ...BTC_BALANCE, spendable: '100.5' }, twoBtc), null);
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [move({ id: 'a', at: 1000, amount: '10.5' }), move({ id: 'b', at: 2000 })]), null);
  // Negative reconstructed balance refused
  assert.equal(confirmedAssetHistory({ ...BTC_BALANCE, spendable: '50000', reserved: '0' }, [move({ id: 'a', at: 1000, amount: '40000' }), move({ id: 'b', at: 2000, amount: '20000' })]), null);
  // Missing or invalid timestamp refused
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [move({ id: 'a', at: 0 }), move({ id: 'b', at: 2000 })]), null);
  // Fewer than two distinct timestamps refused
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [move({ id: 'a', at: 1000 })]), null);
  assert.equal(confirmedAssetHistory(BTC_BALANCE, [move({ id: 'a', at: 1000 }), move({ id: 'b', at: 1000 })]), null);
});

test('unverified and lookalike tokens never get a chart', () => {
  const unknown = { id: 'rgb:other', ticker: 'TEST', name: 'Test token', precision: 6, source: 'unknown', issued: null, createdAt: null };
  const impostor = { ...unknown, id: 'rgb:impostor', ticker: 'USDT', name: 'Tether' };
  const moves = (asset) => [move({ id: 'a', asset, at: 1000, amount: '50' }), move({ id: 'b', asset, at: 2000, amount: '50' })];
  const unknownBalance = { asset: unknown, spendable: '100', incoming: '0', reserved: '0' };
  const impostorBalance = { asset: impostor, spendable: '100', incoming: '0', reserved: '0' };

  assert.equal(confirmedAssetHistory(unknownBalance, moves(unknown)), null);
  assert.equal(confirmedAssetHistory(impostorBalance, moves(impostor), { verifiedTokens: [{ assetId: impostor.id, at: 1 }] }), null);
  assert.deepEqual(confirmedAssetHistory(unknownBalance, moves(unknown), { verifiedTokens: [{ assetId: unknown.id, at: 1 }] }), [
    { time: 1000, value: 50n },
    { time: 2000, value: 100n },
  ]);
  // A token claiming source 'bitcoin' with a different id is rejected
  const fakeBtc = { ...assets.btc, id: 'rgb:fakebtc' };
  assert.equal(confirmedAssetHistory({ asset: fakeBtc, spendable: '100', incoming: '0', reserved: '0' }, moves(fakeBtc)), null);
});

test('geometry spaces timestamps proportionally, draws steps, and scales huge BigInt values safely', () => {
  const points = [
    { time: 0, value: 0n },
    { time: 2000, value: 9_223_372_036_854_775_807n },
    { time: 10000, value: 18_446_744_073_709_551_615n },
  ];
  const xs = timePositions(points, 0, 100);
  assert.deepEqual(xs, [0, 20, 100]);

  const ys = valuePositions(points, 10, 110);
  assert.equal(ys[0], 110);
  assert.ok(ys[1] > ys[2] && ys[2] > 10);
  assert.ok(Math.abs(ys[1] - 65.36) < 0.1);

  assert.equal(stepPath(xs, [100, 50, 20]), 'M0,100H20V50H100V20');
  assert.equal(stepAreaPath(xs, [100, 50, 20], 110), 'M0,100H20V50H100V20L100,110L0,110Z');
  assert.equal(nearestPointIndex(xs, 14), 1);
  assert.equal(nearestPointIndex(xs, 80), 2);

  const glow = dottedGlowPaths(xs, [100, 50, 20], 10, 110);
  assert.ok(glow.bright.length > 0 && glow.medium.length > 0);
  assert.ok(!glow.bright.includes('NaN') && !glow.medium.includes('NaN') && !glow.faint.includes('NaN'));
  // Zero-valued flat series stays cleanly on baseline without NaN
  assert.deepEqual(valuePositions([{ value: 0n }, { value: 0n }], 10, 110), [110, 110]);
});
