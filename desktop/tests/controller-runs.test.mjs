import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setup, sessionIn, until, config } from './helpers.mjs';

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

function gitProject(root) {
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'first');
}

for (const mode of ['assisted', 'unattended']) {
  test(`a ${mode} run stopped while starting never starts its worker`, async () => {
    let stopped;
    const { c, root, workers } = setup({ emit: (channel, payload) => {
      if (channel !== 'run' || payload.state !== 'starting' || stopped) return;
      stopped = c.invoke('run.cancel', { runId: payload.runId });
    } });
    try {
      if (mode === 'unattended') gitProject(root);
      const { s } = await sessionIn(c, root, mode);
      await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'work' }, 'ui:1');
      await until(() => stopped);
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.equal(workers.length, 0);
      assert.equal((await c.invoke('run.list'))[0].state, 'cancelled');
      assert.deepEqual(await c.invoke('worktree.list'), []);
    } finally { c.shutdown(); }
  });
}
