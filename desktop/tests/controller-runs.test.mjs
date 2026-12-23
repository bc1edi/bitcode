import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sessionIn, until, tick, config } from './helpers.mjs';

const rgbConfig = { ...config, mcp: { kaleido: { command: '/bin/false', env: { RLN_NODE_URL: 'http://127.0.0.1:3001' } } } };
const rgbNode = {
  rgbFetch: async () => ({ ok: true, json: async () => ({ network: 'Regtest', height: 1 }) }),
  rgbMcpTools: async () => ({ tools: [], servers: [{ name: 'kaleido', ok: true }] }),
};

test('two simultaneous messages to an rgb chat start a single run', async () => {
  const { c, root } = setup({ config: rgbConfig, ...rgbNode });
  try {
    const { s } = await sessionIn(c, root);
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: '/profile rgb' }, 'ui:1');
    const send = text => c.invoke('chat.submit', { sessionId: s.sessionId, text }, 'ui:1');
    const results = await Promise.allSettled([send('first'), send('second')]);
    assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(results.find(r => r.status === 'rejected').reason.code, 'BUSY');
    assert.equal((await c.invoke('run.list')).length, 1);
    assert.equal((await c.invoke('session.open', { sessionId: s.sessionId })).messages.length, 1);
  } finally { c.shutdown(); }
});
