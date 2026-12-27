import assert from 'node:assert/strict';
import test from 'node:test';
import { error, flush, harness } from './core-fake-link.mjs';

const FEATURES = ['wallet.read', 'wallet.propose'];

async function linked(features) {
  const h = harness();
  const signals = [];
  h.engine.walletLink.onSignal((signal) => signals.push(signal));
  await h.start();
  h.event('hello', { protocol: 1, desktopVersion: '1.4.0', pingMs: 25000, ...(features && { features }) });
  await flush();
  return { h, link: h.engine.walletLink, signals };
}

test('features are the ones of the last hello and end with the connection', async () => {
  const { h, link, signals } = await linked(FEATURES);
  assert.ok(link.hasFeature('wallet.read') && link.hasFeature('wallet.propose'));
  assert.deepEqual(signals, ['hello']);
  h.status({ phase: 'offline', reason: 'unreachable', features: [] });
  assert.equal(link.hasFeature('wallet.read'), false);
});

test('proposals need the reading part, and Desktop 1.3 has neither', async () => {
  assert.equal((await linked(['wallet.propose'])).link.hasFeature('wallet.propose'), false);
  const old = await linked(null);
  assert.equal(old.link.isConnected(), true);
  assert.equal(old.link.hasFeature('wallet.read'), false);
});

test('an unknown wallet route turns off the wallet until the next hello and not the chats', async () => {
  const { h, link } = await linked(FEATURES);
  h.computer.answer = (method, path) => (path.startsWith('/wallet/') ? error('ROUTE_NOT_FOUND', 404) : undefined);
  assert.equal((await link.call('PUT', '/wallet/state', {})).failure.code, 'ROUTE_NOT_FOUND');
  assert.equal(link.hasFeature('wallet.read'), false);
  assert.equal(h.state().link.phase, 'connected');
  assert.equal((await h.actions.refresh()).ok, true);
  h.event('hello', { protocol: 1, desktopVersion: '1.4.0', pingMs: 25000, features: FEATURES });
  assert.equal(link.hasFeature('wallet.read'), true);
});

test('a proposal event and a resync ask to read the proposals again', async () => {
  const { h, signals } = await linked(FEATURES);
  h.event('wallet.proposal', { proposalId: '7b1f0c52-6a3d-4e8f-9c21-0d4e5f6a7b8c', state: 'open' }, 2);
  h.event('resync', {}, 3);
  await flush();
  assert.deepEqual(signals, ['hello', 'proposal', 'proposal']);
});

test('a revocation is announced and deletes the sealed file', async () => {
  const { h, link, signals } = await linked(FEATURES);
  assert.equal(await link.write({ sharing: true }), true);
  h.event('closing', { reason: 'revoked' });
  await flush();
  assert.equal(signals.at(-1), 'unlinked');
  assert.equal(await link.read(), null);
  assert.equal((await link.call('GET', '/wallet/proposals')).failure.code, 'NOT_LINKED');
});
