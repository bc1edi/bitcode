import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promptSuggestions } from '../core/prompt-suggestions.mjs';
import { setup, sessionIn, until } from './helpers.mjs';

const CONTRACT = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo';
const user = content => ({ role: 'user', content });
const answer = content => ({ role: 'assistant', content });
const result = (name, content) => ({ role: 'tool', name, content });
const edited = [user('change it'), result('edit_file', 'edited src/a.mjs'), result('write_file', 'wrote src/b.mjs'), answer('done')];
const ids = facts => promptSuggestions({ isEnabled: true, messages: edited, runState: 'success', ...facts }).map(s => s.id);

test('edits without a later command offer the tests, only to a chat that can run them', () => {
  assert.deepEqual(ids({}), ['run_tests', 'summarize_changes']);
  assert.deepEqual(ids({ satId: 'script' }), ['run_tests', 'summarize_changes']);
  for (const facts of [{ satId: 'hash' }, { satId: 'merkle' }, { satId: 'node' }, { profile: 'rgb' }, { isPlanMode: true }]) {
    assert.deepEqual(ids(facts), ['summarize_changes'], JSON.stringify(facts));
  }
});

test('a command after the last edit decides between nothing to run and a failure to fix', () => {
  const after = content => ids({ messages: [...edited.slice(0, -1), result('bash', content), answer('done')] });
  assert.deepEqual(after('exit 0\nok'), ['summarize_changes']);
  assert.deepEqual(after('ERROR: exit 1\nfail'), ['fix_command', 'summarize_changes']);
  assert.deepEqual(after('ERROR: denied by the user'), ['run_tests', 'summarize_changes']);
});

test('nothing is offered while the chat is busy, switched off or being written in', () => {
  for (const facts of [{ isEnabled: false }, { isRunning: true }, { hasPendingApproval: true }, { queuedCount: 1 }, { draft: 'a' },
    { attachmentCount: 1 }, { runState: 'cancelled' }, { messages: [] }, { messages: [user('hi')] }]) {
    assert.deepEqual(ids(facts), [], JSON.stringify(facts));
  }
});

test('a failed run, an open proposal and open steps come first, never more than three', () => {
  assert.deepEqual(ids({ runState: 'error', messages: [user('hi')] }), ['resume_run']);
  const todo = [{ text: 'a', done: true }, { text: 'b', done: false }];
  const all = promptSuggestions({ isEnabled: true, messages: edited, todo, runState: 'success', hasOpenProposal: true });
  assert.deepEqual(all.map(s => s.id), ['review_proposal', 'run_tests', 'continue_checklist']);
  assert.deepEqual(all[2].values, { n: 1 });
});

test('a recent contract ID is offered, an invoice is not', () => {
  const about = text => promptSuggestions({ isEnabled: true, messages: [user(text), answer('ok')] });
  assert.deepEqual(about(`what is ${CONTRACT}?`), [{ id: 'check_contract', values: { id: CONTRACT } }]);
  assert.deepEqual(about(`pay ${CONTRACT}/RWA/1/utxob:abc`), []);
});

test('the transcript of a finished run carries the facts, and the switch is saved', async () => {
  const { c, root, workers } = setup();
  try {
    const { s } = await sessionIn(c, root);
    assert.equal((await c.invoke('settings.get', {})).promptSuggestions, true);
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'edit a file' }, 'ui:1');
    await until(() => workers.length);
    workers[0].onMessage({ type: 'checkpoint', messages: [user('edit a file'),
      { role: 'assistant', content: '', toolCalls: [{ id: '1', name: 'write_file' }] },
      { role: 'tool', toolCallId: '1', name: 'write_file', content: 'wrote a.txt' }, answer('done')] });
    workers[0].onMessage({ type: 'done', answer: 'done' });
    const { messages, todo } = await c.invoke('session.open', { sessionId: s.sessionId });
    const [run] = await c.invoke('run.list');
    assert.deepEqual(ids({ messages, todo, runState: run.state }), ['run_tests', 'summarize_changes']);

    await c.invoke('settings.set', { key: 'promptSuggestions', value: false }, 'ui:1');
    assert.equal((await c.invoke('settings.get', {})).promptSuggestions, false);
    await assert.rejects(async () => c.invoke('settings.set', { key: 'promptSuggestions', value: 'no' }, 'ui:1'), { code: 'INVALID_PARAMS' });
  } finally { c.shutdown(); }
});
