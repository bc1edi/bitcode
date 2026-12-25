import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startChat } from '../src/screens/newChat/startChat.ts';

const input = { projectId: 'p', mode: 'manual' };
const refused = (code) => ({ ok: false, failure: { code, retryAfterMs: null } });

function actions({ created = { ok: true, value: { chatId: 'c' } }, sent = { ok: true, value: undefined } } = {}) {
  const calls = [];
  const record = (name, result) => async (...args) => {
    calls.push([name, ...args]);
    return result;
  };
  return { calls, createChat: record('createChat', created), send: record('send', sent), setDraft: (...args) => calls.push(['setDraft', ...args]) };
}

test('the first message goes to the chat just created', async () => {
  const fake = actions();
  assert.deepEqual(await startChat(fake, input, 'Ciao'), { ok: true, value: 'c' });
  assert.deepEqual(fake.calls, [['createChat', input], ['send', 'c', 'Ciao'], ['setDraft', 'new', '']]);
});

test('a message that cannot be sent becomes the draft of the chat that exists', async () => {
  const fake = actions({ sent: refused('STORAGE_FAILED') });
  assert.deepEqual(await startChat(fake, input, 'Ciao'), { ok: true, value: 'c' });
  assert.deepEqual(fake.calls.at(-1), ['setDraft', 'c', 'Ciao']);
});

test('without a chat nothing is sent and the reason is kept', async () => {
  const fake = actions({ created: refused('OUTCOME_UNKNOWN') });
  assert.deepEqual(await startChat(fake, input, 'Ciao'), refused('OUTCOME_UNKNOWN'));
  assert.deepEqual(fake.calls.map(([name]) => name), ['createChat']);
});
