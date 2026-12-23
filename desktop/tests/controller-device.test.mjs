import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setup, sessionIn, until, config } from './helpers.mjs';

function gitProject(root) {
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'first');
}
const phone = (c, method, params) => c.invoke(method, params, 'device');

test('a phone can create a chat, send its first message and stop the run', async () => {
  const { c, root, events, workers } = setup();
  try {
    const p = await c.invoke('project.open', { path: root });
    const meta = await phone(c, 'session.create', { projectId: p.projectId, mode: 'manual' });
    assert.equal(meta.name, 'New session');
    assert.ok(events.some(([channel, e]) => channel === 'session' && e.type === 'created' && e.sessionId === meta.sessionId));
    const sent = await phone(c, 'chat.submit', { sessionId: meta.sessionId, text: 'Fix the   login test\nand explain why it failed, in detail please' });
    await until(() => workers.length);
    const [listed] = await c.invoke('session.list', {});
    assert.equal(listed.name, 'Fix the login test and explain why it failed, in');
    assert.equal((await phone(c, 'run.cancel', { runId: sent.run.runId })).runId, sent.run.runId);
    assert.ok(workers[0].sent.some(m => m.type === 'cancel'));
  } finally { c.shutdown(); }
});

test('every other method is refused to a phone', async () => {
  const { c, root } = setup();
  try {
    const { s } = await sessionIn(c, root);
    for (const method of ['approval.resolve', 'approval.list', 'finance.approve', 'settings.set', 'settings.get', 'mode.set',
      'session.update', 'session.open', 'session.list', 'session.delete', 'run.start', 'project.open', 'policy.propose']) {
      await assert.rejects(phone(c, method, { sessionId: s.sessionId }), e => ['FORBIDDEN_ORIGIN', 'NOT_FOUND'].includes(e.code), method);
    }
  } finally { c.shutdown(); }
});

test('a phone cannot choose more than the protocol allows', async () => {
  const { c, root } = setup();
  try {
    const { p, s } = await sessionIn(c, root);
    const { projectId } = p;
    await assert.rejects(phone(c, 'session.create', { projectId, mode: 'unattended' }), { code: 'MODE_NOT_ALLOWED' });
    await assert.rejects(phone(c, 'session.create', { projectId }), { code: 'INVALID_PARAMS' });
    for (const extra of [{ name: 'x' }, { model: 'cloud/big' }, { satId: 'hash' }]) {
      await assert.rejects(phone(c, 'session.create', { projectId, mode: 'manual', ...extra }), { code: 'INVALID_PARAMS' });
    }
    await assert.rejects(phone(c, 'chat.submit', { sessionId: s.sessionId, text: ' /approve abc' }), { code: 'COMMAND_NOT_ALLOWED' });
    await assert.rejects(phone(c, 'chat.submit', { sessionId: s.sessionId, text: 'hi', agent: 'hash' }), { code: 'INVALID_PARAMS' });
  } finally { c.shutdown(); }
});

test('unattended, archived and closed chats refuse a message from a phone', async () => {
  const { c, root } = setup();
  try {
    const { p, s } = await sessionIn(c, root);
    const send = () => phone(c, 'chat.submit', { sessionId: s.sessionId, text: 'hi' });
    await c.invoke('session.update', { sessionId: s.sessionId, archived: true });
    await assert.rejects(send(), { code: 'NOT_FOUND' });
    await c.invoke('session.update', { sessionId: s.sessionId, archived: false });
    await c.invoke('project.close', { projectId: p.projectId }, 'ui:1');
    await assert.rejects(send(), { code: 'NOT_FOUND' });
    assert.deepEqual(await c.invoke('run.list'), []);
  } finally { c.shutdown(); }
});

test('a chat switched to unattended while a message is being prepared is read-only', async () => {
  let hold = false, release;
  const { c, root } = setup({
    config: { ...config, mcp: { kaleido: { command: '/bin/false', env: { RLN_NODE_URL: 'http://127.0.0.1:3001' } } } },
    rgbFetch: async () => {
      if (hold) await new Promise(resolve => { release = resolve; });
      return { ok: true, json: async () => ({ network: 'Regtest', height: 1 }) };
    },
    rgbMcpTools: async () => ({ tools: [], servers: [{ name: 'kaleido', ok: true }] }),
  });
  try {
    gitProject(root);
    const { s } = await sessionIn(c, root);
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: '/profile rgb' }, 'ui:1');
    hold = true;
    const sent = phone(c, 'chat.submit', { sessionId: s.sessionId, text: 'pay' });
    await until(() => release);
    await c.invoke('mode.set', { sessionId: s.sessionId, mode: 'unattended' }, 'ui:1');
    release();
    await assert.rejects(sent, { code: 'CHAT_READ_ONLY' });
    assert.deepEqual(await c.invoke('run.list'), []);
  } finally { c.shutdown(); }
});
