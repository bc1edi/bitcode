import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sessionIn, until } from './helpers.mjs';

test('every change of a chat is signalled, wherever it starts', async () => {
  const { c, root, workers } = setup({
    callModelImpl: async ({ onDelta }) => { onDelta?.('Title'); return { text: 'Title', toolCalls: [] }; },
  });
  const signals = [];
  c.onChatSignal(signal => signals.push(signal));
  const expectSignal = async (type, chatId, action) => {
    signals.length = 0;
    await action();
    assert.ok(signals.some(x => x.type === type && x.chatId === chatId), `${type} missing after ${action}`);
  };
  try {
    const { p, s } = await sessionIn(c, root);
    const id = s.sessionId, ui = (method, params) => c.invoke(method, params, 'ui:1');
    await expectSignal('updated', id, () => ui('session.update', { sessionId: id, name: 'Renamed' }));
    await expectSignal('updated', id, () => ui('mode.set', { sessionId: id, mode: 'manual' }));
    await expectSignal('messages', id, () => ui('chat.submit', { sessionId: id, text: 'go' }));
    await until(() => workers.length);
    await expectSignal('delta', id, () => workers[0].request('model.request', { agent: 'bitcode', messages: [], tools: [] }));
    await expectSignal('messages', id, () => workers[0].onMessage({ type: 'done', answer: 'ok' }));
    await expectSignal('updated', id, () => ui('session.rename.ai', { sessionId: id }));
    await expectSignal('removed', id, () => ui('session.update', { sessionId: id, archived: true }));
    await expectSignal('updated', id, () => ui('session.update', { sessionId: id, archived: false }));
    await expectSignal('removed', id, () => ui('project.close', { projectId: p.projectId }));
    await expectSignal('updated', id, () => ui('project.open', { path: root }));
    await expectSignal('removed', id, () => ui('session.delete', { sessionId: id }));
    const other = await ui('session.create', { projectId: p.projectId });
    await expectSignal('removed', other.sessionId, () => ui('session.deleteMany', { sessionIds: [other.sessionId] }));
  } finally { c.shutdown(); }
});
