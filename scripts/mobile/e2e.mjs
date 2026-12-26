#!/usr/bin/env node
// End to end: the real bitcode Desktop in Electron, a stand-in model on loopback and the release APK on an
// Android emulator, linked over the private network of this computer. See scripts/mobile/README.md.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from '../../mobile/src/i18n/it.ts';
import { walletIt } from '../../mobile/src/i18n/wallet.it.ts';
import { lanAddress, startDesktop } from './e2e-desktop.mjs';
import { APPROVED_END, startModel } from './e2e-model.mjs';
import { CAMERA, startPhone } from './e2e-phone.mjs';

const DESKTOP_CHAT = 'Chat dal computer';
const UNATTENDED_CHAT = 'Chat non presidiata';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(what, test, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await test()) return;
    await sleep(300);
  }
  throw new Error(`Timed out: ${what}`);
}

const expect = (isTrue, what) => { if (!isTrue) throw new Error(what); };

const host = process.env.BITCODE_E2E_HOST || lanAddress();
const apk = path.resolve(process.env.BITCODE_E2E_APK || fileURLToPath(new URL('../../mobile/android/app/build/outputs/apk/release/app-release.apk', import.meta.url)));
if (!host) throw new Error('No private IPv4 address: connect this computer to a network');
if (!existsSync(apk)) throw new Error(`No release APK at ${apk}: build it or set BITCODE_E2E_APK`);

const out = path.resolve(process.env.BITCODE_E2E_OUT || mkdtempSync(path.join(os.tmpdir(), 'bitcode-e2e-')));
mkdirSync(out, { recursive: true });
const work = mkdtempSync(path.join(out, 'run-'));
const results = [];
let model, desktop, phone, chatName;

const shot = name => path.join(out, `${name}.png`);

