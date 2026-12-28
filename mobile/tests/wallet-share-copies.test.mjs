// The encrypted copies on the computer, against the real code of Desktop.
import assert from 'node:assert/strict';
import test from 'node:test';
import { backupReminder } from '../src/wallet/backupReminder.ts';
import { servers } from './wallet-fake-engine.mjs';
import { ADDRESS, openShare, usdt } from './wallet-share-desktop.mjs';

async function withCopies(t, options) {
  const world = await openShare(t, { usdt: '5000000', ...options });
  assert.equal((await world.share.actions.setCopies(true)).ok, true);
  await world.settle();
  return world;
}
const puts = (world) => world.sent('PUT', '/wallet/backup');
async function spendToken(world) {
  await world.controller.prepare({ assetId: usdt, destination: 'rgb:invoice-of-a-friend', amount: '1000000', feeRate: 'normal' });
  await world.controller.confirm();
  await world.settle();
}

test('turning copies on asks for the password once and stores a copy that reads back the same', async (t) => {
  const world = await withCopies(t);
  assert.equal(world.wallet.calls.filter(({ name }) => name === 'chooseCopyPassword').length, 1);
  assert.equal(puts(world).length, 1);
  const { stored, problem, sending } = world.state().copies;
  assert.deepEqual([stored.outdated, problem, sending], [false, null, false]);
  const read = await world.lan.call('GET', `/wallet/backup?copy=${stored.copyId}`);
  assert.equal(read.body.data, puts(world)[0].body.data);
  assert.deepEqual(Object.keys(puts(world)[0].body).sort(), ['data', 'madeAt', 'sha256', 'walletId']);
  await world.advance(120_000);
  assert.equal(puts(world).length, 1);
});

test('a copy is made again when the assets change, and three stay on the computer', async (t) => {
  const world = await withCopies(t);
  await world.shareEverything();
  for (let turn = 0; turn < 4; turn += 1) {
    await spendToken(world);
    // The first change comes too soon after the first copy. The others find the computer free.
    assert.equal(world.state().copies.stored.outdated, turn === 0);
    await world.advance(20_000);
    assert.equal(world.state().copies.stored.outdated, false);
  }
  assert.equal(puts(world).length, 5);
  assert.equal(new Set(puts(world).map(({ body }) => body.data)).size, 5);
  const { value: copies } = await world.share.actions.loadCopies();
  assert.equal(copies.length, 3);
  assert.deepEqual(copies.map(({ outdated }) => outdated), [false, true, true]);
  assert.equal(world.sent('PUT', '/wallet/state').at(-1).body.latestCopy.copyId, copies[0].copyId);
});

test('a bitcoin payment needs no new copy', async (t) => {
  const world = await withCopies(t);
  await world.controller.prepare({ assetId: 'btc', destination: ADDRESS, amount: '25000', feeRate: 'normal' });
  await world.controller.confirm();
  await world.advance(60_000);
  assert.equal(puts(world).length, 1);
});

test('after a lost answer the same bytes are sent, and the computer keeps one copy', async (t) => {
  const world = await openShare(t, { usdt: '5000000' });
  world.losesAnswer = (method) => method === 'PUT';
  await world.share.actions.setCopies(true);
  await world.settle();
  assert.equal(world.state().copies.stored, null);
  assert.equal(world.state().copies.problem, 'not_stored');
  world.losesAnswer = () => false;
  await world.advance(60_000);
  assert.equal(world.state().copies.problem, null);
  assert.equal(new Set(puts(world).map(({ body }) => body.sha256)).size, 1);
  assert.equal((await world.share.actions.loadCopies()).value.length, 1);
});

test('an app closed before the answer makes another copy and does not claim the first', async (t) => {
  const world = await openShare(t, { usdt: '5000000' });
  world.losesAnswer = (method) => method === 'PUT';
  await world.share.actions.setCopies(true);
  await world.settle();
  await world.boot({ connect: false });
  assert.equal(world.state().copies.on, true);
  assert.equal(world.state().copies.stored, null);
  world.losesAnswer = () => false;
  await world.connect();
  assert.equal(world.state().copies.stored.outdated, false);
  await world.boot();
  assert.equal(puts(world).length, 2);
  assert.equal(world.state().copies.stored.outdated, false);
});

test('a copy that comes back different does not count as stored', async (t) => {
  const world = await openShare(t, { usdt: '5000000' });
  const answer = world.h.computer.answer;
  world.h.computer.answer = async (method, path, body) => {
    const result = await answer(method, path, body);
    return path.startsWith('/wallet/backup?copy=') ? { ...result, body: JSON.stringify({ ...JSON.parse(result.body), data: 'AAAA' }) } : result;
  };
  await world.share.actions.setCopies(true);
  await world.settle();
  assert.deepEqual([world.state().copies.stored, world.state().copies.problem], [null, 'not_stored']);
});

