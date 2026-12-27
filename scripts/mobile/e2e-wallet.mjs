#!/usr/bin/env node
// End to end run of the wallet: the release APK on an Android emulator, without a computer to link and without
// funds. It reaches the public Mutinynet servers. See scripts/mobile/README.md.
import { generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from '../../mobile/src/i18n/it.ts';
import { walletIt } from '../../mobile/src/i18n/wallet.it.ts';
import { APP_ID, startPhone } from './e2e-phone.mjs';
import { createSteps } from './e2e-steps.mjs';

const fromRoot = file => fileURLToPath(new URL(`../../${file}`, import.meta.url));
const PIN = '1234';
const PASSWORD = 'password di prova';
const NETWORK = { timeout: 90_000 };

/** The texts of the native screens, by the name of their resource. */
function nativeTexts() {
  const folder = fromRoot('mobile/modules/bitcode-wallet/android/src/main/res/values-it');
  const xml = ['bitcode_wallet_strings.xml', 'bitcode_wallet_copy_strings.xml'].map(file => readFileSync(path.join(folder, file), 'utf8')).join('');
  return Object.fromEntries([...xml.matchAll(/name="bitcode_wallet_(\w+)">([^<]*)</g)].map(([, name, text]) => [name, text.replaceAll("\\'", "'")]));
}

const native = nativeTexts();
const expect = (isTrue, what) => { if (!isTrue) throw new Error(what); };
const startsWith = text => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

const apk = path.resolve(process.env.BITCODE_E2E_APK || fromRoot('mobile/android/app/build/outputs/apk/release/app-release.apk'));
if (!existsSync(apk)) throw new Error(`No release APK at ${apk}: build it or set BITCODE_E2E_APK`);
const out = path.resolve(process.env.BITCODE_E2E_OUT || mkdtempSync(path.join(os.tmpdir(), 'bitcode-e2e-wallet-')));
mkdirSync(out, { recursive: true });

const words = generateMnemonic(wordlist).split(' ');
let phone;
const { step, report } = createSteps({ out, total: 10, screenshot: async file => phone?.screenshot(file) });

const isField = node => node.type === 'android.widget.EditText';

async function fields(count) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const found = (await phone.nodes()).filter(isField);
    if (found.length === count) return found;
  }
  throw new Error(`No screen with ${count} fields`);
}

async function typePhrase() {
  for (const [index, word] of words.entries()) {
    const label = startsWith(`${native.word_number.replace('%1$d', index + 1)},`);
    await phone.fill(await phone.waitFor(label), word);
  }
  await phone.hideKeyboard();
  await phone.tap(native.restore);
  await phone.enterPin(PIN);
}

async function typePassword(count) {
  for (const field of await fields(count)) await phone.fill(field, PASSWORD);
  await phone.hideKeyboard();
}

const openSettings = () => phone.tap(walletIt.settings);
const ready = () => phone.waitFor(walletIt.receive, NETWORK);

async function erase() {
  await openSettings();
  await phone.tap(walletIt.erase);
  await phone.tap(walletIt.erase_confirm);
  await phone.enterPin(PIN);
  await phone.waitFor(walletIt.welcome_create, NETWORK);
}

async function chooseServerFor(action) {
  await phone.tap(action, NETWORK);
  await phone.tap(walletIt.continue);
}

