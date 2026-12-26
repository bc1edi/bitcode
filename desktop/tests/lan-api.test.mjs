import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import Ajv from 'ajv';
import { setup as controllerSetup, until, config } from './helpers.mjs';
import { createDeviceApi } from '../core/lan-api.mjs';
import { createEventHub } from '../core/lan-events.mjs';
import { sessionsDir } from '../../src/session.mjs';

const load = name => JSON.parse(readFileSync(new URL(`../../tests/fixtures/mobile/${name}`, import.meta.url), 'utf8'));
const ajv = new Ajv({ strict: true }).addSchema(load('schema.json'), 'mobile');
const exchanges = load('exchanges.json');
const exampleBody = name => exchanges.find(e => e.name === name).request.body;
const assertMatches = (name, value) => {
  const validate = ajv.getSchema(`mobile#/definitions/${name}`);
  assert.ok(validate(value), `${name}: ${ajv.errorsText(validate.errors)}`);
};

// Stands in for lan-requests.mjs through its interface.
function memoryRequests() {
  const records = new Map();
  return {
    records,
    begin(deviceId, requestId, digest) {
      const key = `${deviceId}/${requestId}`, record = records.get(key);
      if (!record) { records.set(key, { digest }); return { state: 'new' }; }
      if (record.digest !== digest) return { state: 'reused' };
      return record.result ? { state: 'done', result: record.result } : { state: 'unknown' };
    },
    finish(deviceId, requestId, result) { records.get(`${deviceId}/${requestId}`).result = result; },
    abort(deviceId, requestId) { records.delete(`${deviceId}/${requestId}`); },
  };
}

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function setup(options) {
  const desktop = controllerSetup(options);
  const project = await desktop.c.invoke('project.open', { path: desktop.root });
  const hub = createEventHub({ controller: desktop.c });
  const requests = memoryRequests();
  const api = createDeviceApi({ controller: desktop.c, requests, hub });
  const call = (route, { params = {}, body, isActive = () => true, deviceId = 'd_1' } = {}) => {
    const [method, pattern] = route.split(' ');
    const requestPath = '/api/v1' + pattern.replace(/:(\w+)/g, (_, key) => params[key]);
    return api.call({ route, params, query: {}, body, deviceId, path: requestPath, isActive });
  };
  const create = (n = 1, extra) => call('POST /chats', { body: { ...exampleBody('create chat'), requestId: uuid(n), projectId: project.projectId }, ...extra });
  const send = (chatId, n, text = 'Run the tests', extra) => call('POST /chats/:chatId/messages', { params: { chatId }, body: { requestId: uuid(n), text }, ...extra });
  const close = () => { hub.dispose(); desktop.c.shutdown(); };
  return { ...desktop, api, hub, requests, project, call, create, send, close };
}

test('the routes answer with the shapes of the contract', async () => {
  const phone = await setup();
  try {
    const created = await phone.create();
    assert.equal(created.status, 201);
    assertMatches('CreateChatResponse', created.body);
    const { chatId } = created.body.chat;
    const sent = await phone.send(chatId, 2);
    assert.equal(sent.status, 202);
    assertMatches('SendMessageResponse', sent.body);
    await until(() => phone.workers.length);
    assertMatches('ProjectsResponse', (await phone.call('GET /projects')).body);
    assertMatches('ChatsResponse', (await phone.call('GET /chats')).body);
    const opened = (await phone.call('GET /chats/:chatId', { params: { chatId } })).body;
    assertMatches('ChatResponse', opened);
    assert.equal(opened.cursor, phone.hub.cursor());
    const stopping = await phone.call('POST /runs/:runId/cancel', { params: { runId: sent.body.runId }, body: {} });
    assert.deepEqual([stopping.status, stopping.body.state], [202, 'stopping']);
    assertMatches('CancelRunResponse', stopping.body);
    phone.workers[0].stop();
    const finished = await phone.call('POST /runs/:runId/cancel', { params: { runId: sent.body.runId }, body: {} });
    assert.deepEqual([finished.status, finished.body.state], [200, 'finished']);
    assert.equal(phone.api.hub, phone.hub);
  } finally { phone.close(); }
});

test('a repeated request runs once and returns the first result', async () => {
  const phone = await setup();
  try {
    const [first, twin] = await Promise.all([phone.create(), phone.create()]);
    assert.deepEqual([first.status, twin.status, twin.body.duplicate], [201, 200, true]);
    assert.equal(twin.body.chat.chatId, first.body.chat.chatId);
    const { chatId } = first.body.chat;
    const sent = await phone.send(chatId, 2);
    const again = await phone.send(chatId, 2);
    assert.deepEqual([again.status, again.body], [200, { ...sent.body, duplicate: true }]);
    assert.equal((await phone.c.invoke('run.list')).length, 1);
    await assert.rejects(phone.send(chatId, 2, 'another text'), { code: 'REQUEST_ID_REUSED' });
    await phone.c.invoke('session.delete', { sessionId: chatId }, 'ui:1').catch(() => {});
    const other = await phone.create(3);
    await phone.c.invoke('session.delete', { sessionId: other.body.chat.chatId }, 'ui:1');
    await assert.rejects(phone.create(3), { code: 'CHAT_NOT_FOUND' });
  } finally { phone.close(); }
});

