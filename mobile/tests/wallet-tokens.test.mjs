// The phone and Desktop must say the same about a token: every case runs on both.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { shortId as desktopShortId } from '../../desktop/ui/wallet/format.js';
import { walletTexts } from '../../desktop/ui/wallet/texts.js';
import * as desktop from '../../desktop/ui/wallet/tokens.js';
import { cleanLabel as desktopLabel, cleanTicker as desktopTicker, describeToken, imitatedName as desktopImitation, isRecognised } from '../../src/rgb/tokens.mjs';
import { walletEn } from '../src/i18n/wallet.en.ts';
import { walletIt } from '../src/i18n/wallet.it.ts';
import { walletTranslator } from '../src/ui/wallet/text.ts';
import { cleanLabel, cleanTicker, compareIds, imitatedName, imitationKey, labelOf, shortId, tickerOf, verificationOf, verifyKey } from '../src/wallet/tokens.ts';
import { FIRST_TOKEN } from '../src/wallet/setup.ts';
import { assets, createFakeEngine } from './wallet-fake-engine.mjs';

const USDT = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo';
const TEST = 'rgb:aaaaaaaa-bbbbbbb-ccccccc-ddddddd-eeeeeee-fffffff';
const TWIN = 'rgb:aaaaaaaa-bbbbbbb-ccccccc-ddddddd-eeeeeee-ffffffg';
const NOW = 1_798_376_400_000;
const character = (code) => String.fromCodePoint(code);
const italian = walletTranslator('it');
const token = (id, ticker, name = 'Test Asset', source = 'unknown') => ({ id, ticker, name, precision: 0, source, issued: '10000', createdAt: NOW });
const desktopText = (key) => walletTexts.it[key];
const onDesktop = (asset, verified) => ({ ...describeToken({ asset_id: asset.id, ticker: asset.ticker, name: asset.name, precision: 0, issued_supply: 10_000, timestamp: 1 }), verification: verificationOf(asset, verified) });

test('names that look like USDT or bitcoin are recognised, ordinary ones are left alone', () => {
  const fullWidth = [...'USDT'].map((letter) => character(letter.charCodeAt(0) + 0xfee0)).join('');
  const regional = [...'BTC'].map((letter) => character(letter.charCodeAt(0) - 65 + 0x1f1e6)).join('');
  const cases = {
    USDT: ['USDT', 'usdt', 'USDt0', 'U S D T', 'U.S.D-T', 'USD₮', 'UЅDТ', `US${character(0x200b)}DT`, fullWidth, 'Tether', 'T3TH3R', 'Tеther Gold'],
    BTC: ['BTC', 'wBTC', 'ВТС', 'B1TC0IN', 'Bit coin', '₿TC', regional],
    null: ['TEST', 'Test Asset', 'USD Test', 'Orbit Coin', 'Status', 'Gold', '', undefined],
  };
  for (const [expected, names] of Object.entries(cases)) for (const name of names) {
    assert.equal(String(imitatedName('X', name)), expected, name);
    assert.equal(imitatedName('X', name), desktopImitation('X', name), name);
  }
});

test('text chosen by strangers is one short line with nothing hidden in it', () => {
  const hidden = [0x202e, 0x2066, 0x200b, 0x00, 0x1b, 0x3164].map(character).join('');
  assert.equal(cleanLabel(`  Te${hidden}st \n${character(0x2028)} Asset `, 40), 'Test Asset');
  assert.equal([...cleanTicker('🟩'.repeat(50))].length, 12);
  for (const text of [hidden, undefined, null, '🟩'.repeat(50), `a${character(0x301).repeat(9)}`, 'A very long ticker', `T${hidden}T`]) {
    assert.equal(cleanTicker(text), desktopTicker(text));
    assert.equal(cleanLabel(text, 40), desktopLabel(text, 40));
  }
});

test('only the whole ID compares as the same', () => {
  assert.equal(compareIds(TEST, ` ${TEST.replace('rgb:', '').replaceAll('-', '')}\n`), 'same');
  for (const id of [TWIN, TEST.replace('aaaaaaaa', 'aaaaaaaA')]) assert.equal(compareIds(TEST, id), 'different', id);
  for (const id of ['', 'TEST', TEST.slice(0, -1), `${TEST}f`]) assert.equal(compareIds(TEST, id), 'incomplete', id);
});

