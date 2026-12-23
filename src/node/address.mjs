import { createHash } from 'node:crypto';
import { Address, NETWORK, OutScript, TEST_NETWORK } from '@scure/btc-signer';
import { nodeError } from './model.mjs';

export const MAX_TRANSACTIONS = 10;
const MAX_OUTPUTS = 20;
const MAX_LOOKUPS = 50;
const SATS = 100_000_000;

const toSats = btc => Math.round(btc * SATS);
const toBtc = sats => (sats / SATS).toFixed(8);
const isoUtc = seconds => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');

export function parseAddress(value) {
  const address = typeof value === 'string' ? value.trim() : '';
  for (const [params, isMainnet] of [[NETWORK, true], [TEST_NETWORK, false]]) {
    try { return { address, isMainnet, script: OutScript.encode(Address(params).decode(address)) }; } catch { /* not this network */ }
  }
  throw nodeError('INVALID_ADDRESS', 'Not a valid Bitcoin address: copy it exactly, without changes.');
}

// Electrum indexes addresses by the byte-reversed SHA-256 of their output script.
export const scriptHash = script => createHash('sha256').update(script).digest().reverse().toString('hex');

async function previousOutputs(tx, call) {
  const missing = tx.vin.filter(input => !input.coinbase && !input.prevout);
  if (missing.length > MAX_LOOKUPS) return null;
  const parents = new Map(await Promise.all([...new Set(missing.map(input => input.txid))].map(async id => [id, await call('getrawtransaction', [id, 1])])));
  return tx.vin.filter(input => !input.coinbase).map(input => input.prevout ?? parents.get(input.txid).vout[input.vout]);
}

const sumSats = outputs => outputs.reduce((sum, output) => sum + toSats(output.value), 0);

async function describe(txid, height, scriptHex, call) {
  const tx = await call('getrawtransaction', [txid, 2]);
  const own = outputs => outputs.filter(output => output.scriptPubKey.hex === scriptHex);
  const spent = await previousOutputs(tx, call);
  const receivedSats = sumSats(own(tx.vout));
  const sentSats = spent && sumSats(own(spent));
  const netSats = spent && receivedSats - sentSats;
  const isCoinbase = tx.vin.some(input => input.coinbase);
  const feeSats = spent && !isCoinbase ? sumSats(spent) - sumSats(tx.vout) : null;
  return {
    txid, status: tx.confirmations ? 'confirmed' : 'mempool', blockHeight: height > 0 ? height : null, confirmations: tx.confirmations ?? 0,
    timeUtc: tx.blocktime ? isoUtc(tx.blocktime) : null,
    direction: netSats === null ? 'unknown' : netSats >= 0 ? 'received' : 'sent',
    receivedBtc: toBtc(receivedSats), spentBtc: spent && toBtc(sentSats), netBtc: spent && toBtc(netSats), netSats,
    feeSats, feeRateSatVb: feeSats === null ? null : Number((feeSats / tx.vsize).toFixed(2)), vsize: tx.vsize,
    inputCount: tx.vin.length,
    inputs: spent && spent.slice(0, MAX_OUTPUTS).map(output => ({ address: output.scriptPubKey.address ?? null, btc: toBtc(toSats(output.value)) })),
    outputCount: tx.vout.length,
    outputs: tx.vout.slice(0, MAX_OUTPUTS).map(output => ({ n: output.n, address: output.scriptPubKey.address ?? null, btc: toBtc(toSats(output.value)) })),
  };
}

const addresses = outputs => outputs && [...new Set(outputs.map(output => output.address).filter(Boolean))];

const brief = ({ txid, timeUtc, direction, netBtc, inputs, outputs }, address) => ({
  txid, timeUtc, direction, netBtc,
  ...(direction === 'received' ? { receivedFrom: addresses(inputs) } : direction === 'sent' ? { sentTo: addresses(outputs).filter(item => item !== address) } : {}),
});

export async function addressActivity({ address, script, limit = 1 }, { electrum, call }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_TRANSACTIONS) throw nodeError('INVALID_LIMIT', `limit must be an integer from 1 to ${MAX_TRANSACTIONS}`);
  const hash = scriptHash(script);
  const [history, balance] = await Promise.all([electrum('blockchain.scripthash.get_history', [hash]), electrum('blockchain.scripthash.get_balance', [hash])]);
  // Electrum reports unconfirmed transactions with height 0 or -1; they are the newest ones.
  const age = entry => (entry.height > 0 ? entry.height : Infinity);
  const newestFirst = history.map((entry, position) => ({ entry, position }))
    .sort((a, b) => (age(a.entry) === age(b.entry) ? b.position - a.position : age(b.entry) - age(a.entry))).slice(0, MAX_TRANSACTIONS);
  const scriptHex = Buffer.from(script).toString('hex');
  const transactions = [];
  for (const { entry } of newestFirst) transactions.push(await describe(entry.tx_hash, entry.height, scriptHex, call));
  return {
    address, transactionCount: history.length,
    confirmedBalanceBtc: toBtc(balance.confirmed), unconfirmedBalanceBtc: toBtc(balance.unconfirmed),
    order: 'newest first', transactions: transactions.slice(0, limit),
    olderTransactions: transactions.slice(limit).map(transaction => brief(transaction, address)),
    notShown: history.length - transactions.length,
  };
}