test('a copy over the limit is not sent', async (t) => {
  const world = await openShare(t, { usdt: '5000000' });
  world.wallet.copyOf(5 * 1024 * 1024 + 1);
  await world.share.actions.setCopies(true);
  await world.advance(120_000);
  assert.equal(world.state().copies.problem, 'too_large');
  assert.equal(puts(world).length, 0);
  assert.equal(world.wallet.calls.filter(({ name }) => name === 'makeStoredCopy').length, 1);
});

test('the largest copy allowed goes through', async (t) => {
  const world = await openShare(t, { usdt: '5000000' });
  world.wallet.copyOf(5 * 1024 * 1024);
  await world.share.actions.setCopies(true);
  for (let turn = 0; turn < 20 && !world.state().copies.stored; turn += 1) await world.settle();
  assert.equal(world.state().copies.stored.bytes, 5 * 1024 * 1024);
});

test('a third wallet is refused until the user makes room on the computer', async (t) => {
  const world = await withCopies(t);
  for (let wallet = 0; wallet < 2; wallet += 1) {
    await world.wallet.engine.erase();
    await world.settle();
    assert.equal(world.state().copies.on, false);
    await world.wallet.engine.create(servers);
    await world.settle();
    assert.equal((await world.share.actions.setCopies(true)).ok, true);
    await world.advance(30_000);
  }
  assert.equal(world.state().copies.problem, 'wallet_limit');
  assert.equal(world.state().copies.stored, null);
  const sent = puts(world).length;
  await world.advance(300_000);
  assert.equal(puts(world).length, sent);
  const { value: copies } = await world.share.actions.loadCopies();
  assert.equal(new Set(copies.map(({ walletId }) => walletId)).size, 2);
});

const deleteOnDesktop = (world, copyId) => world.desktop.ui('wallet.deletePhoneCopy', { deviceId: world.lan.deviceId, copyId, confirmedId: copyId });
function reminderOf(world) {
  const { status, balances } = world.controller.getState();
  return backupReminder({ status, stored: world.state().copies.stored, balances, dismissedAt: null, now: world.now() });
}

test('a copy deleted on the computer is missed at the next connection, and made again', async (t) => {
  const world = await withCopies(t);
  const { copyId } = world.state().copies.stored;
  assert.equal(reminderOf(world), null);
  await deleteOnDesktop(world, copyId);
  await world.disconnect();
  await world.advance(60_000);
  const release = world.wallet.hold('makeStoredCopy');
  await world.connect();
  assert.equal(world.state().copies.stored, null);
  assert.notEqual(reminderOf(world), null);
  release();
  await world.settle();
  assert.equal(world.state().copies.stored.outdated, false);
  assert.equal(puts(world).length, 2);
  assert.equal((await world.share.actions.loadCopies()).value.length, 1);
});

test('a list that cannot be read, or that holds the copy, changes nothing', async (t) => {
  const world = await withCopies(t);
  const { stored } = world.state().copies;
  const { answer } = world.h.computer;
  const lists = [
    { copies: null },
    { copies: [{ copyId: 'cut' }] },
    { copies: [null] },
    // Ours, with a field this app cannot read.
    { copies: [{ copyId: stored.copyId, madeAt: 'yesterday' }] },
  ];
  const reconnect = async () => {
    await world.disconnect();
    await world.advance(60_000);
    await world.connect();
    assert.deepEqual(world.state().copies.stored, stored);
    assert.equal(puts(world).length, 1);
  };
  world.losesAnswer = (method, path) => path === '/wallet/backup';
  await reconnect();
  world.losesAnswer = () => false;
  for (const list of lists) {
    world.h.computer.answer = async (method, path, body) => {
      const result = await answer(method, path, body);
      return method === 'GET' && path === '/wallet/backup' ? { ...result, body: JSON.stringify(list) } : result;
    };
    await reconnect();
  }
  world.h.computer.answer = answer;
  await reconnect();
});

test('turning copies off deletes the key and sends nothing more', async (t) => {
  const world = await withCopies(t);
  assert.equal((await world.share.actions.setCopies(false)).ok, true);
  assert.equal(world.wallet.hasCopyKey(), false);
  await spendToken(world);
  await world.advance(60_000);
  assert.equal(puts(world).length, 1);
  assert.equal(world.state().copies.on, false);
});

