// The state the phone sends, against the schema of the contract and the real code of Desktop.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { checkWalletState } from '../../desktop/core/phone-wallet-messages.mjs';
import { load, walletSchemas } from '../../desktop/tests/phone-wallet-desktop.mjs';
import { movementId, sharedState, stateBody } from '../src/wallet/share/sharedState.ts';
import { openShare, usdt } from './wallet-share-desktop.mjs';

const KEY = Buffer.alloc(32, 7).toString('base64url');
const NOW = 1_798_390_800_000;
const TXID = 'ab'.repeat(32);
const btc = { id: 'btc', ticker: 'BTC', name: 'Bitcoin', precision: 8, source: 'bitcoin' };
const token = (id, change = {}) => ({ id, ticker: 'USDT', name: 'Tether USD', precision: 6, source: 'unknown', ...change });
const status = { phase: 'ready', network: 'mutinynet', servers: null, refreshedAt: NOW - 4200, backup: { madeAt: null, outdated: true }, assetsMissing: false, walletId: 'ERPwqU9FxLBoh26RdfaHsA', contents: 'c1' };
const balance = (asset, spendable = '1') => ({ asset, spendable, incoming: '0', reserved: '0' });
const movement = (change) => ({ id: TXID, kind: 'payment', asset: btc, direction: 'out', amount: '25000', feeSats: '300', state: 'confirmed', txid: TXID, at: NOW - 5000, ...change });
const input = (change) => ({ status, balances: [balance(btc, '152300')], movements: [], movementKey: KEY, latestCopy: null, acceptsProposals: false, ...change });

const isValid = walletSchemas.getSchema('wallet-propose#/definitions/WalletStateRequest');
function bodyOf(change) {
  const body = stateBody(sharedState(input(change)), 41, NOW);
  assert.ok(isValid(body), walletSchemas.errorsText(isValid.errors));
  checkWalletState(body);
  return body;
}

test('the body follows the contract and never holds a transaction id, a fee or a source', () => {
  const body = bodyOf({
    balances: [balance(token(usdt), '20000000'), balance(btc, '152300')],
    movements: [movement(), movement({ id: 'transfer-3', asset: token(usdt), direction: 'in', at: NOW }), movement({ id: 'r', kind: 'reserve' })],
    latestCopy: { copyId: `c_${'1'.repeat(32)}`, walletId: status.walletId, contents: 'c0', madeAt: 1, receivedAt: 1, bytes: 1 },
  });
  assert.equal(body.assets[0].assetId, 'btc');
  assert.deepEqual(body.movements.map(({ at }) => at), [NOW, NOW - 5000]);
  assert.deepEqual(body.latestCopy, { copyId: `c_${'1'.repeat(32)}`, outdated: true });
  assert.equal(body.refreshedAgoMs, 4200);
  const text = JSON.stringify(body);
  for (const secret of [TXID, 'fee', 'source', 'unknown', 'txid']) assert.equal(text.includes(secret), false, secret);
  assert.equal(body.movements[1].id, createHmac('sha256', Buffer.alloc(32, 7)).update(TXID).digest().subarray(0, 16).toString('base64url'));
  assert.notEqual(movementId(Buffer.alloc(32, 8).toString('base64url'), TXID), body.movements[1].id);
});

test('more than 50 assets or movements are cut, and so are movements of an asset left out', () => {
  const tokens = Array.from({ length: 60 }, (_, i) => token(usdt.replace('rHl0WnFw', `rHl0W${String(i).padStart(3, '0')}`), { ticker: `${'T'.repeat(31)}😀` }));
  const movements = [
    ...Array.from({ length: 70 }, (_, i) => movement({ id: `m${i}`, at: NOW + i })),
    movement({ id: 'hidden', asset: tokens[59], at: NOW + 1000 }),
  ];
  const body = bodyOf({ balances: [balance(btc), ...tokens.map((asset) => balance(asset))], movements });
  assert.equal(body.assets.length, 50);
  assert.equal(body.assetsTruncated, true);
  assert.equal(body.assets[1].ticker, 'T'.repeat(31));
  assert.equal(body.movements.length, 50);
  assert.equal(body.movements[0].at, NOW + 69);
  assert.ok(JSON.stringify(body).length < 64 * 1024);
});

test('nothing is said before the wallet has an id and a bitcoin balance', () => {
  assert.equal(sharedState(input({ status: { ...status, walletId: null } })), null);
  assert.equal(sharedState(input({ balances: [] })), null);
});

test('the part of proposals is left out for a computer without it, and an old clock gives no negative age', () => {
  assert.equal('acceptsProposals' in stateBody(sharedState(input({ acceptsProposals: null })), 1, NOW), false);
  assert.equal(stateBody(sharedState(input({})), 1, NOW - 60_000).refreshedAgoMs, 0);
});

