import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { walletEn } from '../src/i18n/wallet.en.ts';
import { walletIt } from '../src/i18n/wallet.it.ts';
import { groupByDay } from '../src/ui/wallet/days.ts';
import { FAILURE_TEXTS } from '../src/ui/wallet/failures.ts';
import { amountNumber, correctSeparator, euroValue, groupAddress } from '../src/ui/wallet/money.ts';
import { missingFromBackup, movementState } from '../src/ui/wallet/movements.ts';
import { offeredTokens, shownBalances } from '../src/ui/wallet/ownedTokens.ts';
import { serverProblems } from '../src/ui/wallet/serverForm.ts';
import { walletTranslator } from '../src/ui/wallet/text.ts';
import { createWalletActions } from '../src/ui/wallet/walletActions.ts';
import { createWalletController } from '../src/wallet/controller.ts';
import { assets, createFakeEngine, servers } from './wallet-fake-engine.mjs';

const source = new URL('../src/', import.meta.url);
const placeholders = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
const price = { eurCentsPerBitcoin: '8500000', at: 0, stale: false };

test('Italian and English wallet texts have the same keys and values to fill in', () => {
  assert.deepEqual(Object.keys(walletEn), Object.keys(walletIt));
  for (const key of Object.keys(walletIt)) assert.deepEqual(placeholders(walletEn[key]), placeholders(walletIt[key]), key);
});

test('every wallet text is used', () => {
  const files = readdirSync(source, { recursive: true }).filter((name) => /\.tsx?$/.test(name) && !/i18n\/wallet\./.test(name));
  const code = files.map((name) => readFileSync(new URL(name, source), 'utf8')).join('\n');
  assert.deepEqual(Object.keys(walletIt).filter((key) => !code.includes(`'${key}'`)), []);
});

test('a missing value stays visible instead of turning into undefined', () => {
  assert.equal(walletTranslator('it')('refresh_last'), 'Ultimo aggiornamento: {time}.');
});

test('every failure of the engine has a sentence', () => {
  const contract = readFileSync(new URL('wallet/types.ts', source), 'utf8');
  const codes = contract.slice(contract.indexOf('WalletErrorCode ='), contract.indexOf('/** `detail`')).match(/'[A-Z_]+'/g).map((code) => code.slice(1, -1));
  assert.deepEqual(Object.keys(FAILURE_TEXTS).sort(), codes.sort());
  const kotlin = readFileSync(new URL('../modules/bitcode-wallet/android/src/main/java/expo/modules/bitcodewallet/WalletFailure.kt', import.meta.url), 'utf8');
  const thrown = kotlin.slice(kotlin.indexOf('enum class'), kotlin.indexOf('}')).match(/\b[A-Z]+_?[A-Z_]+\b/g);
  assert.deepEqual(thrown.sort(), codes);
});

test('bitcoin shows eight decimals or whole sats, tokens at least two decimals', () => {
  assert.equal(amountNumber('250000', assets.btc, 'btc', 'it'), '0,00250000');
  assert.equal(amountNumber('0', assets.btc, 'btc', 'en'), '0.00000000');
  assert.equal(amountNumber('1234567', assets.btc, 'sat', 'it'), '1.234.567');
  assert.equal(amountNumber('0', assets.btc, 'sat', 'it'), '0');
  assert.equal(amountNumber('40000000', assets.usdt, 'btc', 'it'), '40,00');
  assert.equal(amountNumber('40000001', assets.usdt, 'sat', 'en'), '40.000001');
});

test('there is no euro value without a price, and none for tokens', () => {
  assert.equal(euroValue('250000', assets.btc, price, 'it'), '212,50 €');
  assert.equal(euroValue('250000', assets.btc, null, 'it'), null);
  assert.equal(euroValue('40000000', assets.usdt, price, 'it'), null);
});

test('only a decimal separator typed on its own is corrected', () => {
  assert.equal(correctSeparator('0', '0.', 'it'), '0,');
  assert.equal(correctSeparator('001', '0.01', 'it'), '0,01');
  assert.equal(correctSeparator('0', '0,', 'en'), '0.');
  assert.equal(correctSeparator('', '1.000', 'it'), '1.000');
  assert.equal(correctSeparator('1.00', '1.000', 'it'), '1.000');
});

test('a grouped address keeps every character', () => {
  const address = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
  assert.equal(groupAddress(address).replaceAll(' ', ''), address);
  assert.match(groupAddress(address), /^tb1q w508 d6qe/);
});

