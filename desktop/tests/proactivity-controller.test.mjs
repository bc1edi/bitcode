// The alerts through the real controller, with a fake RGB node and a finance store in a temporary home.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createController } from '../core/controller.mjs';
import { readProactivity } from '../core/proactivity.mjs';
import { openFinanceStore, proposalId } from '../../src/finance/store.mjs';
import { config, sessionIn, setup, until } from './helpers.mjs';

const MINUTE = 60_000, HOUR = 60 * MINUTE, NOW = Date.UTC(2026, 11, 29, 12);
const NODE = 'http://127.0.0.1:3001', TICK = 30_000;
const DEFAULTS = readProactivity(undefined);
const idsOf = list => list.map(({ id }) => id);

function isolateFinance(t) {
  const previous = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = mkdtempSync(path.join(tmpdir(), 'bitcode-finance-'));
  t.after(() => { if (previous === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previous; });
}

const reserve = () => ({ utxo: { outpoint: 'a:0', btc_amount: 32_000, colorable: true, exists: true }, rgb_allocations: [], pending_blinded: 0 });
function fakeNode() {
  const node = { transfers: [], unspents: [reserve(), reserve()], isLocked: false, calls: [] };
  node.fetch = async url => {
    const route = new URL(url).pathname;
    node.calls.push(route);
    if (node.isLocked) return Response.json({ error: 'locked', name: 'LockedNode' }, { status: 403 });
    const answer = { '/networkinfo': { network: 'SignetCustom', height: 10 }, '/listtransfers': { transfers: node.transfers }, '/listunspents': { unspents: node.unspents } }[route];
    return answer ? Response.json(answer) : Response.json({}, { status: 404 });
  };
  return node;
}

const nodeConfig = { ...config, mcp: { kaleido: { command: '/bin/false', env: { RLN_NODE_URL: NODE } } } };
function open(t, options = {}) {
  isolateFinance(t);
  mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => mock.timers.reset());
  const node = fakeNode(), clock = { now: NOW }, modelCalls = [];
  const desktop = setup({ config: nodeConfig, rgbFetch: node.fetch, now: () => clock.now, callModelImpl: async () => { modelCalls.push(1); return { text: '' }; }, ...options });
  t.after(() => desktop.c.shutdown());
  const ui = (method, params) => desktop.c.invoke(method, params, 'ui:1');
  return { ...desktop, node, clock, modelCalls, ui, sent: () => desktop.events.filter(([channel]) => channel === 'proactivity').map(([, payload]) => payload), alertIds: async () => idsOf((await ui('proactivity.get')).alerts) };
}

async function readNodeAgain({ node }, times = 1) {
  const reads = () => node.calls.filter(route => route === '/networkinfo').length;
  const before = reads();
  mock.timers.tick(TICK * 10 * times);
  await until(() => reads() > before);
  for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve));
}

function addProposal(home, clock, fields = {}) {
  const draft = { version: 2, rail: 'bitcoin', status: 'prepared', network: 'signet', amountSats: '1000', createdAt: new Date(clock.now).toISOString(), expiresAt: new Date(clock.now + 15 * MINUTE).toISOString(), ...fields };
  const proposal = { ...draft, id: proposalId(draft) };
  openFinanceStore(path.join(home, 'desktop')).update(state => { state.proposals.push(proposal); });
  return proposal;
}

test('the wallet alerts come from the node and the proposals of this computer, without a model', async t => {
  const desktop = open(t), { node, home, clock } = desktop;
  node.transfers = [{ idx: 1, kind: 'ReceiveBlind', status: 'WaitingCounterparty', txid: null, recipient_id: 'utxob:a', expiration_timestamp: (NOW + HOUR) / 1000 }];
  node.unspents = [reserve()];
  const proposal = addProposal(home, clock);
  await readNodeAgain(desktop);
  assert.deepEqual(await desktop.alertIds(), [`proposal:${proposal.id}`, 'invoice:utxob:a', 'reserve:node']);
  assert.deepEqual([...new Set(node.calls)], ['/networkinfo', '/listtransfers', '/listunspents']);
  assert.equal(desktop.modelCalls.length + desktop.workers.length, 0);

  const count = desktop.sent().length;
  mock.timers.tick(TICK * 3);
  assert.equal(desktop.sent().length, count);
  clock.now += 16 * MINUTE;
  assert.deepEqual(await desktop.alertIds(), ['invoice:utxob:a', 'reserve:node']);
});

test('a closed alert stays closed after a restart and is not announced again', async t => {
  const desktop = open(t), { node, ui, home, clock } = desktop;
  node.unspents = [];
  await readNodeAgain(desktop);
  const proposal = addProposal(home, clock);
  assert.deepEqual(await desktop.alertIds(), [`proposal:${proposal.id}`, 'reserve:node']);
  await ui('proactivity.dismiss', { id: 'reserve:node', level: 2 });
  desktop.c.shutdown();

  const events = [];
  const again = createController({ home, appDir: '/nonexistent', config: nodeConfig, rgbFetch: node.fetch, now: () => clock.now, rgbHome: path.join(home, 'kaleido'), emit: (...event) => events.push(event) });
  t.after(() => again.shutdown());
  await readNodeAgain(desktop);
  assert.deepEqual(idsOf((await again.invoke('proactivity.get', {}, 'ui:1')).alerts), [`proposal:${proposal.id}`]);
  assert.deepEqual(events.filter(([channel]) => channel === 'proactivity').flatMap(([, { fresh }]) => fresh), []);
});