async function steps() {
  const step = async (name, action) => {
    const started = Date.now();
    const result = { name, status: 'FAIL', seconds: 0, detail: '' };
    results.push(result);
    try {
      result.detail = await action() || '';
      result.status = 'ok';
    } finally {
      result.seconds = Math.round((Date.now() - started) / 1000);
      console.log(`${result.status.padEnd(4)} ${name} (${result.seconds} s)`);
      const file = `${String(results.length).padStart(2, '0')}-${name.replace(/\W+/g, '-')}`;
      await phone?.screenshot(shot(file)).catch(() => {});
    }
  };
  const chats = async () => (await desktop.invoke('session.list', { projectId: (await desktop.invoke('project.list'))[0].projectId }));
  const toList = async () => { await phone.hideKeyboard(); await phone.back(); await phone.waitFor(it.chats_new); };
  const send = async (words, button = it.composer_send) => {
    await phone.type(it.composer_placeholder, words);
    await phone.tap(button);
    await phone.hideKeyboard();
  };
  const asked = words => model.endOf(words) !== null;
  /** Waits for the whole answer to `words`, on the phone and on the computer. */
  const answered = async words => {
    await until(`the model to be asked: ${words}`, () => asked(words), 90_000);
    await phone.waitFor(model.endOf(words), { timeout: 60_000 });
    await until('the end of the run', () => model.open() === 0);
    await phone.waitFor(it.composer_send);
  };

  await step('avvio di Desktop e del modello di prova', async () => {
    model = await startModel({ pieceMs: 1200 });
    desktop = await startDesktop({ work, host, port: Number(process.env.BITCODE_E2E_PORT || 47_342), modelURL: model.baseURL, shot });
    const { projectId } = (await desktop.invoke('project.list'))[0];
    for (const [name, mode] of [[DESKTOP_CHAT, 'manual'], [UNATTENDED_CHAT, 'unattended']]) {
      const { sessionId } = await desktop.invoke('session.create', { projectId, name, mode });
      await desktop.invoke('chat.submit', { sessionId, text: `Domanda scritta in ${name}` });
      await until(`the answer of ${name}`, async () => JSON.stringify(await desktop.invoke('session.open', { sessionId })).includes(model.endOf(name) ?? name + ' unanswered'));
    }
  });

  await step('collegamento confermato da Desktop', async () => {
    const camera = path.join(work, 'camera.png');
    writeFileSync(camera, await desktop.showPairingCode(CAMERA));
    await desktop.screenshot('desktop-codice');
    phone = await startPhone({ avd: process.env.BITCODE_E2E_AVD || 'spike', camera, logFile: path.join(out, 'emulator.log') });
    await phone.prepare(apk);
    await phone.tap(walletIt.tab_chat, { timeout: 90_000 });
    await phone.tap(it.scanCode, { timeout: 90_000 });
    const label = new RegExp(`^${it.pair_number.replace('{digits}', '([\\d ]+)')}$`);
    const number = (await phone.waitFor(label, { timeout: 90_000 })).label.match(label)[1].replaceAll(' ', '');
    const shown = await desktop.requestedNumber();
    expect(number === shown, `The phone shows ${number}, Desktop shows ${shown}`);
    expect((await desktop.phones()).length === 0, 'The phone is linked before the confirmation');
    await desktop.screenshot('desktop-conferma');
    await desktop.confirmPhone();
    await phone.waitFor(it.chats_new, { timeout: 60_000 });
    return `numero ${number} uguale sui due schermi`;
  });

  await step('lettura di una chat del computer', async () => {
    await phone.tap(new RegExp(`^${DESKTOP_CHAT}\\.`));
    await phone.waitFor(new RegExp(`Domanda scritta in ${DESKTOP_CHAT}`));
    await phone.waitFor(model.endOf(DESKTOP_CHAT));
    await toList();
  });

  await step('nuova chat', async () => {
    const before = (await chats()).length;
    await phone.tap(it.chats_new);
    await phone.type(it.new_placeholder, 'Ciao dal telefono');
    await phone.hideKeyboard();
    await phone.tap(it.composer_send);
    await phone.waitFor(it.composer_placeholder);
    await until('the new chat on Desktop', async () => (await chats()).length === before + 1);
  });

  await step('primo messaggio e risposta a pezzi', async () => {
    await phone.waitFor(/^Pezzo numero \d\.$/);
    expect(!await phone.has(model.endOf('Ciao dal telefono')), 'The answer arrived in one piece');
    await answered('Ciao dal telefono');
    chatName = (await chats()).find(chat => chat.name.startsWith('Ciao dal telefono'))?.name;
    expect(chatName, 'The new chat did not take its name from the message');
  });

  await step('scelta di Sat e modello dal telefono', async () => {
    const chosen = async () => { const { satId, model: spec } = (await chats()).find(chat => chat.name === chatName); return `${satId} ${spec}`; };
    const openOptions = () => phone.tap(new RegExp(`^${chatName}\\.`));
    await openOptions();
    await phone.tap(/^Hash\./);
    await until('Hash on Desktop', async () => (await chosen()).startsWith('hash '));
    await phone.tap(/^test\./);
    await phone.tap(/^altro\./);
    await until('the model on Desktop', async () => await chosen() === 'hash prova/altro');
    await phone.waitFor(/^altro\./);
    await phone.screenshot(shot('telefono-questa-chat'));
    await phone.back();
    await send('Domanda per Hash');
    await answered('Domanda per Hash');
    expect(model.lastModel() === 'altro', `Desktop asked ${model.lastModel()}`);
    await openOptions();
    await phone.tap(/^bitcode\./);
    await until('bitcode on Desktop', async () => await chosen() === ' prova/altro');
    await phone.back();
  });

  await step('stop di una risposta', async () => {
    await send('Rispondi LENTO');
    await phone.waitFor(/^Riga lenta \d+\.$/);
    await phone.tap(it.run_stop);
    await phone.waitFor(it.outcome_cancelled);
    await until('the model connection to close', () => model.open() === 0, 15_000);
  });

  await step('approvazione solo su Desktop', async () => {
    const created = path.join(desktop.project, 'approvato.txt');
    await send('APPROVA il comando');
    await phone.waitFor(it.run_awaitingBody.replace('{list}', it.pending_command_one), { timeout: 60_000 });
    expect(!(await phone.nodes()).some(node => [node.text, node.label].some(value => /^(Approva|Nega|Consenti|Conferma)\b/.test(value))), 'The phone offers a way to answer the approval');
    expect(!existsSync(created), 'The command ran before the approval');
    await phone.screenshot(shot('telefono-approvazione'));
    await desktop.approve(chatName);
    await phone.waitFor(APPROVED_END, { timeout: 60_000 });
    expect(existsSync(created), 'The approved command did not run');
  });

  await step('coda offline con LAN spenta e riaccesa', async () => {
    await desktop.setLan(false);
    await phone.waitFor(it.link_offline, { timeout: 60_000 });
    await send('Messaggio scritto offline', it.composer_queue);
    await phone.waitFor(it.queue_offline);
    expect(!asked('Messaggio scritto offline'), 'The message reached the model with the LAN off');
    await phone.screenshot(shot('telefono-in-coda'));
    await desktop.setLan(true);
    await answered('Messaggio scritto offline');
    expect(!await phone.has(it.queue_offline), 'The message is still shown as queued');
    const sent = model.requests.filter(messages => JSON.stringify(messages.at(-1)).includes('Messaggio scritto offline')).length;
    expect(sent === 1, `The queued message was sent ${sent} times`);
  });

  await step('riavvio di Desktop', async () => {
    await desktop.close();
    await phone.waitFor(it.link_offline, { timeout: 60_000 });
    await desktop.restart();
    await phone.waitFor(it.composer_send, { timeout: 90_000 });
    await send('Dopo il riavvio');
    await answered('Dopo il riavvio');
    expect((await desktop.phones()).length === 1, 'The phone is not linked after the restart');
  });

  await step('riavvio di Desktop a risposta in scrittura', async () => {
    await send('Risposta LENTO interrotta');
    await phone.waitFor(/^Riga lenta \d+\.$/);
    await desktop.close();
    await phone.waitFor(it.link_offline, { timeout: 60_000 });
    await desktop.restart();
    // The send button keeps this name only while the phone is connected and the chat is free.
    await phone.waitFor(it.composer_send, { timeout: 90_000 });
    await send('Nuovo messaggio a chat libera');
    await answered('Nuovo messaggio a chat libera');
    for (const stopped of [it.queue_last_run_unknown, it.queue_outcome_unknown]) expect(!await phone.has(stopped), `The new message is held back: ${stopped}`);
  });

  await step('chat non presidiata in sola lettura', async () => {
    await toList();
    await phone.tap(new RegExp(`^${UNATTENDED_CHAT}\\.`));
    await phone.waitFor(it.composer_readOnly);
    await phone.waitFor(model.endOf(UNATTENDED_CHAT));
    expect(!await phone.has(it.composer_placeholder), 'The unattended chat has a field to write in');
  });

  await step('revoca con la app aperta', async () => {
    const [{ name }] = await desktop.phones();
    await desktop.revoke(name);
    await phone.waitFor(it.removed_title, { timeout: 60_000 });
    expect(!await phone.has(UNATTENDED_CHAT), 'The chats are still on screen');
    expect((await desktop.phones()).length === 0, 'Desktop still lists the phone');
    await desktop.screenshot('desktop-revocato');
  });

  await step('nessun errore nella finestra di Desktop', async () => { expect(!desktop.errors.length, desktop.errors.join('; ')); });
}

