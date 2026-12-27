// The nodes, the chain and the relay used by wallet-ui-smoke.mjs. Everything here is regtest and thrown away.
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const PROJECT = process.env.BITCODE_SMOKE_PROJECT || 'bitcode-wallet-smoke';
const COMPOSE_FILE = fileURLToPath(new URL('docker-compose.yml', import.meta.url));
const ESPLORA = 'http://127.0.0.1:26002';
const PASSWORD = 'regtest-only-1';
export const PROXY = 'rpc://proxy:3000/json-rpc';
export const NODES = { 1: 'http://127.0.0.1:26101', 2: 'http://127.0.0.1:26102' };
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function until(read, label, timeoutMs = 60_000, everyMs = 500) {
  const deadline = Date.now() + timeoutMs;
  for (let last; ; await sleep(everyMs)) {
    try { const value = await read(); if (value) return value; last = value; } catch (error) { last = error.message; }
    if (Date.now() > deadline) throw new Error(`${label}: not reached in ${timeoutMs} ms (last: ${last})`);
  }
}

const compose = (...args) => execFileSync('docker', ['compose', '-p', PROJECT, '-f', COMPOSE_FILE, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
export const cli = (...args) => compose('exec', '-T', 'esplora', '/root/bitcoin-cli', '-regtest', '-rpcuser=admin', '-rpcpassword=passw', '-rpcwallet=miner', ...args).trim();
export const minerAddress = () => cli('getnewaddress', '', 'bech32');
export const pay = (address, sats) => cli('sendtoaddress', address, (sats / 1e8).toFixed(8));

export async function mine(blocks = 1) {
  cli('generatetoaddress', String(blocks), minerAddress());
  const height = cli('getblockcount');
  await until(async () => (await (await fetch(`${ESPLORA}/blocks/tip/height`)).text()) === height, 'electrs at the tip');
}

export async function node(id, route, body) {
  const response = await fetch(NODES[id] + route, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(`node${id} ${route}: ${data.error || response.status}`), { nodeError: data.name });
  return data;
}

const unlock = id => node(id, '/unlock', { password: PASSWORD, ldk_chain_sync: { mode: 'TransactionSync', config: { indexer_url: 'http://esplora:3002' } }, indexer_url: 'http://esplora:3002', announce_addresses: [], announce_alias: null });
const isUp = id => until(() => fetch(`${NODES[id]}/networkinfo`).then(() => true), `node${id} listening`);
export const stopNode = id => compose('stop', `node${id}`);
export async function startNode(id) { compose('start', `node${id}`); await isUp(id); }
export const unlockNode = id => unlock(id);

export async function startRegtest() {
  compose('down', '--volumes');
  compose('up', '-d');
  await until(() => Number(cli('getblockcount')) >= 150, 'the first 150 blocks', 120_000);
  await mine();
  for (const id of [1, 2]) {
    await isUp(id);
    await node(id, '/init', { password: PASSWORD });
    await unlock(id);
    pay((await node(id, '/address', {})).address, 1_000_000);
  }
  await mine();
  // Four outputs: one holds the issued token, three stay free, so the first requests can be blinded.
  await node(1, '/createutxos', { up_to: false, num: 4, size: 32_000, fee_rate: 2, skip_sync: false });
  await mine();
  const issue = (ticker, name, units) => node(1, '/issueassetnia', { amounts: [units], ticker, name, precision: 6 });
  const { asset } = await issue('USDT', 'Tether USD', 1_000_000_000);
  return asset.asset_id;
}
export const removeRegtest = () => compose('down', '--volumes');

/** Refreshes both sides and mines, until the RGB transfers under way are settled. */
export async function settle() {
  for (let round = 0; round < 4; round++) {
    for (const id of [2, 1]) await node(id, '/refreshtransfers', { filter: [], skip_sync: false });
    if (round === 1) await mine();
    await sleep(1000);
  }
}

/** Gives up the last transfer of a node, as it does by itself when the recipient lets it expire. */
export async function failLastTransfer(id, assetId) {
  const { transfers } = await node(id, '/listtransfers', { asset_filter: { type: 'Id', value: assetId } });
  // The node numbers batches apart and does not list the numbers: the last one that exists is this transfer.
  for (let batch = Math.max(...transfers.map(({ idx }) => idx)) + 5; batch > 0; batch--) {
    const answer = await node(id, '/failtransfers', { batch_transfer_idx: batch, no_asset_only: false, skip_sync: false }).catch(() => null);
    if (answer) return answer.transfers_changed;
  }
  return false;
}

/** Pays an RGB invoice from a node, as another wallet would. */
export async function payInvoice(id, { invoice, assetId, units }) {
  const target = await node(id, '/decodergbinvoice', { invoice });
  const isWitness = target.recipient_id.includes(':wvout:');
  return node(id, '/sendrgb', { donation: false, fee_rate: 3, min_confirmations: 1, expiration_timestamp: target.expiration_timestamp - 900, sender_transport_endpoint: PROXY,
    recipient_map: { [assetId]: [{ recipient_id: target.recipient_id, ...(isWitness ? { witness_data: { amount_sat: 1000 } } : {}), assignment: { type: 'Fungible', value: units },
      transport_endpoints: target.transport_endpoints, public_key: target.public_key, encryption: target.encryption, expiration_timestamp: target.expiration_timestamp }] } });
}
export const createInvoice = async (id, { units, witness }) => (await node(id, '/rgbinvoice', { min_confirmations: 1, asset_id: null, assignment: units == null ? { type: 'Any' } : { type: 'Fungible', value: units }, witness, expiration_timestamp: Math.floor(Date.now() / 1000) + 86_400, transport_endpoints: [PROXY] })).invoice;

/** What the chain says of a transaction: the fee really paid and what each address got. */
export function onChain(txid) {
  const read = id => JSON.parse(cli('getrawtransaction', id, 'true')), sats = value => Math.round(value * 1e8);
  const transaction = read(txid);
  const spent = transaction.vin.reduce((sum, input) => sum + sats(read(input.txid).vout[input.vout].value), 0);
  return { feeSats: spent - transaction.vout.reduce((sum, output) => sum + sats(output.value), 0),
    paidTo: address => transaction.vout.filter(output => (output.scriptPubKey.address ?? output.scriptPubKey.addresses?.[0]) === address).reduce((sum, output) => sum + sats(output.value), 0) };
}

/**
 * Stands between the app and its node. It gives the token issued here the identifier of the catalogued test USDT,
 * which cannot exist on regtest, and it can lose or hold an answer after the node has already acted.
 */
export async function startRelay({ realId, shownId }) {
  const bare = id => id.replace(/^rgb:/, ''), swap = (text, from, to) => text.replaceAll(bare(from), bare(to));
  const calls = [], faults = new Map();
  let server = null, port = 0;
  const handle = async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const sent = swap(Buffer.concat(chunks).toString(), shownId, realId), route = request.url, fault = faults.get(route);
    if (fault === 'drop') { faults.delete(route); request.socket.destroy(); return; }
    const call = { route, body: sent, answered: false }; calls.push(call);
    let answer, text;
    try {
      answer = await fetch(NODES[1] + route, { method: request.method, ...(sent ? { body: sent, headers: { 'content-type': 'application/json' } } : {}) });
      text = await answer.text(); call.status = answer.status; call.text = text;
    } catch { request.socket.destroy(); return; }
    if (fault) { faults.delete(route); if (typeof fault === 'function') { request.socket.destroy(); await fault(); return; } await fault; }
    if (request.socket.destroyed) return;
    call.answered = true;
    response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') || 'application/json' }).end(swap(text, realId, shownId));
  };
  const open = () => new Promise((resolve, reject) => { server = http.createServer((q, r) => { handle(q, r).catch(() => q.socket.destroy()); }).once('error', reject).listen(port, '127.0.0.1', () => { port = server.address().port; resolve(); }); });
  const close = () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  await open();
  return { url: `http://127.0.0.1:${port}`, open, close, calls, sends: route => calls.filter(call => call.route === route),
    loseNextAnswer: (route, afterwards = () => {}) => faults.set(route, afterwards), dropNextRequest: route => faults.set(route, 'drop'), holdNextAnswer: (route, released) => faults.set(route, released),
    toReal: text => swap(text, shownId, realId), toShown: text => swap(text, realId, shownId) };
}
