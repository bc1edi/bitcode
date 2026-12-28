import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createPhoneWallet } from '../core/phone-wallet.mjs';
import { checkWalletCopy, checkWalletState } from '../core/phone-wallet-messages.mjs';
import { load, openDesktop, walletSchemas } from './phone-wallet-desktop.mjs';

const exchanges = load('wallet-read/exchanges.json'), invalid = load('wallet-read/invalid.json');
const example = name => exchanges.find(entry => entry.name === name);
const STATE = example('share state').request.body, OFF = example('stop sharing').request.body;
const NOW = example('share state').response.body.receivedAt, DAY = 86_400_000;
const WALLETS = ['ERPwqU9FxLBoh26RdfaHsA', 'O1a3Jm0xTn2cQpZbG7hR5g', 'AAAAAAAAAAAAAAAAAAAAAA'];
const copyOf = (text, walletId = WALLETS[0]) => ({ walletId, madeAt: NOW, sha256: createHash('sha256').update(text).digest('base64url'), data: Buffer.from(text).toString('base64url') });
const UNKNOWN_TOKEN = 'rgb:aaaaaaaa-bbbbbbb-ccccccc-ddddddd-eeeeeee-fffffff';

function assertAnswer({ name, response }, answer) {
  assert.equal(answer.status, response.status, name);
  assert.deepEqual(answer.body, response.body, name);
  for (const header of ['Content-Type', 'Cache-Control', 'Bitcode-Protocols', 'Retry-After']) assert.equal(answer.headers[header.toLowerCase()], response.headers[header], `${name}: ${header}`);
}

test('every example of part A gets the documented answer', async t => {
  const done = new Set(), copyAt = example('store a copy').response.body.receivedAt;
  const check = async (phone, ...names) => { for (const name of names) { done.add(name); assertAnswer(example(name), await phone.example(example(name))); } };
  const desktop = await openDesktop(t, { at: copyAt }), { clock } = desktop, phone = desktop.linkPhone();

  await check(phone, 'list without copies', 'store a copy', 'store the same copy again', 'copy that does not match its hash');
  const folder = path.join(desktop.dir, 'copies', phone.deviceId);
  chmodSync(folder, 0o500);
  await check(phone, 'copy not written');
  chmodSync(folder, 0o700);
  clock.at = NOW; phone.login();
  await check(phone, 'share state', 'share state again after a lost answer', 'list copies', 'read a copy', 'copy of a phone that was not released', 'state with an address');
  clock.at = example('stop sharing').response.body.receivedAt;
  await check(phone, 'stop sharing', 'late state after sharing stopped');
  assert.equal((await phone.call('PUT', '/wallet/backup', copyOf('second wallet', WALLETS[2]))).status, 201);
  await check(phone, 'copy of a third wallet');

  const other = await openDesktop(t, { at: copyAt }), first = other.linkPhone('Lost phone');
  await check(first, 'store a copy');
  other.devices.revoke(first.deviceId);
  await check(first, 'state from a revoked phone');
  const next = other.linkPhone('New phone');
  await check(next, 'list without copies');
  await other.ui('wallet.releasePhoneCopies', { fromDeviceId: first.deviceId, toDeviceId: next.deviceId });
  await check(next, 'list copies on a new phone');
  for (let sent = 0; sent < 30; sent++) await next.call('PUT', '/wallet/state', STATE);
  other.clock.at += 48_000;
  await check(next, 'state too often');

  const old = await openDesktop(t, { withoutWallet: true });
  await check(old.linkPhone(), 'state sent to Desktop 1.3');
  assert.deepEqual(exchanges.map(({ name }) => name).filter(name => !done.has(name)), []);
});