test('expected refusals free the request id', async () => {
  const phone = await setup();
  try {
    const { chatId } = (await phone.create()).body.chat;
    await phone.send(chatId, 2);
    await assert.rejects(phone.send(chatId, 3), { code: 'CHAT_BUSY' });
    await assert.rejects(phone.send('missing', 4), { code: 'CHAT_NOT_FOUND' });
    await assert.rejects(phone.create(5, { isActive: () => false }), { code: 'TOKEN_INVALID' });
    await phone.c.invoke('mode.set', { sessionId: chatId, mode: 'manual' }, 'ui:1');
    assert.equal(phone.requests.records.size, 2);
    await assert.rejects(phone.call('POST /chats', { body: { requestId: uuid(6), projectId: 'p_0000000000000000', mode: 'manual', sat: null, model: null } }), { code: 'PROJECT_NOT_FOUND' });
    assert.equal(phone.requests.records.size, 2);
  } finally { phone.close(); }
});

test('a run that cannot start saves nothing', async () => {
  const phone = await setup({ sandbox: { available: false } });
  try {
    const { chatId } = (await phone.create()).body.chat;
    await assert.rejects(phone.send(chatId, 2), { code: 'RUN_UNAVAILABLE' });
    assert.deepEqual((await phone.call('GET /chats/:chatId', { params: { chatId } })).body.messages, []);
    assert.equal(phone.requests.records.size, 1);
  } finally { phone.close(); }
});

test('a failed save is internal and the retry has an unknown outcome', async () => {
  const phone = await setup();
  try {
    const { chatId } = (await phone.create()).body.chat;
    const sessionFile = path.join(sessionsDir(phone.root, { home: phone.home }), `${chatId}.json`);
    rmSync(sessionFile);
    mkdirSync(path.join(sessionFile, 'blocker'), { recursive: true });
    await assert.rejects(phone.send(chatId, 2), { code: 'INTERNAL', message: 'The message could not be saved' });
    await assert.rejects(phone.send(chatId, 2), { code: 'OUTCOME_UNKNOWN' });
    assert.deepEqual(await phone.c.invoke('run.list'), []);
  } finally { phone.close(); }
});

test('fields outside the contract are refused before anything runs', async () => {
  const phone = await setup();
  try {
    const projectId = phone.project.projectId;
    const post = body => phone.call('POST /chats', { body });
    for (const { value } of load('invalid.json').filter(x => ['CreateChatRequest', 'SendMessageRequest'].includes(x.schema))) {
      const route = 'mode' in value ? () => post({ ...value, projectId }) : () => phone.call('POST /chats/:chatId/messages', { params: { chatId: 'x' }, body: value });
      await assert.rejects(route(), e => ['INVALID_REQUEST', 'MODE_NOT_ALLOWED'].includes(e.code));
    }
    await assert.rejects(phone.send('x', 2, '  /approve 123456'), { code: 'COMMAND_NOT_ALLOWED' });
    await assert.rejects(phone.send('x', 3, 'y'.repeat(32_769)), { code: 'INVALID_REQUEST' });
    await assert.rejects(phone.call('POST /runs/:runId/cancel', { params: { runId: 'x' }, body: {} }), { code: 'RUN_NOT_FOUND' });
    await assert.rejects(phone.call('POST /approvals', { body: {} }), { code: 'ROUTE_NOT_FOUND' });
    assert.equal(phone.requests.records.size, 0);
    assert.deepEqual(await phone.c.invoke('session.list', {}), []);
  } finally { phone.close(); }
});

test('a phone revoked while a run is being prepared does not start it', async () => {
  let hold = false, release, active = true;
  const phone = await setup({
    config: { ...config, mcp: { kaleido: { command: '/bin/false', env: { RLN_NODE_URL: 'http://127.0.0.1:3001' } } } },
    rgbFetch: async () => {
      if (hold) await new Promise(resolve => { release = resolve; });
      return { ok: true, json: async () => ({ network: 'Regtest', height: 1 }) };
    },
    rgbMcpTools: async () => ({ tools: [], servers: [{ name: 'kaleido', ok: true }] }),
  });
  try {
    const { chatId } = (await phone.create()).body.chat;
    await phone.c.invoke('chat.submit', { sessionId: chatId, text: '/profile rgb' }, 'ui:1');
    hold = true;
    const sent = phone.send(chatId, 2, 'pay', { isActive: () => active });
    await until(() => release);
    active = false;
    release();
    await assert.rejects(sent, { code: 'TOKEN_INVALID' });
    assert.deepEqual(await phone.c.invoke('run.list'), []);
    assert.equal(phone.requests.records.size, 1);
  } finally { phone.close(); }
});
