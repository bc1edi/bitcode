import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, until } from './helpers.mjs';

const KEY = 'sk-cloud-secret';
const straddling = limit => `${'a'.repeat(limit - 8)} ${KEY} tail`;

test('provider keys are removed from the whole text before it is shortened to a chat name', async () => {
  const { c, root } = setup();
  try {
    const p = await c.invoke('project.open', { path: root });
    const create = params => c.invoke('session.create', { projectId: p.projectId, ...params }, 'ui:1');
    const long = await create({ name: straddling(80) });
    const short = await create({ name: straddling(48), nameLimit: 48 });
    const renamed = await c.invoke('session.update', { sessionId: long.sessionId, name: straddling(80) });
    const forked = await c.invoke('session.fork', { sessionId: (await create({ name: straddling(80) })).sessionId }, 'ui:1');
    const task = await c.invoke('schedule.save', { projectId: p.projectId, every: 'daily', prompt: straddling(80) }, 'ui:1');
    for (const { name } of [long, short, renamed, forked, task]) assert.doesNotMatch(name, /sk-/);
    assert.equal(short.name.length, 48);
    const emoji = await create({ name: 'a'.repeat(47) + String.fromCodePoint(0x1F600), nameLimit: 48 });
    assert.equal(emoji.name, 'a'.repeat(47));
  } finally { c.shutdown(); }
});

test('a title written by the model is cleaned before it is shortened', async () => {
  const { c, root, workers } = setup({ callModelImpl: async () => ({ text: straddling(80), toolCalls: [] }) });
  try {
    const p = await c.invoke('project.open', { path: root });
    const s = await c.invoke('session.create', { projectId: p.projectId }, 'ui:1');
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'hello' }, 'ui:1');
    await until(() => workers.length);
    const renamed = await c.invoke('session.rename.ai', { sessionId: s.sessionId }, 'ui:1');
    assert.doesNotMatch(renamed.name, /sk-/);
  } finally { c.shutdown(); }
});
