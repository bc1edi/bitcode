// Shared channels in the controller: one owner per turn, hand-offs, capped delegations and nothing left behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessionsDir } from '../../src/session.mjs';
import { probeSandbox, spawnWorker } from '../core/sandbox.mjs';
import { setup, sessionIn, until } from './helpers.mjs';

const UI = 'ui:1', PHONE = 'device';
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const sandbox = probeSandbox();
const needsWorker = { skip: !sandbox.available || !existsSync(path.join(dist, 'worker.mjs')) ? 'needs bwrap and npm run build' : false, timeout: 30_000 };

async function channel(mode = 'manual', options) {
  const env = setup(options), { c, root, workers } = env;
  const { p } = await sessionIn(c, root);
  const { sessionId } = await c.invoke('session.create', { projectId: p.projectId, mode, shared: true }, UI);
  const started = () => workers.map(w => w.sent.find(m => m.type === 'start'));
  const send = async text => {
    const count = workers.length, answer = await c.invoke('chat.submit', { sessionId, text }, UI);
    await until(() => workers.length > count);
    return { answer, worker: workers.at(-1), start: started().at(-1) };
  };
  const finish = worker => worker.onMessage({ type: 'done', answer: 'ok' });
  const open = () => c.invoke('session.open', { sessionId }, UI);
  return { ...env, p, sessionId, send, finish, open, started };
}
const ask = (worker, command = 'touch a') => worker.request('mutation.acquire', { tool: 'bash', args: { command } });
const approvals = c => c.invoke('approval.list', {});

test('a normal chat ignores Sat names and has no channel requests', async () => {
  const { c, root, workers } = setup();
  try {
    const { s } = await sessionIn(c, root);
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: '@hash check' }, UI);
    await until(() => workers.length);
    const start = workers[0].sent.find(m => m.type === 'start');
    assert.deepEqual([start.agent, start.shared, start.messages], ['', false, [{ role: 'user', content: '@hash check' }]]);
    assert.doesNotMatch(start.systemExtra, /Shared chat/);
    const opened = await c.invoke('session.open', { sessionId: s.sessionId });
    assert.deepEqual([opened.satId, opened.shared, 'sat' in opened.messages[0]], ['', false, false]);
    assert.match((await workers[0].request('delegation.begin', { agent: 'hash' })).error, /FORBIDDEN/);
    await assert.rejects(c.invoke('session.reassign', { sessionId: s.sessionId, satId: 'hash' }, UI), { code: 'INVALID_PARAMS' });
    await assert.rejects(c.invoke('session.update', { sessionId: s.sessionId, satId: 'hash' }, UI), { code: 'BUSY' });
  } finally { c.shutdown(); }
});

test('the Sat named by the user owns this turn and the following ones', async () => {
  const { c, root, events, send, finish, open } = await channel();
  try {
    assert.deepEqual([(await open()).satId, (await open()).shared], ['merkle', true]);
    const first = await send('look around');
    assert.deepEqual([first.start.agent, first.start.shared], ['merkle', true]);
    assert.match(first.start.systemExtra, /Merkle owns this turn/);
    finish(first.worker);
    const second = await send('@hash check it');
    assert.equal(second.start.agent, 'hash');
    assert.ok(events.some(([ch, e]) => ch === 'session' && e.type === 'updated' && e.data.satId === 'hash'));
    second.worker.onMessage({ type: 'checkpoint', messages: [...second.start.messages, { role: 'assistant', content: 'ask @script now', toolCalls: [] }] });
    finish(second.worker);
    writeFileSync(path.join(root, 'node'), 'a file');
    for (const text of ['go on', 'open @script.js', 'read @node', '`@merkle`']) {
      const { start, worker } = await send(text);
      assert.equal(start.agent, 'hash', text);
      finish(worker);
    }
    const plan = await send('/plan @script add a test');
    assert.deepEqual([plan.start.agent, plan.start.readOnly], ['script', true]);
    assert.deepEqual((await open()).messages.filter(m => m.role === 'user').map(m => m.sat), ['merkle', 'hash', 'hash', 'hash', 'hash', 'hash', 'script']);
  } finally { c.shutdown(); }
});

test('a saved plan that names a Sat does not hand the turn over', async () => {
  const { c, send, finish } = await channel();
  try {
    const plan = await send('/plan do it');
    plan.worker.onMessage({ type: 'done', answer: 'First, @script writes the code.' });
    const build = await send('/build');
    assert.match(build.start.messages.at(-1).content, /@script writes/);
    assert.equal(build.start.agent, 'merkle');
    finish(build.worker);
  } finally { c.shutdown(); }
});