test('the body has the fields of the example and no others', () => {
  const example = load('wallet-propose/exchanges.json').find(({ name }) => name === 'accept proposals').request.body;
  const body = bodyOf({ movements: [movement()] });
  const names = (value) => Object.keys(value).sort();
  assert.deepEqual(names(body), names(example));
  assert.deepEqual(names(body.assets[0]), names(example.assets[0]));
  assert.deepEqual(names(body.movements[0]), names(example.movements[0]));
});

test('sharing starts off, sends once turned on, and keeps to one body every ten seconds', async (t) => {
  const world = await openShare(t);
  assert.equal(world.calls.length, 0);
  assert.deepEqual([world.state().sharing.on, world.state().copies.on, world.state().proposals.on], [false, false, false]);
  assert.equal((await world.share.actions.setSharing(true)).ok, true);
  await world.settle();
  assert.equal(world.sent('PUT', '/wallet/state').length, 1);
  assert.equal((await world.desktop.ui('wallet.overview')).phone.status, 'shared');
  world.wallet.setState({ refreshedAt: world.now() });
  world.wallet.setState({ refreshedAt: world.now() + 1 });
  await world.settle();
  assert.equal(world.sent('PUT', '/wallet/state').length, 1);
  await world.advance(9_000);
  assert.equal(world.sent('PUT', '/wallet/state').length, 1);
  await world.advance(1_000);
  assert.deepEqual(world.sent('PUT', '/wallet/state').map(({ body }) => body.revision), [1, 2]);
  await world.advance(60_000);
  assert.equal(world.sent('PUT', '/wallet/state').length, 2);
  assert.equal(world.state().sharing.sentAt > 0, true);
});

test('after a lost answer the same revision is repeated, also by an app that starts again', async (t) => {
  const world = await openShare(t);
  world.losesAnswer = () => true;
  await world.share.actions.setSharing(true);
  await world.settle();
  assert.equal(world.state().sharing.failure, 'UNREACHABLE');
  await world.boot();
  world.losesAnswer = () => false;
  await world.advance(20_000);
  const bodies = world.sent('PUT', '/wallet/state').map(({ body }) => body);
  assert.ok(bodies.length >= 2);
  assert.ok(bodies.every(({ revision }) => revision === 1));
  assert.equal(world.state().sharing.failure, null);
  assert.equal(world.state().sharing.on, true);
});

test('turning off is told at every connection until the computer confirms, and a late state cannot undo it', async (t) => {
  const world = await openShare(t);
  await world.shareEverything();
  const late = world.sent('PUT', '/wallet/state').at(-1).body;
  world.losesRequest = () => true;
  assert.equal((await world.share.actions.setSharing(false)).ok, true);
  await world.settle();
  assert.equal(world.state().sharing.computerHasOldData, true);
  assert.equal(world.state().proposals.on, false);
  await world.disconnect();
  await world.boot({ connect: false });
  assert.equal(world.state().sharing.computerHasOldData, true);
  world.losesRequest = () => false;
  await world.connect();
  assert.equal(world.state().sharing.computerHasOldData, false);
  assert.deepEqual(world.sent('PUT', '/wallet/state').at(-1).body, { sharing: false, revision: late.revision + 1 });
  assert.equal((await world.lan.call('PUT', '/wallet/state', late)).body.sharing, false);
  assert.equal((await world.desktop.ui('wallet.overview')).phone.status, 'not_shared');
});

test('off that could not be written is known, written as soon as there is room, and still off after a restart', async (t) => {
  const world = await openShare(t, { usdt: '5000000' });
  await world.shareEverything();
  assert.equal((await world.share.actions.setCopies(true)).ok, true);
  await world.settle();
  assert.equal(world.state().unsaved, false);
  await world.disconnect();
  world.h.phone.writeError = true;
  assert.equal((await world.share.actions.setSharing(false)).failure.code, 'STORAGE_FAILED');
  assert.equal((await world.share.actions.setCopies(false)).failure.code, 'STORAGE_FAILED');
  await world.advance(60_000);
  const isOn = () => [world.state().sharing.on, world.state().proposals.on, world.state().copies.on];
  assert.deepEqual([...isOn(), world.state().unsaved], [false, false, false, true]);
  world.h.phone.writeError = false;
  await world.advance(120_000);
  assert.equal(world.state().unsaved, false);
  await world.boot({ connect: false });
  assert.deepEqual([...isOn(), world.state().sharing.computerHasOldData], [false, false, false, true]);
});

