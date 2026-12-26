import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { setup, sessionIn, until } from './helpers.mjs';
import { compactContext } from '../../src/context.mjs';

const schema = JSON.parse(readFileSync(new URL('../../tests/fixtures/mobile/schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ strict: true }).addSchema(schema, 'mobile');
const assertMatches = (name, value) => {
  const validate = ajv.getSchema(`mobile#/definitions/${name}`);
  assert.ok(validate(value), ajv.errorsText(validate.errors));
};
const snapshot = (c, chatId) => ({ cursor: '0123456789abcdef.0', ...c.deviceRead({ transcript: chatId }) });
const tick = () => new Promise(resolve => setTimeout(resolve, 20));

test('the phone read method returns only the fields of the contract', async () => {
  const { c, root, workers } = setup();
  try {
    const { s } = await sessionIn(c, root, 'manual');
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'run the tests with sk-cloud-secret' }, 'ui:1');
    await until(() => workers.length);
    workers[0].request('mutation.acquire', { tool: 'bash', args: { command: 'touch secret-file' } });
    await tick();
    assertMatches('ProjectsResponse', c.deviceRead({ projects: true }));
    assertMatches('ChatsResponse', { cursor: '0123456789abcdef.0', ...c.deviceRead({ chats: true }) });
    const waiting = snapshot(c, s.sessionId);
    assertMatches('ChatResponse', waiting);
    assert.equal(waiting.chat.state, 'awaiting_approval');
    assert.deepEqual(waiting.chat.pending, [{ kind: 'command', count: 1 }]);
    assert.doesNotMatch(JSON.stringify(waiting), /sk-cloud-secret|secret-file|apr_/);
    assert.equal(c.deviceRead({ chatId: 'missing' }), null);
  } finally { c.shutdown(); }
});

test('the phone sees the Sat of the active run, then the one selected in the chat', async () => {
  const { c, root, workers } = setup();
  try {
    const { s } = await sessionIn(c, root);
    const satOf = () => c.deviceRead({ chatId: s.sessionId }).sat;
    const signals = [];
    c.onChatSignal(({ type }) => signals.push(type));
    assert.equal(satOf(), null);
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: '/sat hash' }, 'ui:1');
    assert.equal(satOf(), 'hash');
    assert.deepEqual(signals, ['updated']);
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'go', agent: 'node' }, 'ui:1');
    await until(() => workers.length);
    assert.equal(satOf(), 'node');
    workers[0].onMessage({ type: 'done', answer: 'ok' });
    assert.equal(satOf(), 'hash');
    assertMatches('ChatResponse', snapshot(c, s.sessionId));
  } finally { c.shutdown(); }
});

test('messages leave out tools and keep the newest within the limits', async () => {
  const { c, root, workers } = setup();
  try {
    const { s } = await sessionIn(c, root);
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'go' }, 'ui:1');
    await until(() => workers.length);
    const answers = Array.from({ length: 210 }, (_, i) => ({ role: 'assistant', content: `answer ${i}` }));
    workers[0].onMessage({ type: 'checkpoint', messages: [{ role: 'system', content: 'rules' }, ...answers,
      { role: 'assistant', content: '', toolCalls: [{ name: 'bash' }] }, { role: 'tool', content: 'exit 0' }, { role: 'user', content: 'x'.repeat(60_000) }] });
    workers[0].onMessage({ type: 'done', answer: 'ok' });
    const read = snapshot(c, s.sessionId);
    assertMatches('ChatResponse', read);
    assert.equal(read.messages.length, 200);
    assert.equal(read.hasOlder, true);
    assert.equal(read.messages.at(-1).text.length, 50_000);
    assert.equal(read.messages.at(-1).truncated, true);
    assert.equal(read.chat.state, 'idle');
    assert.equal(read.chat.lastRun.outcome, 'success');
  } finally { c.shutdown(); }
});

test('the partial answer holds only the text of the main agent', async () => {
  let piece = '';
  const { c, root, workers } = setup({ callModelImpl: async ({ onDelta }) => { onDelta(piece); return { text: piece, toolCalls: [] }; } });
  try {
    const { s } = await sessionIn(c, root);
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'go' }, 'ui:1');
    await until(() => workers.length);
    const say = async (agent, text) => { piece = text; await workers[0].request('model.request', { agent, messages: [], tools: [] }); };
    const delegated = (type, parentRunId) => workers[0].onMessage({ type: 'event', event: { v: 1, type, parentRunId, runId: 'child', agentId: 'custom', data: {} } });
    await say('bitcode', 'I will ');
    delegated('run.started', 'parent');
    await say('bitcode', 'hidden ');
    delegated('run.finished', 'parent');
    await say('hash', 'hidden ');
    await say('bitcode', 'run');
    assert.equal(c.deviceRead({ transcript: s.sessionId }).partial.text, 'I will run');
    await say('bitcode', 'y'.repeat(60_000));
    const { partial } = c.deviceRead({ transcript: s.sessionId });
    assert.equal(partial.text.length, 50_000);
    assert.equal(partial.truncated, true);
    workers[0].onMessage({ type: 'checkpoint', messages: [{ role: 'user', content: 'go' }] });
    assert.equal(c.deviceRead({ transcript: s.sessionId }).partial, null);
  } finally { c.shutdown(); }
});

test('the summary written by automatic compaction is not part of the answer', async () => {
  const { c, root, workers } = setup({ callModelImpl: async ({ onDelta }) => { onDelta('internal summary'); return { text: 'internal summary', toolCalls: [] }; } });
  try {
    const { s } = await sessionIn(c, root);
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'go' }, 'ui:1');
    await until(() => workers.length);
    const signals = [];
    c.onChatSignal(signal => signals.push(signal.type));
    await compactContext({
      messages: [1, 2, 3, 4].flatMap(n => [{ role: 'user', content: `q${n}` }, { role: 'assistant', content: `a${n}` }]),
      target: {}, callModelImpl: ({ system, messages, tools }) => workers[0].request('model.request', { agent: 'bitcode', system, messages, tools }).then(r => r.result),
    });
    assert.equal(c.deviceRead({ transcript: s.sessionId }).partial, null);
    assert.ok(!signals.includes('delta'));
  } finally { c.shutdown(); }
});