test('Reassign during a run closes its approvals and delegations, and the next turn has the new owner', async () => {
  const { c, events, sessionId, send, open } = await channel();
  try {
    const { answer, worker } = await send('work');
    assert.ok((await worker.request('delegation.begin', { agent: 'script' })).result);
    ask(worker);
    await until(() => events.some(([ch, a]) => ch === 'approval' && a.status === 'pending'));
    const [pending] = await approvals(c);
    await c.invoke('chat.enqueue', { sessionId, text: 'later' }, UI);

    await assert.rejects(c.invoke('session.reassign', { sessionId, satId: 'hash' }), { code: 'FORBIDDEN_ORIGIN' });
    assert.equal((await c.invoke('session.reassign', { sessionId, satId: 'hash' }, UI)).satId, 'hash');
    assert.deepEqual(await approvals(c), []);
    assert.equal(events.filter(([ch, a]) => ch === 'approval' && a.id === pending.id).at(-1)[1].status, 'cancelled');
    await assert.rejects(c.invoke('approval.resolve', { requestId: pending.id, digest: pending.digest, sessionId, decision: 'approve' }, UI), { code: 'APPROVAL_CONSUMED' });
    assert.ok(worker.sent.some(m => m.type === 'cancel'));
    assert.match((await ask(worker, 'touch late')).error, /CANCELLED/);
    assert.match((await worker.request('delegation.begin', { agent: 'node' })).error, /CANCELLED/);
    assert.match((await worker.request('model.request', { agent: 'script', messages: [], tools: [] })).error, /FORBIDDEN/);
    assert.deepEqual(await approvals(c), []);

    worker.onMessage({ type: 'failure', message: 'Cancelled' });
    assert.equal((await c.invoke('run.list')).find(r => r.runId === answer.run.runId).state, 'cancelled');
    const queue = await c.invoke('queue.get', { sessionId }, UI);
    assert.deepEqual([queue.paused, queue.reason, queue.items.length], [true, 'run_cancelled', 1]);
    await c.invoke('queue.cancel', { sessionId, itemId: queue.items[0].id }, UI);
    assert.equal((await send('go on')).start.agent, 'hash');
    assert.equal((await open()).satId, 'hash');
  } finally { c.shutdown(); }
});

test('the controller refuses the third delegation of a turn and a Sat that is not speaking', async () => {
  const { c, send, finish } = await channel('assisted', { callModelImpl: async () => ({ text: 'fine' }) });
  try {
    const { worker } = await send('work');
    const model = agent => worker.request('model.request', { agent, messages: [], tools: [] });
    const delegate = async (agent, reply) => {
      const { result } = await worker.request('delegation.begin', { agent });
      assert.equal((await model(agent)).result.text, 'fine');
      assert.match((await model('merkle')).error, /FORBIDDEN/);
      return (await worker.request('delegation.end', { ...result, reply })).result;
    };
    assert.match((await model('hash')).error, /FORBIDDEN/);
    assert.deepEqual(await delegate('hash', 'All good'), { note: null });
    assert.deepEqual(await delegate('hash', 'All good '), { note: 'Hash returned the same reply as before.' });
    assert.match((await worker.request('delegation.begin', { agent: 'script' })).error, /DELEGATION_CAP_REACHED/);
    assert.match((await model('script')).error, /FORBIDDEN/);
    assert.equal((await model('merkle')).result.text, 'fine');
    finish(worker);
    const next = await send('again');
    assert.ok((await next.worker.request('delegation.begin', { agent: 'script' })).result);
  } finally { c.shutdown(); }
});

test('naming another Sat during a run ends that turn with its approvals and starts the next one', async () => {
  const { c, sessionId, send, open, started, workers } = await channel();
  try {
    const { worker } = await send('work');
    ask(worker);
    await until(async () => (await approvals(c)).length === 1);
    await c.invoke('chat.enqueue', { sessionId, text: '@hash stop and check' }, UI);
    assert.equal((await open()).satId, 'hash');
    assert.deepEqual(await approvals(c), []);
    worker.onMessage({ type: 'failure', message: 'Cancelled' });
    await until(() => workers.length === 2);
    assert.equal(started()[1].agent, 'hash');
  } finally { c.shutdown(); }
});

test('a message sent after Reassign starts by itself, before the old run has ended', async () => {
  const { c, sessionId, send, started, workers } = await channel();
  try {
    const { worker } = await send('work');
    await c.invoke('session.reassign', { sessionId, satId: 'hash' }, UI);
    await c.invoke('chat.enqueue', { sessionId, text: 'go on' }, UI);
    worker.onMessage({ type: 'failure', message: 'Cancelled' });
    await until(() => workers.length === 2);
    assert.equal(started()[1].agent, 'hash');
  } finally { c.shutdown(); }
});

test('a message behind others names the next owner when it starts, not before', async () => {
  const { c, sessionId, send, open, started, workers } = await channel();
  try {
    const { worker } = await send('work');
    await c.invoke('chat.enqueue', { sessionId, text: 'then this' }, UI);
    await c.invoke('chat.enqueue', { sessionId, text: '@node look at the mempool' }, UI);
    assert.equal((await open()).satId, 'merkle');
    worker.onMessage({ type: 'done', answer: 'ok' });
    await until(() => workers.length === 2);
    assert.equal(started()[1].agent, 'merkle');
    workers[1].onMessage({ type: 'done', answer: 'ok' });
    await until(() => workers.length === 3);
    assert.equal(started()[2].agent, 'node');
    assert.equal((await open()).satId, 'node');
  } finally { c.shutdown(); }
});

