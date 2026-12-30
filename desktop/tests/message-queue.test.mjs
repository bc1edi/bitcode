import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMessageQueue, QUEUE_LIMITS } from '../core/message-queue.mjs';
import { atomicJSON, fail, loadJSON } from '../core/primitives.mjs';
import { createController } from '../core/controller.mjs';
import { config, setup, sessionIn, until } from './helpers.mjs';

const scratchFile = () => path.join(mkdtempSync(path.join(tmpdir(), 'bitcode-queue-')), 'message-queue.json');
const open = (file, extra = {}) => createMessageQueue({ file, atomicJSON, loadJSON, fail, ...extra });
const texts = queue => queue.snapshot('s').items.map(x => x.text);

test('items leave in the order they arrived, one at a time', () => {
  const events = [];
  const queue = open(scratchFile(), { emit: (channel, payload) => events.push([channel, payload.items.length]) });
  queue.enqueue('s', 'first'); queue.enqueue('s', 'second');
  const first = queue.takeNext('s');
  assert.equal(first.text, 'first');
  assert.equal(queue.takeNext('s'), null, 'one dispatch per chat');
  queue.requeue('s', first.id);
  assert.deepEqual(texts(queue), ['first', 'second']);
  queue.ack('s', queue.takeNext('s').id);
  assert.deepEqual(texts(queue), ['second']);
  assert.ok(events.length && events.every(([channel]) => channel === 'queue'));
});

test('commands, empty, oversized and surplus messages are refused', () => {
  const queue = open(scratchFile());
  for (const text of ['', '  ', '/approve abc', ' /plan x']) assert.throws(() => queue.enqueue('s', text), { code: 'INVALID_PARAMS' });
  assert.throws(() => queue.enqueue('s', 'x'.repeat(QUEUE_LIMITS.maxTextLength + 1)), { code: 'QUEUE_TEXT_TOO_LONG' });
  for (let i = 0; i < QUEUE_LIMITS.maxPerSession; i++) queue.enqueue('s', `m${i}`);
  assert.throws(() => queue.enqueue('s', 'one more'), { code: 'QUEUE_FULL' });
});

test('pause, resume and cancel, without withdrawing an item that is starting', () => {
  const queue = open(scratchFile());
  queue.enqueue('s', 'a'); queue.enqueue('s', 'b'); queue.enqueue('s', 'c');
  queue.pause('s');
  assert.equal(queue.takeNext('s'), null);
  queue.resume('s');
  const starting = queue.takeNext('s');
  assert.throws(() => queue.cancel('s', starting.id), { code: 'QUEUE_ITEM_STARTING' });
  queue.cancel('s', queue.snapshot('s').items[1].id);
  assert.deepEqual(texts(queue), ['a', 'c']);
  queue.cancel('s');
  assert.deepEqual(texts(queue), ['a']);
});

test('only a successful run lets the next item start', () => {
  for (const [outcome, reason] of [['cancelled', 'run_cancelled'], ['error', 'run_failed'], ['interrupted', 'interrupted']]) {
    const queue = open(scratchFile());
    queue.enqueue('s', 'next', { running: true });
    assert.equal(queue.runEnded('s', outcome), false);
    assert.equal(queue.snapshot('s').reason, reason);
  }
  const queue = open(scratchFile());
  queue.enqueue('s', 'next', { running: true });
  assert.equal(queue.runEnded('s', 'success'), true);
});

test('a restart keeps the queue and settles what was left open', () => {
  const file = scratchFile(), before = open(file);
  for (const chat of ['unsent', 'sent', 'running']) { before.enqueue(chat, 'one'); before.enqueue(chat, 'two'); }
  before.enqueue('held', 'one'); before.pause('held');
  before.takeNext('unsent');
  const sent = before.takeNext('sent');
  before.runStarted('running');

  const after = open(file);
  assert.deepEqual(after.recover((chat, id) => id === sent.id), ['unsent']);
  assert.deepEqual(after.snapshot('unsent').items.map(x => [x.text, x.status]), [['one', 'queued'], ['two', 'queued']]);
  assert.deepEqual(after.snapshot('sent').items.map(x => x.text), ['two'], 'a saved message is not sent again');
  assert.equal(after.snapshot('sent').reason, 'interrupted');
  assert.equal(after.snapshot('running').reason, 'interrupted');
  assert.equal(after.snapshot('held').reason, 'user');
});

