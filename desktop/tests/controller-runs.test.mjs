import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { sessionsDir } from '../../src/session.mjs';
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

test('a worker that fails with an open request closes it and keeps the run finished', async () => {
  const { c, root, workers } = setup();
  try {
    const { s } = await sessionIn(c, root, 'manual');
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'work' }, 'ui:1');
    await until(() => workers.length);
    workers[0].request('mutation.acquire', { tool: 'bash', args: { command: 'touch a' } });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal((await c.invoke('approval.list', {})).length, 1);
    workers[0].onExit(Object.assign(new Error('worker crashed'), { code: 'WORKER_EXIT' }));
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(await c.invoke('approval.list', {}), []);
    assert.equal((await c.invoke('run.list'))[0].state, 'interrupted');
  } finally { c.shutdown(); }
});

test('the first final state of a run wins', async () => {
  const { c, root, workers } = setup();
  try {
    const { s } = await sessionIn(c, root);
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'work' }, 'ui:1');
    await until(() => workers.length);
    workers[0].onMessage({ type: 'failure', message: 'model gave up' });
    const [finished] = await c.invoke('run.list');
    workers[0].onMessage({ type: 'done', answer: 'late' });
    assert.deepEqual((await c.invoke('run.list'))[0], finished);
  } finally { c.shutdown(); }
});

test('a message that cannot be saved leaves no active run', async () => {
  const { c, root, home, workers } = setup();
  try {
    const { s } = await sessionIn(c, root);
    const sessionFile = path.join(sessionsDir(root, { home }), `${s.sessionId}.json`);
    rmSync(sessionFile);
    mkdirSync(path.join(sessionFile, 'blocker'), { recursive: true });
    const send = () => c.invoke('chat.submit', { sessionId: s.sessionId, text: 'work' }, 'ui:1');
    await assert.rejects(send());
    assert.deepEqual(await c.invoke('run.list'), []);
    const opened = await c.invoke('session.open', { sessionId: s.sessionId });
    assert.equal(opened.active, false);
    assert.deepEqual(opened.messages, []);
    rmSync(sessionFile, { recursive: true });
    await send();
    await until(() => workers.length);
  } finally { c.shutdown(); }
});
