import assert from 'node:assert/strict';
import { test } from 'node:test';
import { translator } from '../src/i18n/text.ts';
import { announcement } from '../src/ui/announcements.ts';

const t = translator('it');
const connected = { phase: 'connected', reason: null };
const offline = { phase: 'offline', reason: 'unreachable' };
const connecting = { phase: 'connecting', reason: null };
const base = { ready: true, linked: true, locked: false, removedByComputer: false, eraseIncomplete: false, link: connected, openChat: null, openChatError: null, pairing: { step: 'idle' } };
const open = (chat = {}, rest = {}) => ({ openChat: { chat: { chatId: 'c', mode: 'manual', state: 'idle', pending: [], lastRun: null, ...chat }, messages: [], partial: null, queue: [], ...rest } });
const queued = (requestId, change) => ({ requestId, text: 'x', state: 'waiting', stop: null, ...change });

function hear(...changes) {
  let heard = null;
  return changes.map((change) => {
    const result = announcement(t, heard, { ...base, ...change });
    heard = result.heard;
    return result.text;
  });
}

test('an answer is told when it starts and when it is ready, never while it is written', () => {
  const written = (text) => open({ state: 'running' }, { partial: { runId: 'r', text, truncated: false } });
  const ended = open({ lastRun: { runId: 'r', outcome: 'success' } });
  assert.deepEqual(hear(open(), open({ state: 'running' }), written('uno'), written('uno due'), ended, ended), [null, 'bitcode sta lavorando.', null, null, 'Risposta pronta.', null]);
});

test('a confirmation and an error are told once', () => {
  const asks = (count) => open({ state: 'awaiting_approval', pending: [{ kind: 'command', count }] });
  const [, first, same, more, failed] = hear(open({ state: 'running' }), asks(1), asks(1), asks(2), open({ lastRun: { runId: 'r', outcome: 'error' } }));
  assert.match(first, /^Serve la tua conferma sul computer\. .*un comando/);
  assert.equal(same, null);
  assert.match(more, /2 comandi/);
  assert.equal(failed, t('outcome_error'));
});

test('losing the computer and finding it again are told once, whatever happens in between', () => {
  const link = (value) => ({ link: value });
  assert.deepEqual(hear(link(connecting), link(connected), link(connecting), link(offline), link(connecting), link(offline), link(connecting), link(connected)), [
    null, null, null, 'Computer non raggiungibile.', null, null, null, 'Di nuovo collegato al computer.',
  ]);
});

test('a queued message says why it waits, and when it needs a decision', () => {
  const at = (...queue) => ({ ...open({}, { queue }), link: offline });
  assert.deepEqual(hear(at(), at(queued('a')), at(queued('a')), at(queued('a', { state: 'needs_user', stop: 'too_old' }))).slice(1), [t('queue_offline'), null, t('queue_too_old')]);
});

test('opening another chat is not a change', () => {
  assert.deepEqual(hear(open(), open({ chatId: 'd', state: 'running' }), {}, open({ state: 'running' })), [null, null, null, null]);
});

test('a chat that does not open is told once, a saved chat on show is not', () => {
  const failed = { openChatError: { code: 'UNREACHABLE' } };
  const gone = { openChatError: { code: 'CHAT_NOT_FOUND' } };
  assert.deepEqual(hear({}, failed, failed), [null, t('chat_failed') + '.', null]);
  assert.deepEqual(hear({}, { ...open(), ...failed }, { ...open(), ...failed }), [null, null, null]);
  assert.deepEqual(hear(open(), { ...open(), ...gone }, gone), [null, null, t('chat_unavailable') + '.']);
});

test('linking says the number to compare and how it ended', () => {
  const pairing = (value) => ({ linked: false, pairing: value });
  const [, , compare, denied] = hear(pairing({ step: 'idle' }), pairing({ step: 'requesting' }), pairing({ step: 'confirm', verificationNumber: '048213', expiresAt: 0 }), pairing({ step: 'failed', reason: 'denied', failure: null }));
  assert.match(compare, /0 4 8 2 1 3/);
  assert.match(denied, /^Richiesta rifiutata\./);
});