test('a corrupt or foreign file is moved aside and never overwritten', () => {
  for (const content of ['{ not json', '{"version":9}']) {
    const file = scratchFile();
    writeFileSync(file, content);
    const queue = open(file);
    queue.enqueue('s', 'fresh');
    const copy = readdirSync(path.dirname(file)).find(name => name.includes('.corrupt-'));
    assert.equal(readFileSync(path.join(path.dirname(file), copy), 'utf8'), content);
    assert.deepEqual(texts(open(file)), ['fresh']);
  }
});

test('a failed write leaves the queue as it was', () => {
  let broken = false;
  const queue = open(scratchFile(), { atomicJSON: (...args) => { if (broken) throw new Error('disk full'); atomicJSON(...args); } });
  queue.enqueue('s', 'kept');
  broken = true;
  assert.throws(() => queue.enqueue('s', 'lost'), /disk full/);
  assert.deepEqual(texts(queue), ['kept']);
});

test('an item already sent or refused never stays in the starting state when the disk is full', () => {
  let broken = false;
  const file = scratchFile();
  const queue = open(file, { atomicJSON: (...args) => { if (broken) throw new Error('disk full'); atomicJSON(...args); } });
  queue.enqueue('s', 'a'); queue.enqueue('s', 'b');
  const refused = queue.takeNext('s');
  broken = true;
  queue.requeue('s', refused.id);
  queue.pause('s', 'start_failed');
  assert.equal(queue.isDispatching('s'), false);
  broken = false;
  queue.resume('s');
  const sent = queue.takeNext('s');
  broken = true;
  queue.ack('s', sent.id);
  assert.deepEqual(texts(queue), ['b']);
  broken = false;
  queue.pause('s');
  assert.deepEqual(texts(open(file)), ['b'], 'the next write saves what the failed one could not');
});

const pause = () => new Promise(resolve => setTimeout(resolve, 30));
const human = 'ui:1';
const userMessages = async (c, sessionId) => (await c.invoke('session.open', { sessionId })).messages.filter(m => m.role === 'user').map(m => m.content);
const queueOf = (c, sessionId) => c.invoke('queue.get', { sessionId }, human);
const finish = worker => { worker.onMessage({ type: 'done', answer: 'ok' }); };

async function busyChat(mode = 'assisted', extra = {}) {
  const env = setup(extra);
  const { s, p } = await sessionIn(env.c, env.root, mode);
  const sessionId = s.sessionId;
  await env.c.invoke('chat.submit', { sessionId, text: 'first' }, human);
  await until(() => env.workers.length);
  return { ...env, sessionId, projectId: p.projectId };
}
// A second Desktop on the same home, as after a restart.
function restart(home, extra = {}) {
  const workers = [];
  const spawnWorker = ({ onMessage, onExit }) => { const w = { onMessage, onExit, send() {}, stop() {} }; workers.push(w); return w; };
  const c = createController({ home, appDir: '/nonexistent', sandbox: { available: true }, spawnWorker, config, rgbHome: path.join(home, 'kaleido'), ...extra });
  return { c, workers };
}

test('queued messages start one after the other, and a new one joins the end', async () => {
  const { c, sessionId, workers } = await busyChat();
  try {
    await c.invoke('chat.enqueue', { sessionId, text: 'second' }, human);
    const direct = await c.invoke('chat.submit', { sessionId, text: 'third' }, human);
    assert.equal(direct.queued.items.length, 2);
    finish(workers[0]);
    await until(() => workers.length === 2);
    assert.deepEqual(await userMessages(c, sessionId), ['first', 'second']);
    finish(workers[1]);
    await until(() => workers.length === 3);
    assert.deepEqual(await userMessages(c, sessionId), ['first', 'second', 'third']);
    assert.deepEqual((await queueOf(c, sessionId)).items, []);
  } finally { c.shutdown(); }
});

