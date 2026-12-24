import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT, chat, error, flush, harness, running } from './core-fake-link.mjs';

const path = `/chats/${CHAT}`;
const delta = (text) => ({ chatId: CHAT, runId: 'run-a', text });

test('start reads the list and the projects and hides the recent apps preview', async () => {
  const h = harness();
  await h.start();
  assert.equal(h.state().ready, true);
  assert.equal(h.state().linked, true);
  assert.equal(h.state().chats[0].chatId, CHAT);
  assert.equal(h.state().projects[0].name, 'bitcode');
  assert.deepEqual(h.calls.find(([name]) => name === 'setContentHidden'), ['setContentHidden', true]);
  assert.equal(h.calls.find(([name]) => name === 'startStream')[1].texts.answerReady, 'Risposta pronta');
});

test('a chat is read after hello, and only events after the cursor are applied', async () => {
  const h = harness();
  await h.start();
  let release;
  h.computer.answer = (method, url) => (url === path ? new Promise((resolve) => (release = resolve)) : undefined);
  const opening = h.actions.openChat(CHAT);
  await flush();
  assert.equal(h.reads(path), 0);
  h.event('hello', { desktopVersion: '1.2.0' });
  await flush();
  h.event('message.delta', delta('old '), 5);
  h.event('message.delta', delta('new'), 7);
  h.computer.answer = () => undefined;
  const snapshot = { cursor: '9f2c4e6a8b0d1f35.6', chat: running('run-a'), messages: [], hasOlder: false };
  release({ ok: true, status: 200, body: JSON.stringify({ ...snapshot, partial: { runId: 'run-a', text: 'so ', truncated: false } }) });
  await opening;
  assert.equal(h.state().openChat.partial.text, 'so new');
  assert.equal(h.state().openChat.stale, false);
});

test('a snapshot from another epoch than the events is read again', async () => {
  const h = harness();
  await h.start();
  await h.open();
  const before = h.reads('/chats');
  let first = true;
  h.computer.answer = (method, url) => {
    if (url === '/chats' && first) {
      first = false;
      h.event('chat.updated', { chat: chat() }, 1, '1234567890abcdef');
    }
  };
  await h.actions.refresh();
  assert.equal(h.reads('/chats') - before, 2);
});

test('messages.changed is read again at most once a second and keeps the partial until then', async () => {
  const h = harness();
  await h.start();
  await h.open();
  h.event('message.delta', delta('first'), 2);
  const before = h.reads(path);
  h.event('messages.changed', { chatId: CHAT }, 3);
  h.event('messages.changed', { chatId: CHAT }, 4);
  assert.equal(h.state().openChat.partial.text, 'first');
  h.event('message.delta', delta('second'), 5);
  assert.equal(h.state().openChat.partial.text, 'second');
  assert.equal(h.reads(path), before);
  await h.advance(1000);
  assert.equal(h.reads(path), before + 1);
  h.event('messages.changed', { chatId: CHAT }, 6);
  await h.advance(999);
  assert.equal(h.reads(path), before + 1);
  await h.advance(1);
  assert.equal(h.reads(path), before + 2);
});

test('after a resync no id is kept until the rereads succeed', async () => {
  const h = harness();
  await h.start();
  h.event('chat.updated', { chat: chat() }, 2);
  assert.equal(h.resumeId(), '9f2c4e6a8b0d1f35.2');
  h.computer.answer = (method, url) => (url === '/chats' ? error('RATE_LIMITED', 429, 5000) : undefined);
  h.event('resync', {}, 3);
  await flush();
  assert.equal(h.resumeId(), null);
  h.event('chat.updated', { chat: chat() }, 4);
  assert.equal(h.resumeId(), null);
  h.computer.answer = () => undefined;
  h.computer.sequence = 3;
  await h.advance(5000);
  assert.equal(h.resumeId(), '9f2c4e6a8b0d1f35.4');
  h.event('chat.updated', { chat: chat() }, 5);
  assert.equal(h.resumeId(), '9f2c4e6a8b0d1f35.5');
});

test('with no new events the stream resumes from the cursor, once the open chat is read too', async () => {
  const h = harness();
  await h.start();
  await h.open();
  h.computer.sequence = 7;
  h.computer.answer = (method, url) => (url === path ? error('UNAVAILABLE', 503, 5000) : undefined);
  h.event('resync', {}, 7);
  await flush();
  assert.equal(h.resumeId(), null);
  h.computer.answer = () => undefined;
  await h.advance(5000);
  assert.equal(h.resumeId(), '9f2c4e6a8b0d1f35.7');
});