test('a linked phone sees the owner, names one and reassigns a running turn', async () => {
  const { c, sessionId, started, workers } = await channel();
  const phone = (method, params) => c.invoke(method, params, PHONE);
  try {
    assert.deepEqual([c.deviceRead({ chatId: sessionId }).sat, c.deviceRead({ chatId: sessionId }).shared], ['merkle', true]);
    await phone('chat.submit', { sessionId, text: '@script fix it' });
    await until(() => workers.length === 1);
    assert.equal(started()[0].agent, 'script');
    ask(workers[0]);
    await until(() => c.pending().length);
    await phone('session.update', { sessionId, satId: 'hash', model: null });
    const chat = c.deviceRead({ chatId: sessionId });
    assert.deepEqual([chat.sat, chat.pending], ['hash', []]);
    await assert.rejects(phone('session.update', { sessionId, satId: '', model: null }), { code: 'SAT_NOT_ALLOWED' });
    await assert.rejects(phone('session.update', { sessionId, satId: 'hash', model: null }), { code: 'BUSY' });
    await assert.rejects(phone('session.reassign', { sessionId, satId: 'node' }), { code: 'FORBIDDEN_ORIGIN' });
    await assert.rejects(phone('session.update', { sessionId, satId: 'hash', model: null, shared: false }), { code: 'INVALID_PARAMS' });
  } finally { c.shutdown(); }
});

test('archiving a shared chat ends its turn and its approvals', async () => {
  const { c, sessionId, send } = await channel();
  try {
    const { worker } = await send('work');
    ask(worker);
    await until(() => c.pending().length);
    await c.invoke('session.update', { sessionId, archived: true }, UI);
    assert.deepEqual(c.pending(), []);
    worker.onMessage({ type: 'failure', message: 'Cancelled' });
    assert.equal((await c.invoke('run.list'))[0].state, 'cancelled');
    await c.invoke('session.delete', { sessionId }, UI);
  } finally { c.shutdown(); }
});

test('sharing is chosen by the user, saved, and never leaves a chat without an owner', async () => {
  const { c, home, root } = setup();
  try {
    const { s: { sessionId } } = await sessionIn(c, root);
    const update = change => c.invoke('session.update', { sessionId, ...change }, UI);
    const saved = () => JSON.parse(readFileSync(path.join(home, 'desktop', 'sessions.json'), 'utf8'))[sessionId];
    assert.equal((await update({ shared: true })).satId, 'merkle');
    assert.deepEqual([saved().shared, saved().satId], [true, 'merkle']);
    await assert.rejects(update({ satId: '' }), { code: 'SAT_NOT_ALLOWED' });
    await assert.rejects(update({ shared: 'yes' }), { code: 'INVALID_PARAMS' });
    assert.equal((await update({ satId: 'node' })).shared, true);
    assert.deepEqual(await update({ shared: false, satId: '' }).then(m => [m.shared, m.satId]), [false, '']);
  } finally { c.shutdown(); }
});

test('a message that cannot be saved keeps the previous owner', async () => {
  const { c, home, root, sessionId, open } = await channel();
  try {
    const saved = path.join(sessionsDir(root, { home }), `${sessionId}.json`);
    rmSync(saved);
    mkdirSync(path.join(saved, 'blocker'), { recursive: true });
    await assert.rejects(c.invoke('chat.submit', { sessionId, text: '@hash check' }, UI));
    assert.equal((await open()).satId, 'merkle');
  } finally { c.shutdown(); }
});

test('the real worker reports a repeated reply and the refused third delegation to Merkle', needsWorker, async () => {
  const toolResults = [];
  let step = 0;
  const { c, root, events } = setup({
    appDir: dist, sandbox, spawnWorker: options => spawnWorker({ ...options, runtime: process.execPath }),
    callModelImpl: async ({ system, messages }) => {
      if (system.includes('Sat Identity: Hash')) return { text: 'Nothing to report' };
      toolResults.splice(0, Infinity, ...messages.filter(m => m.role === 'tool').map(m => m.content));
      return ++step <= 3 ? { toolCalls: [{ id: `d${step}`, name: 'sat_delegate', args: { agent: 'hash', prompt: `check ${step}` } }] } : { text: 'end' };
    },
  });
  try {
    const { p } = await sessionIn(c, root);
    const { sessionId } = await c.invoke('session.create', { projectId: p.projectId, shared: true }, UI);
    const { run } = await c.invoke('chat.submit', { sessionId, text: 'check' }, UI);
    const ended = () => events.findLast(([ch, r]) => ch === 'run' && r.runId === run.runId && r.endedAt);
    await until(ended, 15_000);
    assert.equal(ended()[1].state, 'success');
    assert.deepEqual(toolResults.slice(0, 2), ['Nothing to report', 'Hash returned the same reply as before.']);
    assert.match(toolResults[2], /DELEGATION_CAP_REACHED/);
  } finally { c.shutdown(); }
});