test('an earlier issue of the test USDT takes the place of the current one', () => {
  const balanceOf = (asset, spendable = '0', incoming = '0') => ({ asset, spendable, incoming, reserved: '0' });
  const earlier = { ...assets.usdt, id: 'rgb:earlier' };
  const impostor = { ...assets.usdt, id: 'rgb:impostor', source: 'unknown' };
  const shownIds = (...balances) => shownBalances(balances, assets.usdt).map(({ asset }) => asset.id);
  const bitcoin = balanceOf(assets.btc);

  assert.deepEqual(shownIds(bitcoin), ['btc', assets.usdt.id]);
  assert.deepEqual(shownIds(bitcoin, balanceOf(earlier, '0', '1290000')), ['btc', earlier.id]);
  assert.deepEqual(shownIds(bitcoin, balanceOf(impostor, '5')), ['btc', impostor.id, assets.usdt.id]);
  assert.deepEqual(offeredTokens([bitcoin, balanceOf(earlier, '1290000')], assets.usdt), [earlier]);
  assert.deepEqual(offeredTokens([bitcoin, balanceOf(earlier), balanceOf(assets.usdt)], assets.usdt), [assets.usdt, earlier]);
});

test('movements are grouped by day, newest first', () => {
  const now = new Date(2026, 11, 26, 17, 24).getTime();
  const at = (day, hour) => ({ at: new Date(2026, 11, day, hour).getTime() });
  const days = groupByDay([at(24, 9), at(26, 8), at(25, 11), at(26, 12)], now);
  assert.deepEqual(days.map(({ day, data }) => [day, data.length]), [['today', 2], ['yesterday', 1], ['earlier', 1]]);
  assert.ok(days[0].data[0].at > days[0].data[1].at);
});

test('an uncertain movement never reads as sent or failed', () => {
  for (const direction of ['in', 'out']) assert.equal(movementState({ state: 'uncertain', direction }), 'state_uncertain');
  assert.equal(movementState({ state: 'pending', direction: 'in' }), 'state_incoming');
  assert.equal(movementState({ state: 'pending', direction: 'out' }), 'state_waiting');
});

test('the copy misses only token movements made after it', () => {
  const movements = [{ asset: assets.btc, at: 9 }, { asset: assets.usdt, at: 7 }, { asset: assets.usdt, at: 8 }, { asset: assets.usdt, at: 3 }];
  assert.equal(missingFromBackup(movements, 5)?.at, 8);
  assert.equal(missingFromBackup(movements, 8), null);
  assert.equal(missingFromBackup(movements, null)?.at, 8);
});

test('each server field has its own problem', () => {
  const good = { esploraUrl: servers.esploraUrl, rgbProxyUrl: servers.rgbProxyUrl };
  assert.deepEqual(serverProblems(good, servers), { esploraUrl: null, rgbProxyUrl: null });
  assert.deepEqual(serverProblems({ ...good, esploraUrl: 'http://node.example/api' }, servers), { esploraUrl: 'SERVER_NOT_HTTPS', rgbProxyUrl: null });
  assert.deepEqual(serverProblems({ ...good, rgbProxyUrl: 'https://node.example/rgb' }, servers), { esploraUrl: null, rgbProxyUrl: 'SERVER_NOT_HTTPS' });
});

test('creating a wallet opens it, and a rejection of the engine becomes a failure', async () => {
  const fake = createFakeEngine();
  const controller = createWalletController(fake.engine);
  const actions = createWalletActions(fake.engine, controller);
  await controller.open();
  assert.equal((await actions.create(servers)).ok, true);
  assert.equal(controller.getState().status.phase, 'ready');
  fake.engine.exportBackup = () => Promise.reject(new Error('native'));
  assert.deepEqual(await actions.exportBackup(), { ok: false, code: 'INTERNAL', detail: null });
});

test('a payment in doubt is sent again and read again, also when it is refused', async () => {
  const { engine, nextOutcome, failNext, calls } = createFakeEngine({ phase: 'ready', sats: '5000' });
  const controller = createWalletController(engine);
  const actions = createWalletActions(engine, controller);
  await controller.open();
  nextOutcome('uncertain');
  await controller.prepare({ assetId: 'btc', destination: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', amount: '1000', feeRate: 'normal' });
  await controller.confirm();
  const [{ id }] = controller.getState().movements;
  failNext('retryUncertain', 'SERVER_REFUSED');
  assert.equal((await actions.retryUncertain(id)).code, 'SERVER_REFUSED');
  assert.equal(calls.filter(({ name }) => name === 'refresh').length, 1);
  assert.equal((await actions.retryUncertain(id)).ok, true);
  assert.equal(controller.getState().movements[0].state, 'pending');
});