test('the older of the two cursors is kept, and text the chat already has is not added again', async () => {
  const h = harness();
  await h.start();
  await h.open();
  h.computer.chat = running('run-a');
  h.computer.answer = (method, url) => {
    h.computer.sequence = url === '/chats' ? 8 : 10;
    h.computer.partial = { runId: 'run-a', text: 'one two', truncated: false };
  };
  h.event('resync', {}, 8);
  await flush();
  assert.equal(h.resumeId(), '9f2c4e6a8b0d1f35.8');
  h.event('message.delta', delta(' two'), 10);
  h.event('message.delta', delta(' three'), 11);
  assert.equal(h.state().openChat.partial.text, 'one two three');
});

test('a removed chat leaves the list, the screen and the cache', async () => {
  const h = harness();
  await h.start();
  await h.open();
  h.event('chat.removed', { chatId: CHAT }, 2);
  await flush();
  assert.deepEqual(h.state().chats, []);
  assert.equal(h.state().openChat, null);
  assert.equal(h.state().openChatError.code, 'CHAT_NOT_FOUND');
  assert.deepEqual(JSON.parse(h.files.get('messages')), []);
});

test('the cache shows the last copy while the computer does not answer', async () => {
  const messages = Array.from({ length: 40 }, (_, i) => ({ role: 'user', text: String(i), truncated: false }));
  const first = harness();
  first.computer.messages = messages;
  await first.start();
  await first.open();
  const sealed = Object.fromEntries([...first.files].map(([name, text]) => [name, JSON.parse(text)]));
  assert.equal(sealed.messages[0].messages.length, 30);

  const h = harness({ sealed });
  h.computer.answer = () => error('UNREACHABLE', 0);
  await h.start();
  h.status({ phase: 'offline', reason: 'unreachable' });
  await h.actions.openChat(CHAT);
  assert.equal(h.state().openChat.stale, true);
  assert.equal(h.state().openChat.messages.at(-1).text, '39');
});

test('a revoked phone deletes everything, and a connection problem deletes nothing', async () => {
  const h = harness();
  await h.start();
  await h.open();
  h.status({ phase: 'blocked', reason: 'certificate_changed' });
  await flush();
  assert.equal(h.state().linked, true);
  h.event('closing', { reason: 'revoked' });
  await flush();
  assert.equal(h.state().linked, false);
  assert.equal(h.state().removedByComputer, true);
  assert.deepEqual(h.state().chats, []);
  assert.deepEqual([...h.files.keys()], ['settings']);
});

test('DEVICE_NOT_LINKED unlinks, APP_TOO_OLD stops the requests', async () => {
  const revoked = harness();
  revoked.computer.answer = () => error('DEVICE_NOT_LINKED', 403);
  await revoked.start();
  assert.equal(revoked.state().removedByComputer, true);
  assert.ok(revoked.calls.some(([name]) => name === 'unlink'));

  const old = harness();
  old.computer.answer = () => ({ ...error('APP_TOO_OLD'), minAppVersion: '1.2.0' });
  await old.start();
  const asked = old.computer.requests.length;
  await old.actions.refresh();
  assert.equal(old.computer.requests.length, asked);
  assert.equal(old.state().link.reason, 'app_too_old');
  assert.equal(old.state().link.minAppVersion, '1.2.0');
  assert.equal(old.state().linked, true);
});

test('pairing shows the number, then links and reads the list', async () => {
  const h = harness({ linked: false });
  await h.start();
  await h.actions.pair('nonsense');
  assert.equal(h.state().pairing.reason, 'invalid_qr');
  const code = 'd1v5EQVbRlsPNKzb8Sujng';
  const fingerprint = '8tAITw1c8nuk44Xc-Nop5TWJeqMj_-PXGe8fH2S9JNI';
  await h.actions.pair(JSON.stringify({ t: 'bitcode', v: 1, h: ['192.168.1.20'], p: 7341, f: fingerprint, c: code }));
  assert.equal(h.state().pairing.verificationNumber, '012345');
  await h.advance(1000);
  assert.equal(h.state().linked, true);
  assert.equal(h.state().pairing.step, 'done');
  assert.equal(h.state().chats.length, 1);
});

test('the app locks at opening and after five minutes in the background', async () => {
  const h = harness({ lock: true });
  await h.start();
  assert.equal(h.state().locked, true);
  await h.actions.unlock();
  await h.engine.appState(false);
  await h.advance(299_999);
  await h.engine.appState(true);
  assert.equal(h.state().locked, false);
  await h.engine.appState(false);
  await h.advance(300_000);
  await h.engine.appState(true);
  assert.equal(h.state().locked, true);
});
