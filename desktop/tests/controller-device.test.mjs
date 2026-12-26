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
    const meta = await phone(c, 'session.create', { projectId: p.projectId, mode: 'manual', satId: '', model: null });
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
      'session.open', 'session.list', 'session.delete', 'run.start', 'project.open', 'policy.propose']) {
      await assert.rejects(phone(c, method, { sessionId: s.sessionId }), e => ['FORBIDDEN_ORIGIN', 'NOT_FOUND'].includes(e.code), method);
    }
  } finally { c.shutdown(); }
});

test('a phone cannot choose more than the protocol allows', async () => {
  const { c, root } = setup();
  try {
    const { p, s } = await sessionIn(c, root);
    const { projectId } = p;
    await assert.rejects(phone(c, 'session.create', { projectId, mode: 'unattended', satId: '', model: null }), { code: 'MODE_NOT_ALLOWED' });
    await assert.rejects(phone(c, 'session.create', { projectId }), { code: 'INVALID_PARAMS' });
    const choice = { satId: '', model: null };
    for (const extra of [{ name: 'x' }, { satId: 'satoshi' }, { profile: 'rgb' }]) {
      await assert.rejects(phone(c, 'session.create', { projectId, mode: 'manual', ...choice, ...extra }), { code: 'INVALID_PARAMS' });
    }
    for (const extra of [{ name: 'x' }, { archived: true }, { satModels: {} }, { goal: 'x' }]) {
      await assert.rejects(phone(c, 'session.update', { sessionId: s.sessionId, ...choice, ...extra }), { code: 'INVALID_PARAMS' });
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

test('a phone gets the models of this computer and those of the cloud whose key is saved', async () => {
  const saved = config.providers, noKey = { api: 'openai', baseURL: 'https://nokey.example/v1', defaultModel: 'x' }, otherComputer = { api: 'openai', baseURL: 'http://192.168.1.50:11434/v1', local: true, defaultModel: 'x' };
  const asked = [];
  const modelsFetch = async url => { asked.push(new URL(url).hostname); return { ok: true, json: async () => ({ data: [{ id: 'big' }, { id: 'small' }] }) }; };
  const { c, root } = setup({ modelsFetch, config: { ...config, providers: { ...saved, nokey: noKey, lan: otherComputer } }, secrets: { get: name => (name === 'groq' ? 'sk-ring' : undefined) } });
  try {
    const { p, s } = await sessionIn(c, root);
    const choose = model => phone(c, 'session.update', { sessionId: s.sessionId, satId: '', model });
    const listed = await phone(c, 'models.available', {});
    const providers = [...new Set(listed.models.filter(({ place }) => place === 'cloud').map(({ id }) => id.split('/')[0]))];
    assert.deepEqual(providers.sort(), ['cloud', 'groq']);
    assert.ok(!asked.includes('nokey.example') && !asked.includes('openrouter.ai'), 'providers without a key are not asked');
    assert.ok(listed.models.every(model => Object.keys(model).join() === 'id,place'));
    await assert.rejects(phone(c, 'models.available', { refresh: true }), { code: 'INVALID_PARAMS' });
    for (const model of ['nokey/x', 'lan/x', 'missing/x', 'big', 3]) await assert.rejects(choose(model), { code: 'MODEL_NOT_ALLOWED' }, String(model));
    assert.equal((await choose('groq/small')).model, 'groq/small');

    await c.invoke('settings.set', { key: 'localOnly', value: true }, 'ui:1');
    assert.ok((await phone(c, 'models.available', {})).models.every(({ place }) => place === 'computer'));
    await assert.rejects(choose('cloud/big'), { code: 'MODEL_NOT_ALLOWED' });
    await assert.rejects(phone(c, 'session.create', { projectId: p.projectId, mode: 'manual', satId: '', model: 'cloud/big' }), { code: 'MODEL_NOT_ALLOWED' });
    assert.equal((await choose('ollama/test')).model, 'ollama/test');
  } finally { c.shutdown(); }
});

test('the model chosen on a phone is the one the Sat uses, until Desktop chooses another', async () => {
  const called = [];
  const { c, root, workers } = setup({ callModelImpl: async ({ model }) => { called.push(model); return { text: 'ok', toolCalls: [] }; } });
  try {
    const { s } = await sessionIn(c, root), { sessionId } = s;
    const shown = () => c.deviceRead({ chatId: sessionId }).model;
    const used = async () => {
      const started = workers.length;
      await c.invoke('chat.submit', { sessionId, text: 'go' }, 'ui:1');
      await until(() => workers.length > started);
      const worker = workers.at(-1);
      await worker.request('model.request', { agent: 'hash', messages: [], tools: [] });
      worker.onMessage({ type: 'done', answer: 'ok' }); worker.stop();
      await until(() => !c.activeRuns().length);
      return called.at(-1);
    };
    // From a cloud model to another no confirmation is needed on the computer.
    await c.invoke('settings.set', { key: 'model', value: 'cloud/first' }, 'ui:1');
    await c.invoke('settings.set', { key: 'satModels', value: { hash: 'cloud/big' } }, 'ui:1');
    await phone(c, 'session.update', { sessionId, satId: 'hash', model: null });
    assert.equal(shown(), null);
    assert.equal(await used(), 'big');
    await phone(c, 'session.update', { sessionId, satId: 'hash', model: 'cloud/small' });
    assert.equal(shown(), 'cloud/small');
    assert.equal(await used(), 'small');
    await c.invoke('chat.submit', { sessionId, text: '/model cloud/other' }, 'ui:1');
    assert.equal(shown(), 'cloud/other', 'the last choice wins over the settings too');
    assert.equal(await used(), 'other');
  } finally { c.shutdown(); }
});

test('Sat and model cannot be changed from a phone in unattended or archived chats', async () => {
  const { c, root } = setup();
  gitProject(root);
  try {
    const { s } = await sessionIn(c, root), { sessionId } = s;
    const choose = satId => phone(c, 'session.update', { sessionId, satId, model: null });
    await c.invoke('mode.set', { sessionId, mode: 'unattended' }, 'ui:1');
    await assert.rejects(choose('hash'), { code: 'CHAT_READ_ONLY' });
    await c.invoke('mode.set', { sessionId, mode: 'manual' }, 'ui:1');
    await c.invoke('session.update', { sessionId, archived: true }, 'ui:1');
    await assert.rejects(choose('hash'), { code: 'NOT_FOUND' });
  } finally { c.shutdown(); }
});

test('a model named by a path is never told to a phone, which cannot replace it by mistake', async () => {
  const { c, root } = setup({ config: { ...config, model: 'ollama//home/someone/a.gguf' } });
  try {
    const { s } = await sessionIn(c, root), { sessionId } = s;
    const { default: byDefault, satDefaults } = await phone(c, 'models.available', {});
    assert.deepEqual([byDefault, ...Object.values(satDefaults)], [null, null, null, null, null]);
    await c.invoke('chat.submit', { sessionId, text: '/model ollama//home/someone/b.gguf' }, 'ui:1');
    assert.equal(c.deviceRead({ chatId: sessionId }).model, null);
    const { model, satModels } = await phone(c, 'session.update', { sessionId, satId: 'hash', model: null });
    assert.deepEqual([model, satModels.hash], ['ollama//home/someone/b.gguf', 'ollama//home/someone/b.gguf']);
    assert.equal((await phone(c, 'session.update', { sessionId, satId: 'hash', model: 'ollama/test' })).model, 'ollama/test');
  } finally { c.shutdown(); }
});

test('an alias of an alias is refused to a phone', async () => {
  const { c, root } = setup({ config: { ...config, aliases: { 'ollama/a': 'ollama/b', 'ollama/b': 'cloud/big' } } });
  try {
    const { s } = await sessionIn(c, root);
    await assert.rejects(phone(c, 'session.update', { sessionId: s.sessionId, satId: '', model: 'ollama/a' }), { code: 'MODEL_NOT_ALLOWED' });
  } finally { c.shutdown(); }
});

test('phones that ask for the models share one read, and a provider that fails is not asked again at once', async () => {
  let asked = 0;
  const { c } = setup({ modelsFetch: async () => { asked++; throw new Error('down'); } });
  try {
    await Promise.all([phone(c, 'models.available', {}), phone(c, 'models.available', {})]);
    await phone(c, 'models.available', {});
    assert.equal(asked, 1);
  } finally { c.shutdown(); }
});

test('a cloud model chosen on a phone is not used after Desktop goes local only', async () => {
  const { c, root } = setup();
  try {
    const { s } = await sessionIn(c, root), { sessionId } = s;
    await phone(c, 'session.update', { sessionId, satId: '', model: 'cloud/big' });
    await c.invoke('settings.set', { key: 'localOnly', value: true }, 'ui:1');
    await assert.rejects(phone(c, 'chat.submit', { sessionId, text: 'go' }), { code: 'LOCAL_ONLY' });
  } finally { c.shutdown(); }
});
