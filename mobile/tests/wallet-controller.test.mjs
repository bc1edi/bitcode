import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWalletController, hasUncertainSend } from '../src/wallet/controller.ts';
import { assets, createFakeEngine } from './wallet-fake-engine.mjs';

const toBob = { assetId: 'btc', destination: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', amount: '1000', feeRate: 'normal' };
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function opened(options = {}, controllerOptions) {
  const fake = createFakeEngine({ phase: 'ready', sats: '5000', ...options });
  const wallet = createWalletController(fake.engine, controllerOptions);
  await wallet.open();
  await tick();
  const count = (name) => fake.calls.filter((call) => call.name === name).length;
  return { ...fake, wallet, count, state: () => wallet.getState() };
}

test('opening reads status, balances and history once', async () => {
  const { state, count, wallet } = await opened();
  assert.equal(state().status.phase, 'ready');
  assert.equal(state().balances[0].spendable, '5000');
  await wallet.open();
  assert.deepEqual([count('status'), count('balances'), count('history')], [1, 1, 1]);
});

test('without a wallet nothing else is asked until one appears', async () => {
  const { state, count, engine } = await opened({ phase: 'none' });
  assert.equal(count('balances'), 0);
  const { servers } = await import('./wallet-fake-engine.mjs');
  await engine.create(servers);
  await tick();
  assert.equal(state().status.phase, 'ready');
  assert.equal(count('balances'), 1);
});

test('two taps on Confirm make one call', async () => {
  const { wallet, state, count } = await opened();
  await wallet.prepare(toBob);
  await Promise.all([wallet.confirm(), wallet.confirm()]);
  assert.equal(count('confirmSend'), 1);
  assert.equal(state().send.step, 'sent');
  assert.equal(state().movements[0].amount, '1000');
  assert.equal(state().balances[0].spendable, '3700');
});

test('while signing, nothing discards or replaces the review', async () => {
  const { wallet, state, count, hold } = await opened();
  await wallet.prepare(toBob);
  const release = hold('confirmSend');
  const confirming = wallet.confirm();
  wallet.discard();
  wallet.dismiss();
  await wallet.prepare(toBob);
  assert.equal(state().send.step, 'confirming');
  release();
  await confirming;
  assert.deepEqual([count('prepareSend'), count('discard'), state().send.step], [1, 0, 'sent']);
});

test('a late review does not come back after the user left', async () => {
  const { wallet, state, count, hold } = await opened();
  const release = hold('prepareSend');
  const preparing = wallet.prepare(toBob);
  wallet.discard();
  release();
  await preparing;
  assert.deepEqual(state().send, { step: 'idle' });
  assert.equal(count('discard'), 1);
});

test('only the latest request becomes the review', async () => {
  const { wallet, state, count, hold } = await opened();
  const release = hold('prepareSend');
  const first = wallet.prepare(toBob);
  const second = wallet.prepare({ ...toBob, amount: '2000' });
  release();
  await Promise.all([first, second]);
  assert.equal(state().send.review.amount, '2000');
  assert.equal(count('discard'), 1);
});

test('a late status answer does not overwrite a newer event', async () => {
  const { wallet, state, engine, hold } = await opened();
  let answer;
  engine.refresh = () => new Promise((resolve) => { answer = resolve; });
  const stale = state().status;
  const refreshing = wallet.refresh();
  const release = hold('exportBackup');
  const exporting = engine.exportBackup();
  release();
  await exporting;
  await engine.showPhrase();
  answer({ ok: true, value: { ...stale, phase: 'damaged' } });
  await refreshing;
  assert.equal(state().status.phase, 'ready');
  assert.equal(state().refreshing, false);
});

test('an expired review is never confirmed', async () => {
  let time = 0;
  const { wallet, state, count } = await opened({ now: () => time }, { now: () => time });
  await wallet.prepare(toBob);
  time = state().send.review.expiresAt;
  await wallet.confirm();
  assert.equal(count('confirmSend'), 0);
  assert.deepEqual([state().send.step, state().sendError], ['idle', 'REQUEST_EXPIRED']);
});

test('a send in doubt never starts again on its own', async () => {
  const { wallet, state, count, nextOutcome } = await opened();
  nextOutcome('uncertain');
  await wallet.prepare(toBob);
  await wallet.confirm();
  await wallet.confirm();
  await wallet.prepare(toBob);
  wallet.discard();
  await wallet.refresh();
  assert.equal(state().send.step, 'uncertain');
  assert.deepEqual([count('confirmSend'), count('prepareSend')], [1, 1]);
  wallet.dismiss();
  assert.equal(state().send.step, 'idle');
  assert.equal(hasUncertainSend(state()), true);
});

test('after a restart the doubt is read from the history', async () => {
  const { wallet, engine, nextOutcome, count } = await opened();
  nextOutcome('uncertain');
  await wallet.prepare(toBob);
  await wallet.confirm();
  wallet.close();
  const restarted = createWalletController(engine);
  await restarted.open();
  await tick();
  assert.equal(restarted.getState().send.step, 'idle');
  assert.equal(hasUncertainSend(restarted.getState()), true);
  assert.equal(count('confirmSend'), 1);
});

test('an unexpected failure while signing counts as doubt', async () => {
  for (const broken of [async () => { throw new Error('bridge lost'); }, async () => ({ ok: false, code: 'INTERNAL', detail: null })]) {
    const { wallet, state, engine } = await opened();
    await wallet.prepare(toBob);
    engine.confirmSend = broken;
    await wallet.confirm();
    assert.equal(state().send.step, 'uncertain');
  }
});

test('a refused fingerprint keeps the review, other refusals drop it', async () => {
  const { wallet, state, failNext } = await opened();
  await wallet.prepare(toBob);
  failNext('confirmSend', 'AUTH_CANCELLED');
  await wallet.confirm();
  assert.deepEqual([state().send.step, state().sendError], ['review', 'AUTH_CANCELLED']);
  failNext('confirmSend', 'SERVER_REFUSED');
  await wallet.confirm();
  assert.deepEqual([state().send.step, state().sendError], ['idle', 'SERVER_REFUSED']);
});

test('a review that differs from the request is refused', async () => {
  const { wallet, state, engine } = await opened({ usdt: '2000000' });
  const prepare = engine.prepareSend;
  for (const change of [{ amount: '1001' }, { asset: assets.usdt }]) {
    engine.prepareSend = async (request) => {
      const result = await prepare(request);
      return { ok: true, value: { ...result.value, ...change } };
    };
    await wallet.prepare(toBob);
    assert.deepEqual([state().send.step, state().sendError], ['idle', 'REVIEW_MISMATCH']);
  }
});

test('failures and rejections of reads become codes', async () => {
  const { wallet, state, failNext, engine } = await opened();
  failNext('refresh', 'SERVER_UNREACHABLE');
  await wallet.refresh();
  assert.equal(state().error, 'SERVER_UNREACHABLE');
  assert.equal(state().balances.length, 1);
  engine.refresh = async () => { throw new Error('boom'); };
  await wallet.refresh();
  assert.equal(state().error, 'INTERNAL');
});

test('erasing empties the view and drops the review; closing drops listeners', async () => {
  const { wallet, state, engine, count } = await opened();
  let changes = 0;
  const stop = wallet.subscribe(() => { changes += 1; });
  await wallet.prepare(toBob);
  await engine.erase();
  await tick();
  assert.deepEqual([state().balances, state().movements, state().send.step], [[], [], 'idle']);
  assert.equal(count('discard'), 1);
  stop();
  wallet.close();
  const seen = changes;
  await engine.refresh();
  assert.equal(changes, seen);
});

test('an asset without its reserve can be sent after creating it once', async () => {
  const { wallet, state, count } = await opened({ sats: '50000', usdt: '2000000', hasReserve: false });
  const token = { ...toBob, assetId: assets.usdt.id, amount: '1000000' };
  await wallet.prepare(token);
  assert.deepEqual([state().send.step, state().sendError, state().hasReserved], ['idle', 'INSUFFICIENT_SATS', false]);
  await wallet.prepareReserve('normal');
  assert.deepEqual([state().send.step, state().send.review.reservedSats], ['reserve', '10000']);
  await Promise.all([wallet.confirmReserve(), wallet.confirmReserve()]);
  assert.equal(count('confirmSend'), 1);
  assert.deepEqual([state().send.step, state().sendError, state().hasReserved], ['idle', null, true]);
  await wallet.prepare(token);
  assert.equal(state().send.step, 'review');
});

test('a reserve can be tried again, dropped or left to expire like a payment', async () => {
  let time = 0;
  const { wallet, state, failNext, count } = await opened({ sats: '50000', now: () => time }, { now: () => time });
  await wallet.prepareReserve('normal');
  failNext('confirmSend', 'AUTH_CANCELLED');
  await wallet.confirmReserve();
  assert.deepEqual([state().send.step, state().send.isConfirming, state().hasReserved], ['reserve', false, false]);
  wallet.discard();
  assert.deepEqual([state().send.step, count('discard')], ['idle', 1]);
  await wallet.prepareReserve('normal');
  time = state().send.review.expiresAt;
  await wallet.confirmReserve();
  assert.deepEqual([state().send.step, state().sendError, count('confirmSend')], ['idle', 'REQUEST_EXPIRED', 1]);
});

test('a reserve whose outcome is unknown is not offered again', async () => {
  const { wallet, state, failNext } = await opened({ sats: '50000' });
  await wallet.prepareReserve('normal');
  failNext('confirmSend', 'INTERNAL');
  await wallet.confirmReserve();
  assert.deepEqual([state().send.step, state().hasReserved], ['idle', true]);
});

test('a busy engine is asked again, and the user sees it only when it stays busy', async () => {
  const waits = [];
  const { wallet, state, failNext, engine } = await opened({}, { wait: async (ms) => { waits.push(ms); } });
  failNext('refresh', 'WALLET_BUSY');
  await wallet.refresh();
  assert.deepEqual([state().error, waits.length], [null, 1]);
  engine.refresh = async () => ({ ok: false, code: 'WALLET_BUSY', detail: null });
  await wallet.refresh();
  assert.equal(state().error, 'WALLET_BUSY');
});

test('the last problem stays on screen while the wallet tries again', async () => {
  const { wallet, state, failNext, hold } = await opened();
  failNext('refresh', 'SERVER_UNREACHABLE');
  await wallet.refresh();
  const release = hold('refresh');
  const retry = wallet.refresh();
  assert.deepEqual([state().refreshing, state().error], [true, 'SERVER_UNREACHABLE']);
  release();
  await retry;
  assert.deepEqual([state().refreshing, state().error], [false, null]);
});
