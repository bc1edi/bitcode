import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEvent } from '../src/core/events.ts';
import { CHAT, chat, flush, harness, running } from './core-fake-link.mjs';

const updated = (value) => parseEvent({ id: null, event: 'chat.updated', data: JSON.stringify({ chat: value }) });

test('a chat with malformed fields is refused', () => {
  const bad = [
    { state: 'sleeping' },
    { mode: 'root' },
    { runId: 4 },
    { pending: [null] },
    { pending: [{ kind: 'patch', count: '1' }] },
    { canSend: 'yes' },
    { updatedAt: null },
    { name: null },
    { lastRun: {} },
    { lastRun: { runId: 'r', outcome: 'maybe', endedAt: 1 } },
  ];
  for (const change of bad) assert.equal(updated(chat(change)), null, JSON.stringify(change));
});

test('a kind of request the app does not know becomes other', () => {
  const event = updated(chat({ pending: [{ kind: 'integrate', count: 2, subject: 'x' }], extra: 1 }));
  assert.deepEqual(event.chat.pending, [{ kind: 'other', count: 2 }]);
  assert.equal('extra' in event.chat, false);
});

test('a chat keeps a known Sat, and has none when the computer sends no Sat or an unknown one', () => {
  assert.equal(updated(chat({ sat: 'hash' })).chat.sat, 'hash');
  for (const sat of [undefined, null, 'satoshi', 4]) assert.equal(updated(chat({ sat })).chat.sat, null, String(sat));
});

test('a chat is shared only when the computer says so', () => {
  assert.equal(updated(chat({ sat: 'hash', shared: true })).chat.shared, true);
  for (const shared of [undefined, null, 'true', 1]) assert.equal(updated(chat({ shared })).chat.shared, false, String(shared));
});

test('malformed messages, projects and list entries are left out', async () => {
  const h = harness();
  h.computer.answer = (method, url) => {
    if (url === '/projects') return reply({ projects: [null, { projectId: 'p_1', name: 'bitcode' }] });
    if (url === '/chats') {
      return reply({ cursor: '9f2c4e6a8b0d1f35.1', chats: [null, chat({ state: 'sleeping' }), chat()] });
    }
  };
  await h.start();
  assert.equal(h.state().chats.length, 1);
  assert.equal(h.state().projects.length, 1);
  h.computer.messages = [null, { role: 'system', text: 'x' }, { role: 'user' }, { role: 'user', text: 'hi' }];
  h.computer.partial = { runId: 1, text: null };
  await h.open();
  assert.deepEqual(h.state().openChat.messages, [{ role: 'user', text: 'hi', truncated: false }]);
  assert.equal(h.state().openChat.partial, null);
});

const reply = (body) => ({ ok: true, status: 200, body: JSON.stringify(body) });

test('the answer being written stops growing at 50,000 characters', async () => {
  const h = harness();
  h.computer.chat = running('run-a');
  await h.start();
  await h.open();
  const delta = (text, sequence) => h.event('message.delta', { chatId: CHAT, runId: 'run-a', text }, sequence);
  delta('a'.repeat(49_999), 2);
  delta('😀tail', 3);
  delta('more', 4);
  await flush();
  const { partial } = h.state().openChat;
  assert.equal(partial.text, 'a'.repeat(49_999));
  assert.equal(partial.truncated, true);
});