test('a message queued on an idle chat starts at once', async () => {
  const { c, root, workers } = setup();
  try {
    const { s } = await sessionIn(c, root);
    await c.invoke('chat.enqueue', { sessionId: s.sessionId, text: 'go' }, human);
    await until(() => workers.length === 1);
    assert.deepEqual(await userMessages(c, s.sessionId), ['go']);
  } finally { c.shutdown(); }
});

test('nothing else starts in a chat while its queued message is starting', async () => {
  let release, holding = false, reached = false;
  const held = new Promise(resolve => { release = resolve; });
  const rgb = {
    config: { ...config, mcp: { kaleido: { command: '/bin/false', env: { RLN_NODE_URL: 'http://127.0.0.1:3001' } } } },
    rgbFetch: async () => {
      if (holding) { reached = true; await held; }
      return { ok: true, json: async () => ({ network: 'Regtest', height: 1 }) };
    },
    rgbMcpTools: async () => ({ tools: [], servers: [{ name: 'kaleido', ok: true }] }),
  };
  const { c, root, workers } = setup(rgb);
  try {
    const { s } = await sessionIn(c, root);
    const sessionId = s.sessionId;
    await c.invoke('chat.submit', { sessionId, text: '/profile rgb' }, human);
    await c.invoke('chat.submit', { sessionId, text: 'first' }, human);
    await until(() => workers.length);
    await c.invoke('chat.enqueue', { sessionId, text: 'queued' }, human);
    holding = true;
    finish(workers[0]);
    await until(() => reached);
    await assert.rejects(c.invoke('chat.submit', { sessionId, text: '/plan now' }, human), { code: 'BUSY' });
    release();
    await until(() => workers.length === 2);
    assert.deepEqual(await userMessages(c, sessionId), ['first', 'queued']);
  } finally { release(); c.shutdown(); }
});

test('a stopped run holds the queue until it is resumed', async () => {
  const { c, sessionId, workers, events } = await busyChat();
  try {
    await c.invoke('chat.enqueue', { sessionId, text: 'next' }, human);
    const [run] = await c.invoke('run.list');
    await c.invoke('run.cancel', { runId: run.runId }, human);
    workers[0].stop();
    await pause();
    assert.equal(workers.length, 1);
    assert.equal((await queueOf(c, sessionId)).reason, 'run_cancelled');
    assert.ok(events.some(([channel, payload]) => channel === 'queue' && payload.reason === 'run_cancelled'));
    await c.invoke('queue.resume', { sessionId }, human);
    await until(() => workers.length === 2);
  } finally { c.shutdown(); }
});

test('a queued message passes the same checks as a typed one', async () => {
  const { c, sessionId, workers } = await busyChat();
  try {
    await c.invoke('chat.enqueue', { sessionId, text: 'next' }, human);
    await c.invoke('session.update', { sessionId, model: 'cloud/big' });
    await c.invoke('settings.set', { key: 'localOnly', value: true }, human);
    finish(workers[0]);
    await pause();
    const queue = await queueOf(c, sessionId);
    assert.equal(workers.length, 1);
    assert.equal(queue.reason, 'start_failed');
    assert.equal(queue.error.code, 'LOCAL_ONLY');
    assert.deepEqual(queue.items.map(x => [x.text, x.status]), [['next', 'queued']]);
  } finally { c.shutdown(); }
});

test('only the person at the desk can see and drive the queue', async () => {
  const { c, sessionId } = await busyChat();
  try {
    for (const method of ['chat.enqueue', 'queue.get', 'queue.pause', 'queue.resume', 'queue.cancel']) {
      for (const origin of ['remote', 'attach', 'device', 'agent', undefined]) {
        await assert.rejects(c.invoke(method, { sessionId, text: 'x' }, origin), error => ['FORBIDDEN_ORIGIN', 'FORBIDDEN', 'METHOD_NOT_ALLOWED', 'NOT_FOUND'].includes(error.code), `${method} from ${origin}`);
      }
    }
    await assert.rejects(c.invoke('chat.submit', { sessionId, text: 'from the LAN' }, 'remote'), { code: 'BUSY' });
  } finally { c.shutdown(); }
});