test('a token is verified by the engine or by the user, for its own ID only', () => {
  const compared = [{ assetId: TEST, at: NOW }];
  assert.deepEqual(verificationOf(token(USDT, 'USDT', 'Tether USD', 'kaleidoswap-test'), []), { method: 'catalog', at: null });
  assert.deepEqual(verificationOf(token(TEST, 'TEST'), compared), { method: 'compared', at: NOW });
  assert.equal(verificationOf(token(TWIN, 'TEST'), compared), null);
});

test('the phone recognises the same contracts as Desktop and the terminal', () => {
  const contractsIn = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').match(/rgb:[A-Za-z0-9_~]{8}(?:-[A-Za-z0-9_~]{7}){5}/g);
  const onPhone = contractsIn('../modules/bitcode-wallet/android/src/main/java/expo/modules/bitcodewallet/engine/TokenCatalog.kt');
  assert.equal(onPhone.length, 1);
  assert.deepEqual(onPhone, contractsIn('../../src/rgb/tokens.mjs'));
  assert.ok(onPhone.every(isRecognised));
  assert.equal(FIRST_TOKEN.id, onPhone[0]);
});

test('labels, warnings and buttons are the ones of Desktop', () => {
  const usdt = token(USDT, 'USDT', 'Tether USD', 'kaleidoswap-test');
  const fresh = token(TEST, 'TEST');
  const impostor = token(TWIN, 'USDT', 'Tether USD');
  assert.equal(labelOf(fresh, [usdt, fresh], [], italian), 'TEST (asset da verificare)');
  assert.equal(labelOf(token(TEST, ''), [], [], italian), 'Token senza sigla (asset da verificare)');
  assert.equal(labelOf(impostor, [impostor], [], italian), `USDT ${shortId(TWIN)} (asset da verificare)`);
  assert.equal(italian(imitationKey(impostor)), 'Non è l’USDT riconosciuto da bitcode');
  assert.equal(verifyKey(impostor, [{ assetId: TWIN, at: NOW }]), 'idCompared');
  assert.equal(shortId(TEST), desktopShortId(TEST));

  const groups = [[usdt], [fresh], [usdt, impostor], [fresh, token(TWIN, 'test')], [token(TEST, 'BTC')], [token(TEST, '')]];
  for (const group of groups) for (const verified of [[], [{ assetId: TEST, at: NOW }, { assetId: TWIN, at: NOW }]]) {
    const listed = group.map((asset) => onDesktop(asset, verified));
    group.forEach((asset, index) => {
      assert.equal(labelOf(asset, group, verified, italian), desktop.labelOf(listed[index], listed, desktopText));
      assert.equal(tickerOf(asset, group, italian), desktop.tickerOf(listed[index], listed, desktopText));
      assert.equal(`wa_${verifyKey(asset, verified)}`, desktop.verifyKey(listed[index]));
      assert.equal(imitationKey(asset) && `wa_${imitationKey(asset)}`, desktop.imitationKey(listed[index]));
    });
  }
});

test('the phrases are the ones of Desktop', () => {
  // On the phone rgb-lib computes the ID, not a node.
  const onlyHere = ['tk_proof'];
  const shared = Object.keys(walletIt).filter((key) => key.startsWith('tk_') || `wa_${key}` in walletTexts.it).filter((key) => !onlyHere.includes(key));
  const samePhrase = shared.filter((key) => key.startsWith('tk_') || ['unverified', 'verify', 'verified', 'idCompared', 'unverifiedTitle', 'unverifiedBody', 'notUsdt', 'notBtc', 'lookalikeBody', 'noTicker', 'tokenUnit', 'tokenToPay', 'tellToken', 'payerAdds'].includes(key));
  assert.equal(samePhrase.length, 37);
  for (const key of samePhrase) assert.deepEqual([walletIt[key], walletEn[key]], [walletTexts.it[`wa_${key}`], walletTexts.en[`wa_${key}`]], key);
});

test('the engine saves a comparison only for the same ID, and forgets it with the wallet', async () => {
  const { engine } = createFakeEngine({ phase: 'ready' });
  const { id } = assets.namesake;
  assert.equal((await engine.verifyToken(id, assets.usdt.id)).code, 'ASSET_MISMATCH');
  assert.deepEqual((await engine.verifyToken(id, id)).value.map(({ assetId }) => assetId), [id]);
  assert.deepEqual((await engine.unverifyToken(id)).value, []);
  await engine.verifyToken(id, id);
  await engine.erase();
  assert.deepEqual((await engine.verifiedTokens()).value, []);
});