test('every value the contract refuses is refused, and nothing is saved', async t => {
  const desktop = await openDesktop(t), phone = desktop.linkPhone();
  for (const { name, schema, value } of invalid) {
    // This Desktop has part B too, which adds the field.
    if (name === 'part B field') { assert.equal(checkWalletState(value), value); continue; }
    const checkValue = { WalletStateRequest: checkWalletState, WalletBackupRequest: checkWalletCopy }[schema];
    assert.throws(() => checkValue(value), { code: 'INVALID_REQUEST' }, name);
  }
  assert.equal((await phone.call('PUT', '/wallet/state', invalid.find(({ rule }) => rule === 'amount range').value)).code, 'INVALID_REQUEST');
  assert.equal((await phone.call('PUT', '/wallet/state', { ...STATE, deviceId: phone.deviceId })).code, 'INVALID_REQUEST');
  assert.equal((await phone.call('GET', '/wallet/backup?copy=../state.json')).code, 'INVALID_REQUEST');
  assert.equal((await phone.call('GET', '/wallet/backup?chat=x')).code, 'INVALID_REQUEST');
  assert.equal(existsSync(desktop.dir), false);
});

test('the Wallet page shows what the phone shares, with the checks of this computer', async t => {
  const desktop = await openDesktop(t), overview = async () => (await desktop.ui('wallet.overview')).phone;
  assert.equal((await overview()).status, 'not_linked');
  const phone = desktop.linkPhone('Pixel');
  assert.deepEqual(await overview(), { status: 'not_shared', name: 'Pixel', at: null, assets: [], movements: [] });

  const fake = { ...STATE.assets[1], assetId: UNKNOWN_TOKEN, ticker: 'U\u{202e}SDT', name: 'Tether\u{200b} USD', spendable: '18446744073709551615' };
  await phone.call('PUT', '/wallet/state', { ...STATE, assets: [STATE.assets[0], fake, STATE.assets[1]] });
  const shared = await overview();
  assert.deepEqual([shared.status, shared.name, shared.at], ['shared', 'Pixel', NOW - STATE.refreshedAgoMs]);
  assert.deepEqual(shared.assets.map(({ assetId, source, verification }) => [assetId, source, verification?.method ?? null]),
    [['btc', 'bitcoin', null], [STATE.assets[1].assetId, 'kaleidoswap-test', 'catalog'], [UNKNOWN_TOKEN, 'unknown', null]]);
  assert.deepEqual([shared.assets[2].ticker, shared.assets[2].name, shared.assets[2].contract.imitates, shared.assets[2].spendable], ['USDT', 'Tether USD', 'USDT', '18446744073709551615']);
  assert.deepEqual(shared.movements.map(({ state }) => state), ['confirming', 'done']);
  assert.ok(shared.movements.every(row => row.txid === null && row.feeSats === null && row.proposalId === null && row.canClose === false));

  await desktop.ui('wallet.verifyToken', { assetId: UNKNOWN_TOKEN, publishedId: UNKNOWN_TOKEN });
  assert.equal((await overview()).assets[2].verification.method, 'compared');
  await phone.call('PUT', '/wallet/state', OFF);
  assert.equal((await overview()).status, 'not_shared');
  assert.doesNotMatch(readFileSync(path.join(desktop.dir, 'state.json'), 'utf8'), /152300/);
});

test('one phone wallet: the choice of the user, or the first phone that shares', async t => {
  const desktop = await openDesktop(t), names = ['One', 'Two', 'Three'], [one, two, three] = names.map(name => desktop.linkPhone(name));
  const shown = async () => { const { status, name } = (await desktop.ui('wallet.overview')).phone; return [status, name]; };
  await two.call('PUT', '/wallet/state', STATE);
  desktop.clock.at += 1000;
  await one.call('PUT', '/wallet/state', STATE);
  assert.deepEqual(await shown(), ['shared', 'Two']);
  await two.call('PUT', '/wallet/state', OFF);
  assert.deepEqual(await shown(), ['shared', 'One']);

  const list = await desktop.ui('wallet.choosePhone', { deviceId: three.deviceId });
  assert.deepEqual([list.chosen, list.selected, list.phones.map(({ sharing }) => sharing)], [three.deviceId, three.deviceId, [true, false, false]]);
  assert.deepEqual(await shown(), ['not_shared', 'Three']);
  desktop.devices.revoke(three.deviceId);
  assert.deepEqual(await shown(), ['shared', 'One']);
  await assert.rejects(desktop.ui('wallet.choosePhone', { deviceId: three.deviceId }), { code: 'NOT_FOUND' });
  await desktop.ui('wallet.choosePhone', { deviceId: two.deviceId });
  assert.equal((await desktop.ui('wallet.choosePhone', { deviceId: null })).selected, one.deviceId);
});

