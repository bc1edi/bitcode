import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENCODINGS, ORDINARY, piecesOf, secretShapes } from '../../tests/diagnostics-secrets.mjs';
import { buildPhoneDiagnostics, phoneDiagnosticsText, redactDiagnosticText } from '../src/core/diagnostics.ts';
import { DEFAULT_SETTINGS } from '../src/core/store.ts';
import { createWalletController } from '../src/wallet/controller.ts';
import { createFakeEngine } from './wallet-fake-engine.mjs';

const link = { phase: 'connected', reason: null, desktopVersion: '1.4.1', features: ['wallet-read'], minAppVersion: null };
const app = (change = {}) => ({
  linked: true, link, hosts: ['192.168.1.20'], port: 7341, projects: [{ projectId: 'p', name: 'Secret Project' }], chats: [{ chatId: 'c', name: 'Private chat' }],
  drafts: { c: 'a private draft' }, models: { default: { id: 'ollama/gpt-oss:20b', place: 'computer' }, satDefaults: {}, models: [{ id: 'ollama/gpt-oss:20b', place: 'computer' }], truncated: false },
  settings: DEFAULT_SETTINGS, openChatError: null, ...change,
});
const hides = (output, secret, label) => {
  for (const piece of piecesOf(secret)) assert.ok(!output.includes(piece) && !output.includes(JSON.stringify(piece).slice(1, -1)), `${label}: ${piece} in ${output.slice(0, 300)}`);
};

test('the phone hides the same secret shapes as the computer', () => {
  for (let seed = 1; seed <= 25; seed += 1) {
    for (const [shape, { text, secret }] of Object.entries(secretShapes(seed))) {
      for (const [encoding, encode] of Object.entries(ENCODINGS)) {
        const output = redactDiagnosticText(encode(text));
        hides(output, secret, `${shape} ${encoding} seed ${seed}`);
        assert.ok(!output.includes(encode(secret)), `${shape} ${encoding} stays encoded`);
      }
    }
  }
  for (const value of ORDINARY) assert.equal(redactDiagnosticText(value), value);
});

test('a model named by an absolute path hides the path', () => {
  assert.equal(redactDiagnosticText('vllm//app/clients/rossi/m'), 'vllm/[redacted path]');
  assert.equal(redactDiagnosticText('vllm/org/model'), 'vllm/org/model');
});

test('the bundle of a real wallet state has no amounts, identifiers, names or addresses', async () => {
  const { engine } = createFakeEngine({ phase: 'ready', sats: '87654321', usdt: '40000000' });
  const controller = createWalletController(engine);
  await controller.open();
  const wallet = controller.getState();
  const text = phoneDiagnosticsText({ appVersion: '1.4.1', osVersion: 35, app: app(), wallet, now: 0 });
  controller.close();
  const bundle = JSON.parse(text);
  assert.equal(bundle.schema, 'bitcode.diagnostics.v1');
  assert.deepEqual(bundle.app, { version: '1.4.1', surface: 'mobile', network: 'mutinynet' });
  assert.deepEqual(bundle.runtime, { platform: 'android', osVersion: '35' });
  assert.deepEqual(bundle.computer, { linked: true, phase: 'connected', reason: null, desktopVersion: '1.4.1', features: ['wallet-read'] });
  assert.deepEqual(bundle.model, { id: 'ollama/gpt-oss:20b', available: 1 });
  assert.equal(bundle.wallet.phase, 'ready');
  assert.ok(wallet.balances.length > 0 && wallet.status.walletId);
  for (const secret of ['87654321', '40000000', 'rgb:', '192.168', '7341', 'Secret', 'rivate', wallet.status.walletId, wallet.status.contents, 'https://']) assert.ok(!text.includes(secret), secret);
});

test('unexpected values from the computer or the engine are redacted', () => {
  for (const [shape, { text, secret }] of Object.entries(secretShapes(5))) {
    const output = phoneDiagnosticsText({
      appVersion: text, osVersion: text, now: 0,
      app: app({ link: { phase: text, reason: text, desktopVersion: text, features: [text] }, settings: { ...DEFAULT_SETTINGS, newChatModel: `cloud/${text}`, theme: text }, openChatError: { code: text } }),
      wallet: { status: { phase: text, network: text, servers: { kind: text }, backup: { madeAt: 1, outdated: true }, assetsMissing: false }, error: text, sendError: text },
    });
    hides(output, secret, shape);
  }
});

test('without a wallet or a computer the bundle still says so, and equal errors are counted', () => {
  const bundle = buildPhoneDiagnostics({
    appVersion: undefined, osVersion: 34, now: 0, app: app({ linked: false, models: null, openChatError: { code: 'INTERNAL', retryAfterMs: null } }), wallet: { status: null, error: 'INTERNAL', sendError: null },
  });
  assert.equal(bundle.wallet, null);
  assert.equal(bundle.computer.linked, false);
  assert.deepEqual(bundle.recentErrors, [{ code: 'INTERNAL', status: null, count: 2 }]);
});
