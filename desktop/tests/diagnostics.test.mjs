import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { setup, sessionIn, until, config } from './helpers.mjs';
import { piecesOf, secretShapes } from '../../tests/diagnostics-secrets.mjs';

const exported = async c => JSON.stringify(await c.invoke('diagnostics.export', {}, 'ui:1'));

test('the diagnostics bundle holds states and codes, and nothing the user wrote', async () => {
  const { c, root, home, workers } = setup({
    sandbox: { available: true, detail: '/home/alice/bin' }, secrets: { get: name => (name === 'cloud' ? 'kept-in-keyring' : undefined) },
    config: { ...config, model: 'cloud/big', mcp: { github: { url: 'https://mcp.example', headers: { Authorization: 'Bearer team-value' } }, files: { command: '/home/alice/run', enabled: false } } },
  });
  try {
    const { s } = await sessionIn(c, root);
    await c.invoke('session.rename', { sessionId: s.sessionId, name: 'Private chat title' }, 'ui:1').catch(() => {});
    const { run } = await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'My private request' }, 'ui:1');
    await until(() => workers.length);
    workers[0].onMessage({ type: 'failure', message: 'refused for sk-cloud-secret in /home/alice/notes', code: 'EACCES' });
    const text = await exported(c), bundle = JSON.parse(text);
    assert.equal(bundle.schema, 'bitcode.diagnostics.v1');
    assert.equal(bundle.app.surface, 'desktop');
    assert.equal(bundle.app.network, 'signet');
    assert.equal(bundle.sandbox.available, true);
    assert.equal(bundle.model.id, 'cloud/big');
    assert.equal(bundle.providers.find(({ name }) => name === 'cloud').hasKey, true);
    assert.deepEqual(bundle.mcpServers.map(({ name, state, transport }) => [name, state, transport]), [['github', 'not_checked', 'http'], ['files', 'disabled', 'stdio']]);
    assert.deepEqual(bundle.recentErrors, [{ code: 'EACCES', status: null, count: 1 }]);
    for (const secret of ['sk-cloud-secret', 'kept-in-keyring', 'team-value', 'alice', 'private', 'Private', root, home, homedir(), s.sessionId, run.runId, 'example']) assert.ok(!text.includes(secret), secret);
  } finally { c.shutdown(); }
});

test('no secret shape written in the configuration is readable in the bundle', async () => {
  for (const [shape, { text: secretText, secret }] of Object.entries(secretShapes(3))) {
    const { c } = setup({ config: {
      model: `cloud/${secretText}`, providers: { cloud: { api: 'openai', baseURL: 'https://api.example.com/v1', apiKey: secretText }, [secretText]: { api: 'openai', baseURL: 'https://api.example.com/v1' } },
      mcp: { [secretText]: { command: secretText, args: [secretText], env: { VALUE: secretText } } },
    } });
    try {
      const text = await exported(c);
      for (const piece of piecesOf(secret)) assert.ok(!text.includes(JSON.stringify(piece).slice(1, -1)), `${shape}: ${piece}`);
    } finally { c.shutdown(); }
  }
});

test('only a person at this computer can export the diagnostics', async () => {
  const { c } = setup();
  try {
    for (const origin of [undefined, 'worker', 'remote', 'attach', 'device']) await assert.rejects(c.invoke('diagnostics.export', {}, origin), { code: 'FORBIDDEN_ORIGIN' });
  } finally { c.shutdown(); }
});
