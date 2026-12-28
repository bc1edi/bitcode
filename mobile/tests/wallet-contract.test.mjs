import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assets, createFakeEngine, servers } from './wallet-fake-engine.mjs';

const toBob = { assetId: 'btc', destination: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', amount: '1000', feeRate: 'normal' };

test('a wallet is created once and only over encrypted connections', async () => {
  const { engine } = createFakeEngine();
  assert.equal((await engine.balances()).code, 'NO_WALLET');
  assert.equal((await engine.create({ ...servers, esploraUrl: 'http://example' })).code, 'SERVER_NOT_HTTPS');
  assert.equal((await engine.create(servers)).value.phase, 'ready');
  assert.equal((await engine.create(servers)).code, 'WALLET_EXISTS');
});

test('a review is sent once, exactly as shown', async () => {
  const { engine } = createFakeEngine({ phase: 'ready', sats: '5000' });
  const { value: review } = await engine.prepareSend(toBob);
  assert.equal(BigInt(review.amount) + BigInt(review.feeSats) + BigInt(review.carrierSats) + BigInt(review.changeSats), 5000n);
  review.amount = '1';
  const [first, second] = await Promise.all([engine.confirmSend(review.id), engine.confirmSend(review.id)]);
  assert.equal(first.value.state, 'sent');
  assert.equal(second.code, 'REVIEW_NOT_FOUND');
  assert.equal((await engine.history()).value[0].amount, '1000');
});

test('expired and discarded reviews cannot be sent', async () => {
  let time = 0;
  const { engine } = createFakeEngine({ phase: 'ready', sats: '5000', now: () => time });
  const late = (await engine.prepareSend(toBob)).value;
  time = late.expiresAt;
  assert.equal((await engine.confirmSend(late.id)).code, 'REQUEST_EXPIRED');
  const dropped = (await engine.prepareSend(toBob)).value;
  await engine.discard(dropped.id);
  assert.equal((await engine.confirmSend(dropped.id)).code, 'REVIEW_NOT_FOUND');
  assert.equal((await engine.balances()).value[0].spendable, '5000');
});

test('an asset needs sats too, and one the engine does not hold is refused', async () => {
  const { engine } = createFakeEngine({ phase: 'ready', sats: '100', usdt: '2000000' });
  const send = { ...toBob, assetId: assets.usdt.id, amount: '1000000' };
  assert.equal((await engine.prepareSend(send)).code, 'INSUFFICIENT_SATS');
  assert.equal((await engine.prepareSend({ ...send, assetId: 'rgb:never-seen' })).code, 'ASSET_UNKNOWN');
});

test('a send in doubt stays in the history without a transaction id', async () => {
  const { engine, nextOutcome } = createFakeEngine({ phase: 'ready', sats: '5000' });
  nextOutcome('uncertain');
  const { value: review } = await engine.prepareSend(toBob);
  assert.deepEqual((await engine.confirmSend(review.id)).value, { state: 'uncertain', txid: null });
  assert.equal((await engine.history()).value[0].state, 'uncertain');
});

test('moving an asset makes the copy outdated until a new one is written', async () => {
  const { engine } = createFakeEngine({ phase: 'ready', sats: '5000', usdt: '2000000' });
  await engine.exportBackup();
  const { value: review } = await engine.prepareSend({ ...toBob, assetId: assets.usdt.id, amount: '1000000' });
  await engine.confirmSend(review.id);
  assert.equal((await engine.status()).value.backup.outdated, true);
  await engine.exportBackup();
  assert.equal((await engine.status()).value.backup.outdated, false);
});
