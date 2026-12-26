// The logic of src/core against the fake Desktop, over real HTTPS with a pinned certificate:
// linking, reading, sending, stopping, the offline queue, resync and revocation.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startFakeDesktop } from '../../scripts/mobile/fake-desktop.mjs';
import { createEngine } from '../src/core/engine.ts';
import { createNodeLink } from './node-link.mjs';

const CHAT = 'chat-contact-form';
const WAIT_MS = 8000;

async function until(condition, what) {
  const end = Date.now() + WAIT_MS;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function start(t, options = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'bitcode-fake-desktop-'));
  const desktop = await startFakeDesktop({
    home,
    // Pairing only accepts private addresses in the QR; the test client always connects to loopback.
    qrHost: '192.168.1.20',
    isPrivate: (address) => address === '127.0.0.1',
    chunkMs: 10,
    stopMs: 50,
    ...options,
  });
  const link = createNodeLink();
  const engine = createEngine({
    link,
    hasWallet: async () => false,
    auth: { available: async () => false, authenticate: async () => true },
    now: () => Date.now(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer),
    uuid: randomUUID,
    random: () => 0,
    deviceName: 'Test phone',
    systemLanguage: () => 'it',
  });
  t.after(async () => {
    engine.stop();
    await engine.actions.unlink();
    link.close();
    await desktop.close();
    rmSync(home, { recursive: true, force: true });
  });
  const app = {
    desktop,
    link,
    engine,
    actions: engine.actions,
    state: () => engine.getState(),
    open: () => engine.getState().openChat,
    queue: () => engine.getState().openChat?.queue ?? [],
    texts: () => engine.getState().openChat.messages.map((message) => message.text),
    /** What the computer saved, to tell how many times a message was run. */
    saved: (text) => desktop.controller.messages(CHAT).filter((message) => message.content === text).length,
  };
  await engine.start();
  return app;
}

async function linked(t, options) {
  const app = await start(t, options);
  await app.actions.pair(app.desktop.qrText());
  await until(() => app.state().linked && app.state().link.phase === 'connected' && app.state().projects.length, 'the link');
  return app;
}

async function opened(t, options) {
  const app = await linked(t, options);
  await app.actions.openChat(CHAT);
  await until(() => app.open() && !app.open().stale, 'the chat');
  return app;
}

const answered = (app, text) =>
  until(() => app.open().chat.state === 'idle' && app.texts().includes(text) && app.texts().at(-1) !== text, `the answer to ${text}`);

test('linking shows the number of the computer and reads projects and chats', async (t) => {
  const app = await start(t, { confirm: 'manual' });
  await app.actions.pair(app.desktop.qrText());
  await until(() => app.state().pairing.step === 'confirm', 'the confirmation');
  assert.equal(app.state().pairing.verificationNumber, app.desktop.pending().number);
  app.desktop.resolve(true);
  await until(() => app.state().linked && app.state().chats.length === 4 && app.state().projects.length === 3, 'the data');
  const unattended = app.state().chats.find((chat) => chat.mode === 'unattended');
  assert.equal(unattended.canSend, false);
  const waiting = app.state().chats.find((chat) => chat.state === 'awaiting_approval');
  assert.deepEqual(waiting.pending, [{ kind: 'command', count: 1 }]);
});

test('a phone refused on the computer stays unlinked', async (t) => {
  const app = await start(t, { confirm: 'manual' });
  await app.actions.pair(app.desktop.qrText());
  await until(() => app.desktop.pending(), 'the request');
  app.desktop.resolve(false);
  await until(() => app.state().pairing.step === 'failed', 'the refusal');
  assert.equal(app.state().pairing.reason, 'denied');
  assert.equal(app.state().linked, false);
});

