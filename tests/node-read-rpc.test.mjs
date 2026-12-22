import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore, options, cookiePath } from '../src/node/model.mjs';
import { createNodeService } from '../src/node/service.mjs';
import { nodeToolCall, nodeToolSchemas } from '../src/node/tools.mjs';
import { validateRead, compactRead } from '../src/node/read-rpc.mjs';
import { toolsForAgent } from '../src/sats/policy.mjs';

const txid = 'a'.repeat(64);
const temp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bitcode-node-read-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const register = (home, id, network) => {
  const datadir = path.join(home, `${id}-data`);
  const instance = { ...options({ network, datadir }, home), id };
  fs.mkdirSync(path.dirname(cookiePath(instance)), { recursive: true }); fs.writeFileSync(cookiePath(instance), 'user:secret');
  createStore(home).write(instance);
};
const reply = result => async () => ({ ok: true, json: async () => ({ result }) });

test('node_rpc is a non-mutating tool whose methods are all reads', () => {
  const tool = nodeToolSchemas.find(t => t.name === 'node_rpc');
  assert.equal(tool.mutating, false);
  assert.ok(tool.parameters.properties.method.enum.every(name => /^get/.test(name)));
  assert.ok(!tool.parameters.properties.method.enum.some(name => /send|wallet|sign|dump|import/.test(name)));
});

test('only allowlisted methods with well-formed parameters pass validation', () => {
  assert.deepEqual(validateRead('gettxout', [txid, 1]), [txid, 1]);
  assert.deepEqual(validateRead('getrawtransaction', [txid, true]), [txid, true]);
  for (const [method, params] of [['sendrawtransaction', ['00']], ['getblock', [txid, 0]], ['getblock', [txid, 3]], ['getrawtransaction', [txid, false]], ['gettxout', [txid]], ['getblockhash', [-1]], ['getblockhash', ['5']], ['getblockheader', ['../x']]])
    assert.throws(() => validateRead(method, params), e => ['RPC_METHOD_DENIED', 'INVALID_RPC_PARAMS'].includes(e.code), `${method} ${JSON.stringify(params)}`);
});

test('transactions are compacted to outputs with addresses and values', () => {
  const vin = Array.from({ length: 93 }, (_, n) => ({ txid: 'b'.repeat(64), vout: n }));
  const compact = compactRead('getrawtransaction', { txid, size: 1, vsize: 1, vin, vout: [{ n: 0, value: 1000, scriptPubKey: { address: 'bc1qaaa' } }, { n: 1, value: 6.5, scriptPubKey: {} }] });
  assert.equal(compact.inputCount, 93); assert.equal(compact.inputsSample.length, 3);
  assert.deepEqual(compact.outputs, [{ n: 0, value: 1000, address: 'bc1qaaa' }, { n: 1, value: 6.5, address: null }]);
  assert.equal(compact.totalOut, 1006.5);
});

test('oversized answers are cut instead of flooding the model', () => {
  const answer = compactRead('getblockchaininfo', { filler: 'x'.repeat(40_000) });
  assert.equal(answer.truncated, true); assert.ok(answer.text.length <= 16_000);
});

test('node_rpc defaults to the single mainnet node, names it, and never returns the cookie', async t => {
  const home = temp(t); register(home, 'mainnet-existing', 'mainnet'); register(home, 'signet', 'signet');
  let request;
  const service = createNodeService({ home, fetchImpl: async (url, init) => { request = { url, init }; return { ok: true, json: async () => ({ result: 973822 }) }; } });
  const answer = await nodeToolCall(service, 'node_rpc', { method: 'getblockcount' });
  assert.deepEqual({ node: answer.node, network: answer.network, result: answer.result }, { node: 'mainnet-existing', network: 'mainnet', result: 973822 });
  assert.ok(request.url.includes(':8332'));
  assert.ok(!JSON.stringify(answer).includes('secret'));
});

test('node_rpc asks for an id when no single mainnet node exists, and refuses writes', async t => {
  const home = temp(t); register(home, 'signet', 'signet'); register(home, 'testnet4', 'testnet4');
  const service = createNodeService({ home, fetchImpl: reply(0) });
  await assert.rejects(nodeToolCall(service, 'node_rpc', { method: 'getblockcount' }), e => e.code === 'NODE_ID_REQUIRED');
  await assert.rejects(nodeToolCall(service, 'node_rpc', { id: 'signet', method: 'sendrawtransaction', params: ['00'] }), /RPC_METHOD_DENIED/);
  assert.equal((await nodeToolCall(service, 'node_rpc', { id: 'signet', method: 'getblockcount' })).node, 'signet');
});

test('node_rpc accepts a network name as id and rejects unknown ids with the valid ones', async t => {
  const home = temp(t); register(home, 'mainnet-existing', 'mainnet'); register(home, 'signet', 'signet');
  const service = createNodeService({ home, fetchImpl: reply(5) });
  assert.equal((await nodeToolCall(service, 'node_rpc', { id: 'mainnet', method: 'getblockcount' })).node, 'mainnet-existing');
  await assert.rejects(nodeToolCall(service, 'node_rpc', { id: 'nonexistent', method: 'getblockcount' }), e => e.code === 'NODE_ID_REQUIRED' && e.message.includes('mainnet-existing, signet'));
});

test('only Hash among the Sats may read the chain through node_rpc', () => {
  const available = [{ name: 'node_rpc' }, { name: 'read_file' }];
  const names = id => toolsForAgent(id, available).map(t => t.name);
  assert.deepEqual(names('hash'), ['node_rpc', 'read_file']);
  for (const id of ['node', 'script', 'merkle']) assert.deepEqual(names(id), ['read_file']);
});

test('block and transaction times also come back as UTC text so the model does not convert epochs', () => {
  assert.equal(compactRead('getblockheader', { time: 1793305206 }).timeUtc, '2026-10-29T20:20:06Z');
  assert.equal(compactRead('getrawtransaction', { txid, blocktime: 1793305206, vin: [], vout: [] }).timeUtc, '2026-10-29T20:20:06Z');
  assert.equal(compactRead('getblockcount', 973822), 973822);
});