test('after a restart the queue is still there, and a message cut short by a crash is not sent twice', async () => {
  const { c, home, sessionId } = await busyChat();
  await c.invoke('chat.enqueue', { sessionId, text: 'second' }, human);
  await c.invoke('chat.enqueue', { sessionId, text: 'third' }, human);
  c.shutdown();
  const second = restart(home);
  try {
    await pause();
    const held = await queueOf(second.c, sessionId);
    assert.equal(held.reason, 'interrupted');
    assert.deepEqual(held.items.map(x => x.text), ['second', 'third']);
    assert.equal(second.workers.length, 0);
  } finally { second.c.shutdown(); }

  // The crash hit between saving the message of 'second' and removing it from the queue.
  const queueFile = path.join(home, 'desktop', 'message-queue.json');
  const saved = JSON.parse(readFileSync(queueFile, 'utf8'));
  Object.assign(saved.chats[sessionId], { paused: false, reason: null });
  saved.chats[sessionId].items[0].status = 'dispatching';
  writeFileSync(queueFile, JSON.stringify(saved));
  const sessions = path.join(home, 'sessions');
  const transcript = readdirSync(sessions, { recursive: true }).map(name => path.join(sessions, name)).find(name => name.endsWith(`${sessionId}.json`));
  const chat = JSON.parse(readFileSync(transcript, 'utf8'));
  chat.messages.push({ role: 'user', content: 'second', queueId: saved.chats[sessionId].items[0].id });
  writeFileSync(transcript, JSON.stringify(chat));

  const third = restart(home);
  try {
    await pause();
    assert.deepEqual((await queueOf(third.c, sessionId)).items.map(x => x.text), ['third']);
    await third.c.invoke('queue.resume', { sessionId }, human);
    await until(() => third.workers.length === 1);
    assert.deepEqual(await userMessages(third.c, sessionId), ['first', 'second', 'third']);
  } finally { third.c.shutdown(); }
});

test('an unpaused queue starts by itself after a restart', async () => {
  const { c, root, home } = setup();
  const { s } = await sessionIn(c, root);
  c.shutdown();
  createMessageQueue({ file: path.join(home, 'desktop', 'message-queue.json'), atomicJSON, loadJSON, fail }).enqueue(s.sessionId, 'waiting since yesterday');
  const next = restart(home);
  try {
    await until(() => next.workers.length === 1);
    assert.deepEqual(await userMessages(next.c, s.sessionId), ['waiting since yesterday']);
    assert.deepEqual((await queueOf(next.c, s.sessionId)).items, []);
  } finally { next.c.shutdown(); }
});

test('a corrupt queue file does not stop Desktop from starting', async () => {
  const { c, home } = setup();
  c.shutdown();
  writeFileSync(path.join(home, 'desktop', 'message-queue.json'), '{ broken');
  const next = restart(home);
  try { assert.deepEqual(await next.c.invoke('run.list'), []); }
  finally { next.c.shutdown(); }
});

test('archiving holds the queue of a chat and deleting removes it', async () => {
  const { c, sessionId, workers, home } = await busyChat();
  try {
    await c.invoke('chat.enqueue', { sessionId, text: 'next' }, human);
    await c.invoke('session.update', { sessionId, archived: true });
    assert.equal((await queueOf(c, sessionId)).reason, 'archived');
    finish(workers[0]);
    await pause();
    assert.equal(workers.length, 1);
    await c.invoke('session.delete', { sessionId }, human);
    assert.deepEqual(JSON.parse(readFileSync(path.join(home, 'desktop', 'message-queue.json'), 'utf8')).chats, {});
  } finally { c.shutdown(); }
});
