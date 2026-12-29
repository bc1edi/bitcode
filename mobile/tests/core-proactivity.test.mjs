import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isReserveMissing, phoneAlerts, phoneAlertSettings } from '../src/core/proactivity.ts';
import { createWalletController } from '../src/wallet/controller.ts';
import { assets, createFakeEngine } from './wallet-fake-engine.mjs';

const bitcoin = { asset: assets.btc, spendable: '9000', incoming: '0', reserved: '0' };
const wallet = { status: { phase: 'ready', assetsMissing: false }, balances: [bitcoin], movements: [] };
const show = ({ settings, proposal = null, ...change } = {}) => phoneAlerts({ settings: phoneAlertSettings(settings), proposal, wallet: { ...wallet, ...change } });

test('settings of an earlier version show every alert', () => {
  assert.deepEqual(phoneAlertSettings(undefined), { paused: false, proposals: true, reserve: true, isReserveDismissed: false });
  assert.deepEqual(show({ proposal: { step: 'open' } }), ['proposal', 'reserve']);
});

test('a missing reserve is reported only when the wallet can tell and has funds', () => {
  assert.equal(isReserveMissing(wallet), true);
  assert.equal(isReserveMissing({ ...wallet, balances: [{ ...bitcoin, reserved: '5000' }] }), false);
  assert.equal(isReserveMissing({ ...wallet, balances: [{ ...bitcoin, spendable: '0' }] }), null);
  assert.equal(isReserveMissing({ ...wallet, balances: [] }), null);
  assert.equal(isReserveMissing({ ...wallet, status: null }), null);
  for (const change of [{ phase: 'unconfirmed' }, { assetsMissing: true }]) assert.equal(isReserveMissing({ ...wallet, status: { ...wallet.status, ...change } }), null);
});

test('a reserve on its way is not asked for again, a failed one is', () => {
  const reserve = (state) => [{ kind: 'reserve', state }];
  assert.deepEqual(show({ movements: reserve('pending') }), []);
  assert.deepEqual(show({ movements: reserve('failed') }), ['reserve']);
});

test('a closed proposal gives no alert, and each switch hides only its own', () => {
  assert.deepEqual(show({ proposal: { step: 'closed' }, settings: { reserve: false } }), []);
  const proposal = { step: 'review' };
  assert.deepEqual(show({ proposal, settings: { proposals: false } }), ['reserve']);
  assert.deepEqual(show({ proposal, settings: { isReserveDismissed: true } }), ['proposal']);
  assert.deepEqual(show({ proposal, settings: { paused: true } }), []);
});

test('the state of the wallet controller has what the alerts read', async () => {
  const { engine, calls } = createFakeEngine({ phase: 'ready', sats: '5000' });
  const controller = createWalletController(engine);
  await controller.open();
  const before = calls.length;
  assert.deepEqual(phoneAlerts({ settings: phoneAlertSettings(), proposal: null, wallet: controller.getState() }), ['reserve']);
  assert.equal(calls.length, before);
});