test('a locked node hides its alerts and keeps what the user closed', async t => {
  const desktop = open(t), { node, ui } = desktop;
  node.unspents = [];
  await readNodeAgain(desktop);
  const lockAndUnlock = async () => {
    node.isLocked = true;
    await readNodeAgain(desktop);
    assert.deepEqual(await desktop.alertIds(), []);
    node.isLocked = false;
    await readNodeAgain(desktop);
  };
  await lockAndUnlock();
  assert.deepEqual(await desktop.alertIds(), ['reserve:node']);
  assert.equal(desktop.sent().flatMap(({ fresh }) => fresh).length, 1);
  await ui('proactivity.dismiss', { id: 'reserve:node', level: 2 });
  await lockAndUnlock();
  assert.deepEqual(await desktop.alertIds(), []);
});

test('a node on a production network and a missing node are never asked for lists', async t => {
  const calls = [];
  const desktop = open(t, { rgbFetch: async url => { calls.push(new URL(url).pathname); return Response.json({ network: 'Mainnet', height: 1 }); } });
  mock.timers.tick(TICK);
  await until(() => calls.length);
  assert.deepEqual(await desktop.alertIds(), []);
  assert.deepEqual(calls, ['/networkinfo']);
  const without = setup({ rgbFetch: async () => assert.fail('no node is configured') });
  t.after(() => without.c.shutdown());
  mock.timers.tick(TICK);
  assert.deepEqual((await without.c.invoke('proactivity.get', {}, 'ui:1')).alerts, []);
});

test('a pause clears every alert at once, stops the reads and is saved', async t => {
  const desktop = open(t), { node, ui, home } = desktop;
  node.unspents = [];
  await readNodeAgain(desktop);
  assert.deepEqual(await desktop.alertIds(), ['reserve:node']);
  const calls = node.calls.length;
  await ui('proactivity.set', { paused: true });
  assert.deepEqual(desktop.sent().at(-1).alerts, []);
  mock.timers.tick(TICK * 20);
  assert.equal(node.calls.length, calls);
  assert.equal(JSON.parse(readFileSync(path.join(home, 'desktop', 'settings.json'), 'utf8')).proactivity.paused, true);
  await ui('settings.set', { key: 'lang', value: 'it' });
  assert.equal(JSON.parse(readFileSync(path.join(home, 'desktop', 'settings.json'), 'utf8')).proactivity.paused, true);
  await ui('proactivity.set', { paused: false });
  await until(() => desktop.sent().at(-1).alerts.length);
});

test('only a person at the computer changes or closes alerts', async t => {
  const { c, ui } = open(t);
  for (const origin of [undefined, 'remote', 'attach', 'device', 'worker']) {
    for (const [method, params] of [['proactivity.set', { paused: true }], ['proactivity.dismiss', { id: 'reserve:node', level: 2 }]]) {
      await assert.rejects(c.invoke(method, params, origin), undefined, `${origin} ${method}`);
    }
  }
  assert.equal((await ui('proactivity.get')).settings.paused, false);
  await assert.rejects(ui('proactivity.set', { alerts: { all: true } }), { code: 'INVALID_PARAMS' });
  await assert.rejects(ui('proactivity.dismiss', { id: 'reserve:node' }), { code: 'INVALID_PARAMS' });
});

test('damaged settings and marks fall back to the defaults', async t => {
  isolateFinance(t);
  const home = mkdtempSync(path.join(tmpdir(), 'bitcode-home-')), dir = path.join(home, 'desktop');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ proactivity: { followups: { hash: 'on' } } }));
  writeFileSync(path.join(dir, 'proactivity.json'), '{');
  const c = createController({ home, appDir: '/nonexistent', config, rgbHome: path.join(home, 'kaleido') });
  t.after(() => c.shutdown());
  assert.deepEqual((await c.invoke('proactivity.get', {}, 'ui:1')), { settings: DEFAULTS, alerts: [] });
});

const finishRun = async (desktop, sessionId, items) => {
  await desktop.ui('chat.submit', { sessionId, text: 'go' });
  await until(() => desktop.workers.length > desktop.finished);
  const worker = desktop.workers[desktop.finished++];
  await worker.request('todo.update', { items });
  worker.onMessage({ type: 'done', answer: 'ok' });
  await until(() => desktop.c.activeRuns().length === 0);
};

test('a chat with open items is offered only for a Sat the user turned on, and nothing starts by itself', async t => {
  const desktop = Object.assign(open(t), { finished: 0 }), { c, ui, root } = desktop;
  const { s } = await sessionIn(c, root);
  await ui('session.update', { sessionId: s.sessionId, satId: 'hash' });
  const open2 = [{ text: 'one', done: true }, { text: 'two', done: false }, { text: 'three', done: false }];
  await finishRun(desktop, s.sessionId, open2);
  assert.deepEqual(await desktop.alertIds(), []);
  await ui('proactivity.set', { followups: { node: true } });
  assert.deepEqual(await desktop.alertIds(), []);
  await ui('proactivity.set', { followups: { hash: true } });
  const [alert] = (await ui('proactivity.get')).alerts;
  assert.equal(alert.id, `followup:${s.sessionId}`);
  assert.deepEqual([alert.satId, alert.openItems, alert.sessionId], ['hash', 2, s.sessionId]);

  await ui('proactivity.dismiss', alert);
  mock.timers.tick(TICK * 40);
  assert.deepEqual(await desktop.alertIds(), []);
  assert.equal(desktop.workers.length, 1);

  await finishRun(desktop, s.sessionId, open2);
  assert.deepEqual(await desktop.alertIds(), [alert.id]);
  await finishRun(desktop, s.sessionId, open2.map(item => ({ ...item, done: true })));
  assert.deepEqual(await desktop.alertIds(), []);
  await finishRun(desktop, s.sessionId, open2);
  await ui('session.delete', { sessionId: s.sessionId });
  assert.deepEqual(desktop.sent().at(-1).alerts, []);
});
