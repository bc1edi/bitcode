import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promptSuggestions, turnKey } from '../src/core/promptSuggestions.ts';
import { DEFAULT_SETTINGS } from '../src/core/store.ts';

const CONTRACT = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo';
const chat = (change = {}) => ({ canSend: true, state: 'idle', pending: [], lastRun: { runId: 'r', outcome: 'success', endedAt: 0 }, ...change });
const user = (text) => ({ role: 'user', text, truncated: false });
const answer = (text) => ({ role: 'assistant', text, truncated: false });
const messages = [user(`what is ${CONTRACT}?`), answer('A token.')];
const facts = (change = {}) => ({ isEnabled: true, chat: chat(), messages, queuedCount: 0, draft: '', hasOpenProposal: false, isStale: false, ...change });
const ids = (change) => promptSuggestions(facts(change)).map((s) => s.id);

test('settings saved before the switch existed have it on', () => {
  const { suggestions, ...older } = DEFAULT_SETTINGS;
  assert.equal({ ...DEFAULT_SETTINGS, ...older }.suggestions, true);
});

test('an answered turn offers what the phone knows', () => {
  assert.deepEqual(promptSuggestions(facts()), [{ id: 'check_contract', values: { id: CONTRACT } }]);
  assert.deepEqual(ids({ hasOpenProposal: true }), ['review_proposal', 'check_contract']);
  assert.deepEqual(ids({ messages: [user('hi'), answer('hello')] }), []);
});

test('a failed run offers to resume, even without an answer', () => {
  const lastRun = { runId: 'r', outcome: 'error', endedAt: 0 };
  assert.deepEqual(ids({ chat: chat({ lastRun }), messages: [user('go')] }), ['resume_run']);
});

test('nothing is offered while the chat is busy, switched off, stale or being written in', () => {
  for (const change of [
    { isEnabled: false }, { draft: 'a' }, { queuedCount: 1 }, { isStale: true }, { messages: [] }, { messages: [user('hi')] },
    { chat: chat({ state: 'running' }) }, { chat: chat({ canSend: false }) }, { chat: chat({ pending: [{ kind: 'payment', count: 1 }] }) },
    { chat: chat({ lastRun: { runId: 'r', outcome: 'cancelled', endedAt: 0 } }) },
  ]) assert.deepEqual(ids({ hasOpenProposal: true, ...change }), [], JSON.stringify(change));
});

test('the key of a turn changes with a new run or message', () => {
  const key = turnKey(chat(), messages);
  assert.notEqual(turnKey(chat({ lastRun: { runId: 's', outcome: 'success', endedAt: 1 } }), messages), key);
  assert.notEqual(turnKey(chat(), [...messages, user('more')]), key);
});
