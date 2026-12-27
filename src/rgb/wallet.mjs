// @ts-check
// Balances and movements of the wallet inside an RGB node, for Desktop, the terminal and the agent
// (docs/plans/desktop-wallet-contract.md). It only reads.
import { isClosable } from "../finance/engine.mjs";
import { listNodeTransfers, readNodeKey, rlnRequest } from "./node-api.mjs";
import { catalogRank, cleanTicker, describeToken, verificationOf } from "./tokens.mjs";

const MAX_MOVEMENTS = 50;
const TIMEOUTS = { node: 10_000, refresh: 8000 };

const BTC = { assetId: 'btc', ticker: 'BTC', name: 'Bitcoin', precision: 8, source: 'bitcoin', contract: null, verification: null };
export const SEND_RAILS = new Set(['rgb', 'rgb-bitcoin']);
const ASSET_STATES = { Initiated: 'waiting', WaitingCounterparty: 'waiting', WaitingBroadcast: 'waiting', WaitingConfirmations: 'confirming', Settled: 'done', Failed: 'failed' };
// A send that left the computer, or may have, but that the node does not list yet.
const UNLISTED_STATES = { executing: 'uncertain', unknown: 'uncertain', submitted: 'waiting', failed: 'failed' };

export async function withDeadline(work, ms, label) {
  let timer;
  const expired = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} did not answer in time`)), ms); });
  try { return await Promise.race([work, expired]); }
  finally { clearTimeout(timer); }
}

function units(value) {
  const exact = typeof value === 'bigint' || Number.isSafeInteger(value) || (typeof value === 'string' && /^\d+$/.test(value));
  if (!exact || BigInt(value) < 0n) throw new Error('the RGB node reported an amount that is not an exact whole number');
  return BigInt(value);
}
const atLeastZero = value => (value > 0n ? value : 0n);

function assetAmount(transfer, incoming) {
  const assigned = (transfer.assignments || []).filter(a => a.value != null);
  const total = assigned.reduce((sum, a) => sum + units(a.value), 0n);
  const requested = transfer.requested_assignment?.value;
  if (incoming) return assigned.length || requested == null ? total : units(requested);
  return requested == null ? total : units(requested);
}

function assetMovement(asset, transfer) {
  const incoming = transfer.kind !== 'Send';
  // A receive request that nobody has paid has no transaction yet: it is not a movement.
  if (String(transfer.kind).startsWith('Receive') && !transfer.txid) return null;
  return {
    id: `${asset.assetId}:${transfer.idx}`, assetId: asset.assetId, ticker: asset.ticker, precision: asset.precision,
    direction: incoming ? 'in' : 'out', amount: String(assetAmount(transfer, incoming)), feeSats: null,
    state: ASSET_STATES[transfer.status] || 'uncertain', at: (transfer.updated_at || transfer.created_at) * 1000,
    txid: transfer.txid || null, proposalId: null, canClose: false, recipientId: transfer.recipient_id || null, idx: transfer.idx,
  };
}

function bitcoinMovement(transaction, at) {
  const net = units(transaction.received) - units(transaction.sent);
  const incoming = net > 0n || (net === 0n && transaction.transaction_type === 'Incoming');
  const fee = transaction.fee == null ? null : units(transaction.fee);
  const confirmedAt = transaction.confirmation_time?.timestamp;
  return {
    id: `btc:${transaction.txid}`, assetId: BTC.assetId, ticker: BTC.ticker, precision: BTC.precision,
    direction: incoming ? 'in' : 'out', amount: String(incoming ? net : atLeastZero(-net - (fee ?? 0n))),
    feeSats: incoming || fee === null ? null : String(fee),
    state: confirmedAt ? 'done' : 'confirming', at: confirmedAt ? confirmedAt * 1000 : at,
    txid: transaction.txid, proposalId: null, canClose: false,
  };
}

const proposalTime = p => Date.parse(p.sendStartedAt || p.createdAt) || 0;
const isAssetProposal = p => p.rail === 'rgb' && !!p.assetId;

function unlistedMovement(proposal, assets, now) {
  const state = UNLISTED_STATES[proposal.status];
  if (!state || (proposal.status === 'failed' && !proposal.sendStartedAt)) return null;
  const asset = isAssetProposal(proposal) ? assets.find(a => a.assetId === proposal.assetId) : null;
  return {
    id: `proposal:${proposal.id}`,
    assetId: isAssetProposal(proposal) ? proposal.assetId : BTC.assetId,
    ticker: isAssetProposal(proposal) ? asset?.ticker || cleanTicker(proposal.ticker) : BTC.ticker,
    precision: isAssetProposal(proposal) ? proposal.precision : BTC.precision,
    direction: 'out', amount: String(units(isAssetProposal(proposal) ? proposal.baseUnits : proposal.amountSats)), feeSats: null,
    state, at: proposalTime(proposal), txid: proposal.txid || null, proposalId: proposal.id, canClose: isClosable(proposal, now),
  };
}

// The rule of rails/rgb-bitcoin.mjs: the node does not list recipients, so a send that lost its answer is recognised by its amount.
function findInterruptedSends(proposals, transactions) {
  const isLookedFor = (p, t) => t.transaction_type === 'SendBtc' && t.sent - t.received - t.fee === p.amountSats && t.fee <= p.feeLimitSats && !p.earlierTxids?.includes(t.txid) && !proposals.some(x => x.txid === t.txid);
  const found = new Map();
  for (const p of proposals.filter(x => x.rail === 'rgb-bitcoin' && !x.txid && ['executing', 'unknown'].includes(x.status))) {
    const matches = transactions.filter(t => isLookedFor(p, t));
    if (matches.length === 1) found.set(matches[0].txid, p.id);
  }
  return found;
}

// Asset rows absorb the bitcoin transaction that carried them, and keep its fee.
export function mergeMovements({ transfers, transactions, proposals, assets, at }) {
  const byTxid = new Map(transactions.map(t => [t.txid, t]));
  const unmatched = new Set(proposals);
  const take = match => {
    const found = [...unmatched].find(match);
    if (found) unmatched.delete(found);
    return found;
  };
  const sentAs = (row, match) => (row.direction === 'out' ? take(p => isAssetProposal(p) && p.assetId === row.assetId && match(p)) : undefined);
  const listed = transfers.filter(Boolean);
  const byTransaction = new Map(listed.map(row => [row, sentAs(row, p => !!p.txid && p.txid === row.txid)]));
  const assetRows = listed.map(transfer => {
    const { recipientId, idx, ...row } = transfer;
    const proposal = byTransaction.get(transfer) || sentAs(row, p => !p.txid && p.to === recipientId && !p.earlierTransfers?.includes(idx));
    const fee = byTxid.get(row.txid)?.fee ?? proposal?.feePaidSats;
    return { ...row, proposalId: proposal?.id || null, feeSats: row.direction === 'out' && fee != null ? String(units(fee)) : null };
  });
  const carried = new Set(assetRows.map(row => row.txid).filter(Boolean));
  const interrupted = findInterruptedSends(proposals, transactions);
  const bitcoinRows = transactions.filter(t => !carried.has(t.txid)).map(transaction => {
    const proposal = take(p => (!!p.txid && p.txid === transaction.txid) || interrupted.get(transaction.txid) === p.id);
    const row = bitcoinMovement(transaction, proposal ? proposalTime(proposal) : at);
    // Until the engine settles it, the payment stays to be checked, in one row only.
    return { ...row, proposalId: proposal?.id || null, ...(proposal && !proposal.txid ? { state: 'uncertain' } : {}) };
  });
  const unlisted = [...unmatched].filter(p => !p.txid || !carried.has(p.txid)).map(p => unlistedMovement(p, assets, at)).filter(Boolean);
  return [...assetRows, ...bitcoinRows, ...unlisted].sort((a, b) => b.at - a.at).slice(0, MAX_MOVEMENTS);
}

const listedAssets = listed => Object.values(listed || {}).filter(Array.isArray).flat().map(token => ({ ...describeToken(token), balance: token.balance || {} }));

function tokenBalance({ balance }) {
  const spendable = units(balance.spendable ?? 0);
  return { spendable: String(spendable), reserved: String(atLeastZero(units(balance.settled ?? 0) - spendable)) };
}

function balances(btc, tokens, movements) {
  const vanilla = units(btc.vanilla?.spendable ?? 0), future = units(btc.vanilla?.future ?? 0);
  const incomingOf = assetId => movements
    .filter(m => m.assetId === assetId && m.direction === 'in' && (m.state === 'waiting' || m.state === 'confirming'))
    .reduce((sum, m) => sum + BigInt(m.amount), 0n);
  // The node counts unconfirmed bitcoin as spendable, so only the rest is still incoming.
  const bitcoin = { ...BTC, spendable: String(vanilla), incoming: String(atLeastZero(future - vanilla)), reserved: String(units(btc.colored?.spendable ?? 0)) };
  const rows = [...tokens].sort((a, b) => catalogRank(a.asset.assetId) - catalogRank(b.asset.assetId)).map(({ asset, balance }) => {
    const { balance: _, ...description } = asset;
    return { ...description, spendable: balance.spendable, incoming: String(incomingOf(asset.assetId)), reserved: balance.reserved };
  });
  return [bitcoin, ...rows];
}

/**
 * How each of these contracts was verified. A node that does not answer leaves them to be verified.
 * @param {string | null} nodeUrl @param {string[]} assetIds
 * @param {{ compared: Map<string, number>, fetchImpl?: typeof fetch, timeoutMs?: number }} options
 */
export async function readVerifications(nodeUrl, assetIds, { compared, fetchImpl = fetch, timeoutMs = TIMEOUTS.node }) {
  const request = nodeUrl ? rlnRequest(nodeUrl, fetchImpl) : null;
  /** @type {Map<string, any>} */
  const verifications = new Map();
  await Promise.all(assetIds.map(async assetId => {
    const known = verificationOf(assetId, { compared }), isSettled = known?.method === 'catalog' || !request;
    const transfers = isSettled ? null : await withDeadline(listNodeTransfers(request, assetId), timeoutMs, 'the RGB node').catch(() => null);
    verifications.set(assetId, verificationOf(assetId, { transfers, compared }));
  }));
  return verifications;
}

/**
 * The token of a payment under review. Without an answer from the node it holds only what the payment says.
 * @param {string | null} nodeUrl @param {{ assetId: string, ticker?: string | null, precision: number }} payment
 * @param {{ compared: Map<string, number>, fetchImpl?: typeof fetch, timeoutMs?: number }} options
 */
export async function readToken(nodeUrl, { assetId, ticker, precision }, options) {
  const { fetchImpl = fetch, timeoutMs = TIMEOUTS.node } = options;
  const listed = nodeUrl
    ? await withDeadline(rlnRequest(nodeUrl, fetchImpl)('/listassets', { filter_asset_schemas: [] }), timeoutMs, 'the RGB node').then(listedAssets).catch(() => [])
    : [];
  const { balance: _, ...token } = listed.find(asset => asset.assetId === assetId) || { ...describeToken({ asset_id: assetId, ticker, precision }), balance: null };
  return { ...token, verification: (await readVerifications(nodeUrl, [assetId], options)).get(assetId) };
}

/**
 * Reads the node once. `readSends` is called after the node has answered, so the proposals are never older than its lists.
 * @param {string} nodeUrl
 * @param {{ compared: Map<string, number>, readSends?: () => any[], fetchImpl?: typeof fetch, now?: () => number, timeouts?: { node?: number, refresh?: number } }} options
 */
export async function readNodeWallet(nodeUrl, { compared, readSends = () => [], fetchImpl = fetch, now = Date.now, timeouts = {} }) {
  const limits = { ...TIMEOUTS, ...timeouts };
  const request = rlnRequest(nodeUrl, fetchImpl);
  const ask = (route, body, ms = limits.node) => withDeadline(request(route, body), ms, `the RGB node (${route})`);
  // A failed refresh only leaves the states as the node last saw them.
  await ask('/refreshtransfers', { filter: [], skip_sync: false }, limits.refresh).catch(() => {});
  const errors = [];
  const optional = promise => promise.catch(error => { errors.push(error.message); return null; });
  const [btc, listed, history, identity] = await Promise.all([
    ask('/btcbalance', { skip_sync: false }),
    ask('/listassets', { filter_asset_schemas: [] }),
    optional(ask('/listtransactions', { skip_sync: false })),
    withDeadline(readNodeKey(nodeUrl, fetchImpl), limits.node, 'the RGB node (/nodeinfo)').catch(() => null),
  ]);
  const tokens = (await Promise.all(listedAssets(listed).map(async listedAsset => {
    const rows = await optional(withDeadline(listNodeTransfers(request, listedAsset.assetId), limits.node, 'the RGB node (/listtransfers)'));
    const asset = { ...listedAsset, verification: verificationOf(listedAsset.assetId, { transfers: rows, compared }) };
    // Anyone can send a token with numbers that cannot be read exactly: it must not hide the others.
    try { return { asset, balance: tokenBalance(asset), transfers: (rows || []).map(row => assetMovement(asset, row)) }; }
    catch (error) { errors.push(`${asset.assetId}: ${error.message}`); return null; }
  }))).filter(Boolean);
  const sends = readSends().filter(p => SEND_RAILS.has(p.rail) && (!identity || !p.wallet || p.wallet === identity || p.wallet === nodeUrl));
  const movements = mergeMovements({
    transfers: tokens.flatMap(token => token.transfers), transactions: history?.transactions || [], proposals: sends, assets: tokens.map(({ asset }) => asset), at: now(),
  });
  return { assets: balances(btc, tokens, movements), movements, sends, errors };
}