async function steps() {
  await step('la app si apre sul wallet senza un computer', async () => {
    phone = await startPhone({ avd: process.env.BITCODE_E2E_AVD || 'spike', logFile: path.join(out, 'emulator.log') });
    await phone.prepare(apk, { pin: PIN });
    await phone.waitFor(walletIt.welcome_create, NETWORK);
    await phone.tap(walletIt.tab_chat);
    await phone.waitFor(it.scanCode);
    await phone.tap(walletIt.tab_wallet);
  });

  await step('un wallet nuovo aspetta il controllo della frase', async () => {
    await chooseServerFor(walletIt.welcome_create);
    await phone.tap(native.show_words, NETWORK);
    await phone.enterPin(PIN);
    await phone.waitFor(native.words_lead);
    const spoken = (await phone.nodes()).flatMap(node => [node.text, node.label]).join(' ').toLowerCase().split(/[^a-z]+/);
    // Words of the page itself, which are English words too.
    const page = new Set(Object.values(native).join(' ').toLowerCase().split(/[^a-z]+/));
    expect(!spoken.some(word => wordlist.includes(word) && !page.has(word)), 'A word of the phrase is in the accessibility tree');
    await phone.back();
    await phone.waitFor(native.leave_why);
    await phone.tap(new RegExp(`^${native.leave_stay}$`, 'i'));
    await phone.waitFor(native.words_lead);
    await phone.back();
    await phone.tap(new RegExp(`^${native.leave}$`, 'i'));
    await phone.waitFor(walletIt.unconfirmed_action, NETWORK);
    expect(!await phone.has(walletIt.receive), 'It can receive before the phrase is checked');
    await erase();
  });

  await step('ripristino con la sola frase', async () => {
    await chooseServerFor(walletIt.welcome_restore);
    await phone.tap(startsWith(walletIt.restore_withPhrase));
    await phone.tap(walletIt.restore_onlyBitcoin);
    await typePhrase();
    await ready();
  });

  await step('le parole di un wallet verificato si chiudono senza avviso', async () => {
    await openSettings();
    await phone.tap(startsWith(`${walletIt.set_phrase}.`));
    await phone.tap(native.show_words, NETWORK);
    await phone.enterPin(PIN);
    await phone.waitFor(native.words_lead);
    await phone.back();
    await phone.waitFor(startsWith(`${walletIt.set_phrase}.`));
    await phone.back();
    await ready();
  });

  await step('richieste di BTC e USDT', async () => {
    await phone.tap(walletIt.receive);
    const { text: address } = await phone.waitFor(/^tb1p /, NETWORK);
    await phone.tap('USDT');
    await phone.waitFor(/^rgb:/, NETWORK);
    await phone.back();
    return address.replaceAll(' ', '');
  });

  await step('copia cifrata su un file', async () => {
    await openSettings();
    await phone.tap(startsWith(`${walletIt.backup}.`));
    await phone.tap(walletIt.backup_save);
    await typePassword(2);
    await phone.tap(native.copy_save);
    await phone.tap(/^save$/i, NETWORK);
    await phone.waitFor(walletIt.backup_currentTitle, NETWORK);
    await phone.back();
    await phone.back();
  });

  await step('ripristino con frase e copia', async () => {
    await erase();
    await chooseServerFor(walletIt.welcome_restore);
    await phone.tap(startsWith(walletIt.restore_withCopy));
    await phone.tap(walletIt.continue);
    await phone.tap(/^bitcode-wallet\.copy$/, NETWORK);
    await typePassword(1);
    await phone.tap(native.copy_open);
    await typePhrase();
    await ready();
  });

  await step('blocco della app senza un computer', async () => {
    await phone.shell(`am force-stop ${APP_ID}`);
    await phone.launch();
    await phone.enterPin(PIN);
    await ready();
  });

  await step('chiave persa e frase riscritta', async () => {
    await phone.shell(`locksettings clear --old ${PIN}`);
    await phone.shell(`am force-stop ${APP_ID}`);
    await phone.launch();
    await phone.waitFor(walletIt.keyLost_action, NETWORK);
    await phone.shell(`locksettings set-pin ${PIN}`);
    await phone.tap(walletIt.keyLost_action);
    await typePhrase();
    await ready();
  });

  await step('eliminazione del wallet', erase);
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => phone?.stop().finally(() => process.exit(1)));

try {
  await steps();
} catch {
  await phone?.saveLog(path.join(out, 'logcat.txt')).catch(() => {});
} finally {
  await phone?.stop();
}
report([`APK: ${apk}`]);