test('three copies per wallet and two wallets per phone, and nothing is deleted to make room for a third', async t => {
  const desktop = await openDesktop(t), phone = desktop.linkPhone();
  const store = async (text, walletId) => { desktop.clock.at += 60_000; return phone.call('PUT', '/wallet/backup', copyOf(text, walletId)); };
  const listed = async () => (await phone.call('GET', '/wallet/backup')).body.copies;
  await store('old wallet', WALLETS[1]);
  const ids = [];
  for (const text of ['a', 'b', 'c', 'd']) ids.push((await store(text)).body.copyId);
  assert.deepEqual((await listed()).map(({ copyId }) => copyId).slice(0, 3), [ids[3], ids[2], ids[1]]);
  assert.deepEqual((await listed()).map(({ walletId, outdated }) => [walletId, outdated]), [[WALLETS[0], null], [WALLETS[0], true], [WALLETS[0], true], [WALLETS[1], null]]);
  const folder = path.join(desktop.dir, 'copies', phone.deviceId);
  assert.equal(readdirSync(folder).length, 4);
  for (const file of [...readdirSync(folder).map(name => path.join(folder, name)), path.join(desktop.dir, 'copies.json')]) assert.equal(statSync(file).mode & 0o777, 0o600, file);

  assert.equal((await store('new wallet', WALLETS[2])).code, 'COPY_WALLET_LIMIT');
  assert.equal((await listed()).length, 4);
  const old = (await listed())[3].copyId;
  await assert.rejects(desktop.ui('wallet.deletePhoneCopy', { deviceId: phone.deviceId, copyId: old }), { code: 'INVALID_PARAMS' });
  await desktop.ui('wallet.deletePhoneCopy', { deviceId: phone.deviceId, copyId: old, confirmedId: old });
  assert.equal(existsSync(path.join(folder, old)), false);
  assert.equal((await store('new wallet', WALLETS[2])).status, 201);
});

test('the warning on an old copy survives the end of sharing and a restart', async t => {
  const desktop = await openDesktop(t), phone = desktop.linkPhone(), { copyId } = (await phone.call('PUT', '/wallet/backup', copyOf('a'))).body;
  const outdated = async () => (await phone.call('GET', '/wallet/backup')).body.copies[0].outdated;
  assert.equal(await outdated(), null);
  await phone.call('PUT', '/wallet/state', { ...STATE, latestCopy: { copyId, outdated: false } });
  assert.equal(await outdated(), false);
  await phone.call('PUT', '/wallet/state', { ...STATE, revision: 42, latestCopy: { copyId, outdated: true } });
  await phone.call('PUT', '/wallet/state', { ...STATE, revision: 41, latestCopy: { copyId, outdated: false } });
  await phone.call('PUT', '/wallet/state', { sharing: false, revision: 43 });
  assert.equal(await outdated(), true);
  const restarted = createPhoneWallet({ home: desktop.home });
  assert.equal(restarted.listCopies(phone.deviceId).copies[0].outdated, true);
  assert.equal(restarted.putState(phone.deviceId, STATE).sharing, false, 'a late state cannot turn sharing on after a restart');
});

test('the window learns which copies belong to the wallet in use, and never the ID of a wallet', async t => {
  const desktop = await openDesktop(t), phone = desktop.linkPhone();
  const { copyId } = (await phone.call('PUT', '/wallet/backup', copyOf('old', STATE.walletId))).body;
  const seen = async () => { const answer = await desktop.ui('wallet.phones'); assert.doesNotMatch(JSON.stringify(answer), /walletId/); return answer.copies[0].copies.map(({ wallet, currentWallet, outdated }) => [wallet, currentWallet, outdated]); };
  assert.deepEqual(await seen(), [[0, null, null]]);
  await phone.call('PUT', '/wallet/state', { ...STATE, latestCopy: { copyId, outdated: false } });
  assert.deepEqual(await seen(), [[0, true, false]]);

  const restored = WALLETS.find(walletId => walletId !== STATE.walletId);
  await phone.call('PUT', '/wallet/state', { ...STATE, revision: 50, walletId: restored, latestCopy: null });
  assert.deepEqual(await seen(), [[0, false, false]], 'the last report of the previous wallet does not make its copy current');
  desktop.clock.at += 1000;
  await phone.call('PUT', '/wallet/backup', copyOf('new', restored));
  assert.deepEqual(await seen(), [[0, true, null], [1, false, false]]);
  await phone.call('PUT', '/wallet/state', { sharing: false, revision: 51 });
  assert.deepEqual((await seen()).map(([, currentWallet]) => currentWallet), [null, null]);
});