const STEPS = 14;
let failure = null;

async function cleanUp() {
  await phone?.stop();
  await desktop?.close();
  await model?.close();
}

// An interrupted run must not leave the emulator or Desktop behind.
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => cleanUp().finally(() => process.exit(1)));

try {
  await steps();
} catch (error) {
  failure = error;
  results.at(-1).detail = error.message;
  await desktop?.screenshot('errore-desktop').catch(() => {});
  await phone?.saveLog(path.join(out, 'logcat.txt')).catch(() => {});
} finally {
  await cleanUp();
}

const cell = text => text.replaceAll('|', '/').replace(/\s+/g, ' ');
const report = [
  `# Prova end to end: ${failure ? 'FALLITA' : 'superata'}`,
  '',
  `APK: ${apk}`,
  `Indirizzo di Desktop: ${host}`,
  '',
  '| Passo | Esito | Secondi | Dettaglio |',
  '| --- | --- | --- | --- |',
  ...results.map(({ name, status, seconds, detail }) => `| ${name} | ${status} | ${seconds} | ${cell(detail)} |`),
  ...(failure && results.length < STEPS ? ['', `Passi non eseguiti dopo il fallimento: ${STEPS - results.length}.`] : []),
].join('\n');
writeFileSync(path.join(out, 'results.md'), `${report}\n`);
console.log(`\n${report}\n\nSchermate e registri: ${out}`);
process.exitCode = failure ? 1 : 0;
