import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createStore, options, cookiePath } from '../src/node/model.mjs';
import { createNodeService } from '../src/node/service.mjs';
import { nodeToolCall, nodeToolSchemas } from '../src/node/tools.mjs';
import { parseAddress, scriptHash } from '../src/node/address.mjs';

const MAINNET = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const TESTNET = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const OWN_HEX = Buffer.from(parseAddress(MAINNET).script).toString('hex');
const id = letter => letter.repeat(64);
const own = value => ({ value, scriptPubKey: { hex: OWN_HEX, address: MAINNET } });
const other = value => ({ value, scriptPubKey: { hex: '00', address: 'bc1qother' } });
const outputs = list => list.map((output, n) => ({ n, ...output }));

const temp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bitcode-node-address-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const register = (home, name, network, electrum) => {
  const instance = { ...options({ network, datadir: path.join(home, `${name}-data`) }, home), id: name };
  if (electrum) instance.ports.electrum = electrum;
  fs.mkdirSync(path.dirname(cookiePath(instance)), { recursive: true }); fs.writeFileSync(cookiePath(instance), 'user:secret');
  createStore(home).write(instance);
};
const electrumServer = async (t, answers) => {
  const requests = [];
  const server = net.createServer(socket => socket.on('data', data => {
    const request = JSON.parse(data); requests.push(request);
    socket.write(JSON.stringify({ id: request.id, result: answers[request.method.split('.').at(-1)] }) + '\n');
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  return { port: server.address().port, requests };
};
const core = transactions => async (url, { body }) => ({ ok: true, json: async () => ({ result: transactions[JSON.parse(body).params[0]] }) });
const setup = async (t, history, transactions) => {
  const home = temp(t); const electrum = await electrumServer(t, { get_history: history, get_balance: { confirmed: 60_000, unconfirmed: 0 } });
  register(home, 'mainnet-existing', 'mainnet', electrum.port); register(home, 'signet', 'signet');
  return { service: createNodeService({ home, fetchImpl: core(transactions) }), electrum };
};

test('node_address is a read-only tool', () => {
  assert.equal(nodeToolSchemas.find(tool => tool.name === 'node_address').mutating, false);
});

test('the script hash follows the Electrum protocol example', () => {
  assert.equal(scriptHash(parseAddress('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa').script), '8b01df4e368ea28f8dc0423bcf7a4923e3a12d307c875e47a0cfbf90b5c39161');
});

test('the latest transaction comes from the mainnet node even when a signet node exists', async t => {
  const { service, electrum } = await setup(t, [{ tx_hash: id('a'), height: 100 }, { tx_hash: id('b'), height: 200 }], {
    [id('a')]: { confirmations: 103, blocktime: 1793300000, vsize: 200, vin: [{ prevout: other(0.002) }], vout: outputs([own(0.0001)]) },
    [id('b')]: { confirmations: 3, blocktime: 1793305206, vsize: 200, vin: [{ prevout: other(0.002) }], vout: outputs([own(0.0006), other(0.00139)]) },
  });
  const answer = await nodeToolCall(service, 'node_address', { address: MAINNET });
  assert.equal(answer.node, 'mainnet-existing'); assert.equal(answer.transactionCount, 2); assert.equal(answer.confirmedBalanceBtc, '0.00060000');
  assert.equal(electrum.requests[0].params[0], scriptHash(parseAddress(MAINNET).script));
  const [latest] = answer.transactions;
  assert.equal(answer.transactions.length, 1); assert.equal(latest.txid, id('b')); assert.equal(latest.blockHeight, 200);
  assert.equal(latest.direction, 'received'); assert.equal(latest.netSats, 60_000); assert.equal(latest.feeSats, 1000); assert.equal(latest.feeRateSatVb, 5);
  assert.equal(latest.timeUtc, '2026-10-29T20:20:06Z');
  assert.deepEqual(answer.olderTransactions, [{ txid: id('a'), timeUtc: '2026-10-29T18:53:20Z', direction: 'received', netBtc: '0.00010000', receivedFrom: ['bc1qother'] }]);
  assert.equal(answer.notShown, 0);
  assert.doesNotMatch(JSON.stringify(answer), /secret/);
});

test('older transactions stop at the maximum and the rest is counted', async t => {
  const tx = { confirmations: 1, blocktime: 1793305206, vsize: 100, vin: [{ prevout: own(1) }], vout: outputs([other(0.4), own(0.5)]) };
  const history = Array.from({ length: 12 }, (_, n) => ({ tx_hash: n.toString(16).padStart(64, '0'), height: n + 1 }));
  const { service } = await setup(t, history, Object.fromEntries(history.map(entry => [entry.tx_hash, tx])));
  const answer = await nodeToolCall(service, 'node_address', { address: MAINNET, limit: 3 });
  assert.equal(answer.transactions.length, 3); assert.equal(answer.olderTransactions.length, 7); assert.equal(answer.notShown, 2);
  assert.deepEqual(answer.olderTransactions[0].sentTo, ['bc1qother']);
});

test('a mempool payment is newest and its inputs are read from the parent transaction', async t => {
  const { service } = await setup(t, [{ tx_hash: id('a'), height: 100 }, { tx_hash: id('c'), height: 0 }], {
    [id('a')]: { confirmations: 9, blocktime: 1793305206, vsize: 100, vin: [{ coinbase: '00' }], vout: outputs([own(0.001)]) },
    [id('c')]: { vsize: 100, vin: [{ txid: id('a'), vout: 0 }], vout: outputs([other(0.0004), own(0.00059)]) },
  });
  const { transactions: [pending, mined] } = await nodeToolCall(service, 'node_address', { address: MAINNET, limit: 2 });
  assert.equal(pending.status, 'mempool'); assert.equal(pending.direction, 'sent'); assert.equal(pending.netSats, -41_000); assert.equal(pending.feeSats, 1000);
  assert.equal(mined.txid, id('a')); assert.equal(mined.feeSats, null);
});

test('later transactions of the same block come first', async t => {
  const tx = { confirmations: 1, blocktime: 1793305206, vsize: 100, vin: [{ prevout: other(1) }], vout: outputs([own(1)]) };
  const { service } = await setup(t, [{ tx_hash: id('a'), height: 100 }, { tx_hash: id('b'), height: 100 }], { [id('a')]: tx, [id('b')]: tx });
  const answer = await nodeToolCall(service, 'node_address', { address: MAINNET, limit: 2 });
  assert.deepEqual(answer.transactions.map(x => x.txid), [id('b'), id('a')]);
});

test('invalid input, missing nodes and a stopped index give actionable errors', async t => {
  const home = temp(t); const closed = net.createServer(); await new Promise(resolve => closed.listen(0, '127.0.0.1', resolve));
  const { port } = closed.address(); await new Promise(resolve => closed.close(resolve));
  register(home, 'mainnet', 'mainnet', port);
  const service = createNodeService({ home }); const lookup = args => nodeToolCall(service, 'node_address', args);
  await assert.rejects(lookup({ address: MAINNET.replace(/q$/, 'p') }), { code: 'INVALID_ADDRESS' });
  await assert.rejects(lookup({ address: TESTNET }), { code: 'NO_NODE_FOR_ADDRESS' });
  await assert.rejects(lookup({ address: MAINNET, limit: 11 }), { code: 'INVALID_LIMIT' });
  await assert.rejects(lookup({ address: MAINNET }), { code: 'ELECTRS_NOT_READY' });
  register(home, 'signet', 'signet'); register(home, 'mutinynet', 'mutinynet');
  await assert.rejects(lookup({ address: TESTNET }), error => error.code === 'NODE_ID_REQUIRED' && /mutinynet, signet/.test(error.message));
});