test('a copy as large as allowed is stored and read back, and a larger one is refused', async t => {
  const desktop = await openDesktop(t), phone = desktop.linkPhone(), large = Buffer.alloc(5 * 1024 * 1024, 7);
  const { status, body } = await phone.call('PUT', '/wallet/backup', copyOf(large));
  assert.equal(status, 201);
  const read = await phone.call('GET', `/wallet/backup?copy=${body.copyId}`);
  assert.ok(walletSchemas.getSchema('wallet-read#/definitions/WalletBackupDataResponse')(read.body));
  assert.ok(Buffer.from(read.body.data, 'base64url').equals(large));
  assert.equal((await phone.call('PUT', '/wallet/backup', copyOf(Buffer.alloc(large.length + 1)))).code, 'INVALID_REQUEST');
});

test('removing a phone deletes what it shared and keeps its copies for the phone the user chooses', async t => {
  const desktop = await openDesktop(t), lost = desktop.linkPhone('Lost'), { copyId } = (await lost.call('PUT', '/wallet/backup', copyOf('a'))).body;
  await lost.call('PUT', '/wallet/state', STATE);
  const other = desktop.linkPhone('Other');
  await assert.rejects(desktop.ui('wallet.releasePhoneCopies', { fromDeviceId: lost.deviceId, toDeviceId: other.deviceId }), { code: 'INVALID_PARAMS' });
  desktop.devices.revoke(lost.deviceId);
  assert.doesNotMatch(readFileSync(path.join(desktop.dir, 'state.json'), 'utf8'), new RegExp(`152300|${lost.deviceId}`));
  assert.equal((await other.call('GET', `/wallet/backup?copy=${copyId}`)).code, 'COPY_NOT_FOUND');

  const { copies: [group] } = await desktop.ui('wallet.releasePhoneCopies', { fromDeviceId: lost.deviceId, toDeviceId: other.deviceId });
  assert.deepEqual([group.name, group.linked, group.releasedTo, group.copies.length], ['Lost', false, other.deviceId, 1]);
  assert.equal((await other.call('GET', `/wallet/backup?copy=${copyId}`)).body.copy.origin, 'other_phone');
  await desktop.ui('wallet.releasePhoneCopies', { fromDeviceId: lost.deviceId, toDeviceId: null });
  assert.equal((await other.call('GET', '/wallet/backup')).body.copies.length, 0);
});

test('phones unlinked by a new certificate lose their state at the next read', async t => {
  const desktop = await openDesktop(t), phone = desktop.linkPhone();
  await phone.call('PUT', '/wallet/state', STATE);
  writeFileSync(path.join(desktop.home, 'desktop', 'lan-devices.json'), JSON.stringify({ version: 1, fingerprint: 'other', devices: [] }));
  assert.equal((await desktop.ui('wallet.overview')).phone.status, 'not_linked');
  assert.doesNotMatch(readFileSync(path.join(desktop.dir, 'state.json'), 'utf8'), /152300/);
});

test('files that cannot be read are never shown as an empty wallet', async t => {
  const desktop = await openDesktop(t), phone = desktop.linkPhone();
  await phone.call('PUT', '/wallet/state', STATE);
  await phone.call('PUT', '/wallet/backup', copyOf('a'));
  for (const name of ['state.json', 'copies.json']) writeFileSync(path.join(desktop.dir, name), '{');
  const damaged = createPhoneWallet({ home: desktop.home });
  assert.equal(damaged.overview().status, 'unavailable');
  assert.throws(() => damaged.listCopies(phone.deviceId), { code: 'UNAVAILABLE' });
  assert.throws(() => damaged.putState(phone.deviceId, { ...STATE, revision: 99 }), { code: 'UNAVAILABLE' });
  assert.throws(() => damaged.putCopy(phone.deviceId, copyOf('b')), { code: 'UNAVAILABLE' });
});