test('turning off again writes at once what could not be written', async (t) => {
  const world = await openShare(t);
  await world.shareEverything();
  await world.disconnect();
  world.h.phone.writeError = true;
  await world.share.actions.setSharing(false);
  world.h.phone.writeError = false;
  assert.equal((await world.share.actions.setSharing(false)).ok, true);
  assert.equal(world.state().unsaved, false);
  await world.boot({ connect: false });
  assert.equal(world.state().sharing.on, false);
});

test('the user can ask to write the choices again', async (t) => {
  const world = await openShare(t);
  await world.shareEverything();
  world.h.phone.writeError = true;
  await world.share.actions.setSharing(false);
  assert.equal((await world.share.actions.saveAgain()).failure.code, 'STORAGE_FAILED');
  assert.equal(world.state().unsaved, true);
  world.h.phone.writeError = false;
  assert.equal((await world.share.actions.saveAgain()).ok, true);
  assert.equal(world.state().unsaved, false);
});

test('a phone whose revision fell behind goes past the one of the computer', async (t) => {
  const world = await openShare(t);
  await world.share.actions.setSharing(true);
  await world.settle();
  const { body } = world.sent('PUT', '/wallet/state')[0];
  await world.lan.call('PUT', '/wallet/state', { ...body, revision: 90 });
  world.wallet.setState({ refreshedAt: world.now() });
  await world.advance(30_000);
  assert.equal(world.sent('PUT', '/wallet/state').at(-1).body.revision, 91);
  assert.equal(world.state().sharing.failure, null);
});

test('without room on the phone nothing is sent, because the revision could not be saved', async (t) => {
  const world = await openShare(t);
  await world.share.actions.setSharing(true);
  await world.settle();
  world.h.phone.writeError = true;
  world.wallet.setState({ refreshedAt: world.now() });
  await world.advance(20_000);
  assert.equal(world.sent('PUT', '/wallet/state').length, 1);
  world.h.phone.writeError = false;
  await world.advance(60_000);
  assert.deepEqual(world.sent('PUT', '/wallet/state').map(({ body }) => body.revision), [1, 2]);
});

test('the state goes away with the wallet and stops while the wallet is blocked', async (t) => {
  const world = await openShare(t);
  await world.shareEverything();
  const before = world.sent('PUT', '/wallet/state').length;
  world.wallet.setState({ phase: 'blocked' });
  await world.advance(30_000);
  assert.equal(world.sent('PUT', '/wallet/state').length, before);
  world.wallet.setState({ phase: 'ready' });
  await world.wallet.engine.erase();
  await world.advance(30_000);
  assert.deepEqual([world.state().sharing.on, world.state().proposals.on], [false, false]);
  assert.equal((await world.desktop.ui('wallet.overview')).phone.status, 'not_shared');
});

test('Desktop 1.3 gets no wallet request and the switch says why', async (t) => {
  const world = await openShare(t, { features: [], withoutWallet: true });
  assert.equal(world.state().computer, 'needs_update');
  for (const name of ['setSharing', 'setCopies', 'setProposals']) assert.equal((await world.share.actions[name](true)).failure.code, 'DESKTOP_TOO_OLD', name);
  assert.equal((await world.share.actions.loadCopies()).failure.code, 'ROUTE_NOT_FOUND');
  assert.equal(world.calls.length, 0);
  assert.equal(world.h.state().link.phase, 'connected');
});

test('a computer with the reading part alone never hears of proposals', async (t) => {
  const world = await openShare(t, { features: ['wallet.read'] });
  assert.equal((await world.share.actions.setSharing(true)).ok, true);
  assert.equal((await world.share.actions.setProposals(true)).failure.code, 'DESKTOP_TOO_OLD');
  await world.settle();
  assert.equal('acceptsProposals' in world.sent('PUT', '/wallet/state')[0].body, false);
  assert.equal(world.sent('GET', '/wallet/proposals').length, 0);
});

test('a revocation turns everything off, deletes the keys and leaves the wallet', async (t) => {
  const world = await openShare(t, { usdt: '5000000' });
  await world.shareEverything();
  assert.equal((await world.share.actions.setCopies(true)).ok, true);
  await world.settle();
  assert.equal(world.wallet.hasCopyKey(), true);
  world.h.event('closing', { reason: 'revoked' });
  await world.settle();
  const { sharing, copies, proposals, computer } = world.state();
  assert.deepEqual([sharing.on, sharing.computerHasOldData, copies.on, copies.stored, proposals.on, computer], [false, false, false, null, false, 'not_linked']);
  assert.equal(world.wallet.hasCopyKey(), false);
  assert.equal(world.h.files.has('wallet'), false);
  assert.equal((await world.wallet.engine.status()).value.phase, 'ready');
  await world.boot({ connect: false });
  assert.equal(world.state().sharing.on, false);
});