test('a lost key is said and does not repeat by itself', async (t) => {
  const world = await withCopies(t);
  await world.wallet.engine.forgetCopyKey();
  await spendToken(world);
  await world.advance(60_000);
  assert.equal(world.state().copies.problem, 'key_missing');
  assert.equal(puts(world).length, 1);
  assert.equal((await world.share.actions.setCopies(true)).ok, true);
  await world.settle();
  assert.equal(world.state().copies.problem, null);
  assert.equal(puts(world).length, 2);
});

test('a cancelled password leaves copies off', async (t) => {
  const world = await openShare(t);
  world.wallet.failNext('chooseCopyPassword', 'AUTH_CANCELLED');
  assert.equal((await world.share.actions.setCopies(true)).failure.code, 'AUTH_CANCELLED');
  assert.equal(world.state().copies.on, false);
  assert.equal(world.calls.length, 0);
});

test('a copy is restored only with the hash the computer declared', async (t) => {
  const world = await withCopies(t);
  const { copyId } = world.state().copies.stored;
  assert.equal((await world.share.actions.restoreCopy(copyId, servers)).failure.code, 'WALLET_EXISTS');
  assert.equal(world.wallet.calls.some(({ name }) => name === 'restoreStoredCopy'), false);
  const before = (await world.wallet.engine.status()).value.walletId;
  await world.wallet.engine.erase();
  await world.settle();
  assert.equal((await world.share.actions.restoreCopy(`c_${'0'.repeat(32)}`, servers)).failure.code, 'COPY_NOT_FOUND');
  assert.equal((await world.share.actions.restoreCopy(copyId, servers)).ok, true);
  const call = world.wallet.calls.findLast(({ name }) => name === 'restoreStoredCopy');
  assert.equal(call.args[1], puts(world)[0].body.data);
  assert.equal(call.args[2], puts(world)[0].body.sha256);
  assert.notEqual((await world.wallet.engine.status()).value.walletId, before);
  assert.equal(world.state().copies.on, false);
});

async function erased(t, options) {
  const world = await withCopies(t, options);
  const { copyId, madeAt } = world.state().copies.stored;
  await world.wallet.engine.erase();
  await world.settle();
  return { world, copyId, madeAt };
}

test('only a restore that has happened has a result, until the wallet is deleted', async (t) => {
  const { world, copyId, madeAt } = await erased(t);
  assert.equal(world.state().restored, null);
  world.wallet.failNext('restoreStoredCopy', 'PHRASE_INVALID');
  await world.share.actions.restoreCopy(copyId, servers);
  assert.equal(world.state().restored, null);
  await world.share.actions.restoreCopy(copyId, servers);
  assert.equal(world.state().restored.madeAt, madeAt);
  await world.settle();
  assert.equal(world.state().restored.madeAt, madeAt);
  await world.wallet.engine.erase();
  await world.settle();
  assert.equal(world.state().restored, null);
});

test('a restored wallet is checked on the network before the old phone can go', async (t) => {
  const { world, copyId } = await erased(t);
  const checks = [];
  world.share.subscribe(() => { if (world.state().restored) checks.push(world.state().restored.check); });
  await world.share.actions.restoreCopy(copyId, servers);
  await world.settle();
  assert.deepEqual([...new Set(checks)], ['checking', 'verified']);
});

test('without an answer of the server the restored wallet stays to be checked, and a retry checks it', async (t) => {
  for (const code of ['SERVER_UNREACHABLE', 'WALLET_BUSY']) {
    const { world, copyId } = await erased(t);
    world.wallet.failNext('refresh', code);
    await world.share.actions.restoreCopy(copyId, servers);
    await world.settle();
    assert.equal(world.state().restored.check, 'unverified', code);
    const refreshed = world.controller.refresh();
    assert.equal(world.state().restored.check, 'checking');
    await refreshed;
    assert.equal(world.state().restored.check, 'verified');
  }
});

test('a restored wallet without some tokens, or that contradicts the network, never counts as checked', async (t) => {
  for (const problem of [{ assetsMissing: true }, { phase: 'blocked' }]) {
    const { world, copyId } = await erased(t);
    await world.share.actions.restoreCopy(copyId, servers);
    await world.settle();
    world.wallet.setState(problem);
    await world.settle();
    assert.equal(world.state().restored.check, 'missing');
  }
});

test('a copy asked for by the user is made again, also when the one on the computer is good', async (t) => {
  const world = await withCopies(t);
  world.share.actions.saveCopy();
  await world.settle();
  assert.equal(puts(world).length, 2);
  await world.advance(120_000);
  assert.equal(puts(world).length, 2);
});

test('a copy asked for without a connection leaves once, when the computer is back', async (t) => {
  const world = await withCopies(t);
  await world.disconnect();
  world.share.actions.saveCopy();
  await world.settle();
  assert.equal(puts(world).length, 1);
  await world.connect();
  await world.advance(120_000);
  assert.equal(puts(world).length, 2);
});