test('a message is sent once and the answer arrives in pieces', async (t) => {
  // Slow enough to outlast the 100 ms the server joins deltas for.
  const app = await opened(t, { chunkMs: 30 });
  assert.match(app.texts().at(-1), /^## Cosa ho cambiato/);
  const partials = new Set();
  t.after(app.engine.subscribe(() => app.open()?.partial && partials.add(app.open().partial.text)));
  assert.deepEqual(await app.actions.send(CHAT, 'Aggiungi i test'), { ok: true, value: undefined });
  await answered(app, 'Aggiungi i test');
  assert.ok(partials.size > 2, `${partials.size} partial texts`);
  assert.match(app.texts().at(-1), /aggiungo i test del carrello/);
  assert.equal(app.saved('Aggiungi i test'), 1);
  assert.deepEqual(app.queue(), []);
});

test('a new chat takes its name from the first message', async (t) => {
  const app = await linked(t);
  const { projectId } = app.state().projects[0];
  const created = await app.actions.createChat({ projectId, mode: 'manual', sat: 'script', model: 'ollama/gpt-oss:20b' });
  assert.equal(created.ok, true);
  assert.deepEqual([created.value.sat, created.value.model], ['script', 'ollama/gpt-oss:20b']);
  await app.actions.openChat(created.value.chatId);
  await app.actions.send(created.value.chatId, 'Elenca i file');
  await until(() => app.open()?.chat.name === 'Elenca i file', 'the name');
});

test('the Sat and the model of a chat change on the computer', async (t) => {
  const app = await opened(t, { autoAnswer: false });
  assert.equal((await app.actions.loadModels()).ok, true);
  const { models } = app.state().models;
  assert.deepEqual(models.map(({ place }) => place), ['computer', 'computer', 'cloud']);
  assert.deepEqual(await app.actions.setChatOptions(CHAT, { sat: 'merkle', model: models[2].id }), { ok: true, value: undefined });
  assert.deepEqual([app.open().chat.sat, app.open().chat.model], ['merkle', models[2].id]);
  assert.equal((await app.actions.setChatOptions(CHAT, { sat: null, model: 'openai/missing' })).failure.code, 'MODEL_NOT_ALLOWED');
  await app.actions.send(CHAT, 'Lavora');
  await until(() => app.open().chat.state === 'running', 'the run');
  assert.equal((await app.actions.setChatOptions(CHAT, { sat: null, model: null })).failure.code, 'CHAT_BUSY');
  assert.equal(app.open().chat.sat, 'merkle');
});

test('stop ends the run', async (t) => {
  const app = await opened(t, { autoAnswer: false });
  await app.actions.send(CHAT, 'Lavora a lungo');
  await until(() => app.open().chat.state === 'running', 'the run');
  assert.deepEqual(await app.actions.stop(CHAT), { ok: true, value: 'stopping' });
  await until(() => app.open().chat.state === 'idle', 'the stop');
  assert.equal(app.open().chat.lastRun.outcome, 'cancelled');
});

test('a message written during a run waits for its success', async (t) => {
  const app = await opened(t, { autoAnswer: false });
  await app.actions.send(CHAT, 'Primo');
  await until(() => app.open().chat.state === 'running', 'the first run');
  await app.actions.send(CHAT, 'Secondo');
  assert.equal(app.queue().length, 1);
  assert.equal(app.saved('Secondo'), 0);
  app.desktop.controller.finish(CHAT);
  await until(() => app.saved('Secondo') === 1, 'the second message');
  await until(() => !app.queue().length, 'an empty queue');
});

test('messages written while the computer is off leave when it is back', async (t) => {
  const app = await opened(t);
  await app.desktop.offline();
  await until(() => app.state().link.phase !== 'connected', 'offline');
  await app.actions.send(CHAT, 'Scritto offline');
  assert.equal(app.queue().length, 1);
  assert.equal(app.saved('Scritto offline'), 0);
  await app.desktop.online();
  await until(() => app.saved('Scritto offline') === 1 && !app.queue().length, 'the delivery');
  assert.equal(app.state().linked, true);
});

test('what changed while the stream was cut arrives after the reconnection', async (t) => {
  const app = await opened(t);
  app.desktop.dropStreams();
  app.desktop.controller.ask(CHAT, 'payment');
  await until(() => app.open().chat.state === 'awaiting_approval', 'the missed change');
  assert.deepEqual(app.open().chat.pending, [{ kind: 'payment', count: 1 }]);
});

test('after a restart of the computer the phone rereads and keeps the link', async (t) => {
  const app = await opened(t);
  await app.desktop.restart();
  app.desktop.controller.remove('chat-shopping-list');
  await until(() => app.state().chats.length === 3, 'the resync');
  assert.equal(app.state().linked, true);
});

test('CHAT_BUSY keeps the message and sends it at the next try', async (t) => {
  const app = await opened(t);
  app.desktop.busyNext();
  await app.actions.send(CHAT, 'Riprova');
  await until(() => app.saved('Riprova') === 1 && !app.queue().length, 'the retry');
});

test('a lost answer does not run the message twice', async (t) => {
  const app = await opened(t);
  app.desktop.loseNext();
  await app.actions.send(CHAT, 'Una sola volta');
  await until(() => !app.queue().length && app.saved('Una sola volta') === 1, 'the repeat');
});

test('an unknown outcome is left to the user', async (t) => {
  const app = await opened(t);
  app.desktop.unknownNext();
  await app.actions.send(CHAT, 'Esito ignoto');
  await until(() => app.queue()[0]?.state === 'needs_user', 'the question');
  assert.equal(app.queue()[0].stop, 'outcome_unknown');
  assert.equal(app.saved('Esito ignoto'), 1);
});

test('an app that is too old stops asking and keeps its link', async (t) => {
  const app = await linked(t);
  await app.desktop.appTooOld(true);
  await app.actions.refresh();
  await until(() => app.state().link.reason === 'app_too_old', 'the block');
  assert.equal(app.state().linked, true);
});

test('another certificate deletes nothing', async (t) => {
  const app = await linked(t);
  await app.desktop.changeCertificate(true);
  const result = await app.actions.refresh();
  assert.equal(result.failure.code, 'CERTIFICATE_CHANGED');
  assert.equal(app.state().linked, true);
  assert.equal(app.state().chats.length, 4);
  await app.desktop.changeCertificate(false);
  await until(() => app.state().link.phase === 'connected', 'the reconnection');
});

test('revocation deletes what the phone kept', async (t) => {
  const app = await opened(t);
  app.desktop.revoke();
  await until(() => app.state().removedByComputer, 'the removal');
  assert.equal(app.state().linked, false);
  assert.deepEqual(app.state().chats, []);
  assert.equal(await app.link.readSealed('list'), null);
  assert.equal(await app.link.getLink(), null);
});

test('a phone revoked while the computer was unreachable learns it when it connects', async (t) => {
  const app = await linked(t);
  await app.desktop.offline();
  app.desktop.revoke();
  await app.desktop.online();
  await until(() => app.state().removedByComputer, 'the removal');
});
