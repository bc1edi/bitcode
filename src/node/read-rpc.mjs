import { nodeError } from './model.mjs';

const isHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const isIndex = value => Number.isInteger(value) && value >= 0 && value < 2 ** 32;
const isTrue = value => value === true;
const isBool = value => typeof value === 'boolean';
const isBlockVerbosity = value => value === 1;

// Chain-reading methods only. Each entry lists its positional parameters; `?` marks an optional one.
const READ_METHODS = {
  getblockchaininfo: [],
  getblockcount: [],
  getbestblockhash: [],
  getmempoolinfo: [],
  getblockhash: [isIndex],
  getblockheader: [isHash, '?', isBool],
  getblock: [isHash, '?', isBlockVerbosity],
  getrawtransaction: [isHash, '?', isTrue, '?', isHash],
  gettxout: [isHash, isIndex, '?', isBool]
};

export const readMethodNames = Object.keys(READ_METHODS);

const USAGE = {
  getblockhash: 'getblockhash [height]',
  getblockheader: 'getblockheader [blockhash]',
  getblock: 'getblock [blockhash, 1]',
  getrawtransaction: 'getrawtransaction [txid, true]',
  gettxout: 'gettxout [txid, vout]'
};

const MAX_OUTPUT_CHARS = 16_000;
const SAMPLE_INPUTS = 3;
const SAMPLE_TXIDS = 20;

const usage = method => `INVALID_RPC_PARAMS: use ${USAGE[method] ?? method} with lowercase 64-hex hashes, integer indexes and real booleans`;

export function validateRead(method, params = []) {
  const spec = READ_METHODS[method];
  if (!spec) throw nodeError('RPC_METHOD_DENIED');
  if (!Array.isArray(params)) throw nodeError('INVALID_RPC_PARAMS', usage(method));
  const required = spec.indexOf('?') === -1 ? spec.length : spec.indexOf('?');
  const checks = spec.filter(entry => entry !== '?');
  if (params.length < required || params.length > checks.length) throw nodeError('INVALID_RPC_PARAMS', usage(method));
  params.forEach((value, index) => { if (!checks[index](value)) throw nodeError('INVALID_RPC_PARAMS', usage(method)); });
  return params;
}

const compactTransaction = tx => ({
  txid: tx.txid,
  blockhash: tx.blockhash,
  confirmations: tx.confirmations,
  blocktime: tx.blocktime,
  size: tx.size,
  vsize: tx.vsize,
  inputCount: tx.vin.length,
  inputsSample: tx.vin.slice(0, SAMPLE_INPUTS).map(({ txid, vout, coinbase }) => (coinbase ? { coinbase: true } : { txid, vout })),
  outputs: tx.vout.map(({ n, value, scriptPubKey }) => ({ n, value, address: scriptPubKey.address ?? null })),
  totalOut: tx.vout.reduce((sum, output) => sum + output.value, 0)
});

const compactBlock = block => ({
  hash: block.hash,
  height: block.height,
  time: block.time,
  confirmations: block.confirmations,
  nTx: block.nTx,
  previousblockhash: block.previousblockhash,
  nextblockhash: block.nextblockhash,
  txSample: block.tx.slice(0, SAMPLE_TXIDS),
  txSampleOf: block.tx.length
});

const isoUtc = seconds => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');
const withUtc = view => {
  const seconds = view?.blocktime ?? view?.time;
  return Number.isInteger(seconds) ? { ...view, timeUtc: isoUtc(seconds) } : view;
};

export function compactRead(method, result) {
  const view = withUtc(method === 'getrawtransaction' && result?.vin ? compactTransaction(result)
    : method === 'getblock' && Array.isArray(result?.tx) ? compactBlock(result)
      : result);
  const text = JSON.stringify(view);
  return text.length <= MAX_OUTPUT_CHARS ? view : { truncated: true, text: text.slice(0, MAX_OUTPUT_CHARS) };
}
