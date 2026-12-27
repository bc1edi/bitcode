// One read-only summary for the Wallet page (docs/plans/desktop-wallet-contract.md).
// Every source has its own time limit and fails alone, so the page always gets an answer.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { resolveNetwork } from '../../src/bitcoin/network.mjs';
import { wallet as bitcoinWallet } from '../../src/bitcoin/wallet.mjs';
import { financeStatus, isClosable, isClosedUnlisted } from '../../src/finance/engine.mjs';
import { proposalFields, sendReview } from '../../src/finance/review.mjs';
import { listNodeTransfers, rlnRequest } from '../../src/rgb/node-api.mjs';
import { createPriceReader } from './prices.mjs';
import { fail } from './primitives.mjs';

export const MUTINYNET_HEIGHT_URL = 'https://mutinynet.com/api/blocks/tip/height';
const HEIGHT_TOLERANCE = 20;
const CACHE_MS = 5 * 60_000;
const MAX_MOVEMENTS = 50;
const TIMEOUTS = { node: 10_000, refresh: 8000, reconcile: 15_000, fix: 4000, price: 8000, height: 5000 };

// The same KaleidoSwap test USDT contracts as the phone (TokenCatalog.kt).
const TEST_USDT = [
  'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo',
  'rgb:lX~ToKsO-Iup7dJ5-UM794sA-9WD21ge-VHYzBGb-E9PA_h0',
];
const BTC = { assetId: 'btc', ticker: 'BTC', name: 'Bitcoin', precision: 8, source: 'bitcoin' };
const SEND_RAILS = new Set(['rgb', 'rgb-bitcoin']);
// A proposal saved by an earlier version may lack the figures the review shows.
const isReviewable = p => p.feeLimitSats != null && (p.rail === 'rgb-bitcoin' ? p.balanceSats : p.spendableBaseUnits) != null;
const UNSETTLED = new Set(['executing', 'submitted', 'unknown']);
const ASSET_STATES = { Initiated: 'waiting', WaitingCounterparty: 'waiting', WaitingBroadcast: 'waiting', WaitingConfirmations: 'confirming', Settled: 'done', Failed: 'failed' };
// A send that left the computer, or may have, but that the node does not list yet.
const UNLISTED_STATES = { executing: 'uncertain', unknown: 'uncertain', submitted: 'waiting', failed: 'failed' };

async function withDeadline(work, ms, label) {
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
    ticker: isAssetProposal(proposal) ? asset?.ticker || proposal.ticker || '' : BTC.ticker,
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

const listedAssets = listed => Object.values(listed || {}).filter(Array.isArray).flat().map(a => ({
  assetId: a.asset_id, ticker: a.ticker || a.name, name: a.name, precision: a.precision,
  source: TEST_USDT.includes(a.asset_id) ? 'kaleidoswap-test' : 'unknown', balance: a.balance || {},
}));
const catalogRank = assetId => { const index = TEST_USDT.indexOf(assetId); return index < 0 ? TEST_USDT.length : index; };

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

const unavailable = (status, extra = {}) => ({
  status, network: null, nodeUrl: null, fix: null, error: null, assets: [], movements: [],
  canReceive: false, canSpend: false, spendBlockers: [], openProposal: null, ...extra,
});

export function createWalletOverview({
  home, config, rgb, finance, settings, fetchImpl = fetch, publicFetch = fetch, now = Date.now, timeouts = {},
}) {
  const limits = { ...TIMEOUTS, ...timeouts };
  const root = path.join(home, 'desktop');
  const price = createPriceReader({ fetchImpl: publicFetch, enabled: () => settings.showEuro, now, timeoutMs: limits.price });
  let tip = null;

  async function mutinynetHeight() {
    if (tip && now() - tip.readAt < CACHE_MS) return tip.height;
    const signal = AbortSignal.timeout(limits.height);
    const response = await withDeadline(publicFetch(MUTINYNET_HEIGHT_URL, { method: 'GET', credentials: 'omit', signal }), limits.height, 'mutinynet.com');
    const text = String(await withDeadline(response.text(), limits.height, 'mutinynet.com')).trim();
    if (!response.ok || !/^\d+$/.test(text)) throw new Error('mutinynet.com did not report a height');
    tip = { height: Number(text), readAt: now() };
    return tip.height;
  }

  async function provenNetwork(env) {
    if (env.network !== 'signetcustom' || !Number.isSafeInteger(env.height)) return env.network;
    try { return Math.abs(await mutinynetHeight() - env.height) <= HEIGHT_TOLERANCE ? 'mutinynet' : env.network; }
    catch { return env.network; }
  }

  // Null policy also when the financial state cannot be read: spending then stays blocked.
  function financialState() {
    try { return financeStatus({ root }); }
    catch (error) { return { policy: null, proposals: [], error: error.message }; }
  }

  // A closed send is looked up every time: if the node lists it, it must count again in the limits.
  async function reconcileSends(refresh) {
    const sends = financialState().proposals.filter(p => SEND_RAILS.has(p.rail));
    const open = [...sends.filter(p => refresh && UNSETTLED.has(p.status)), ...sends.filter(isClosedUnlisted)];
    const all = (async () => {
      for (const { id } of open) await Promise.resolve(finance.methods['finance.rgb.reconcile']({ proposalId: id })).catch(() => {});
    })();
    await withDeadline(all, limits.reconcile, 'reconciliation').catch(() => {});
  }

  async function nodeFailure(error) {
    if (error.code === 'RGB_UNAVAILABLE' && !error.nodeUrl) return unavailable('not_configured', { error: error.message });
    const status = ['locked', 'uninitialized', 'busy', 'stopped'].includes(error.status) ? error.status : 'error';
    const nodes = await withDeadline(rgb.nodes(), limits.fix, 'the node list').catch(() => []);
    return unavailable(status, { nodeUrl: error.nodeUrl || null, fix: nodes.find(n => n.configured)?.fix || null, error: error.message });
  }

  async function computer(refresh) {
    let env;
    try { env = await withDeadline(rgb.verify(), limits.node, 'the RGB node'); }
    catch (error) { return nodeFailure(error); }
    if (env.environment !== 'test') {
      return unavailable('not_test', { network: env.network, nodeUrl: env.nodeUrl, spendBlockers: [env.environment === 'production' ? 'production' : 'unverified'] });
    }
    try { return await readyWallet(env, refresh); }
    catch (error) { return unavailable('error', { nodeUrl: env.nodeUrl, error: error.message }); }
  }

  async function readyWallet(env, refresh) {
    await reconcileSends(refresh);
    const request = rlnRequest(env.nodeUrl, fetchImpl);
    const ask = (route, body, ms = limits.node) => withDeadline(request(route, body), ms, `the RGB node (${route})`);
    // A failed refresh only leaves the states as the node last saw them.
    await ask('/refreshtransfers', { filter: [], skip_sync: false }, limits.refresh).catch(() => {});
    const errors = [];
    const optional = promise => promise.catch(error => { errors.push(error.message); return null; });
    const [btc, listed, history, identity] = await Promise.all([
      ask('/btcbalance', { skip_sync: false }),
      ask('/listassets', { filter_asset_schemas: [] }),
      optional(ask('/listtransactions', { skip_sync: false })),
      withDeadline(fetchImpl(new URL('/nodeinfo', env.nodeUrl), { signal: AbortSignal.timeout(limits.node) }).then(r => (r.ok ? r.json() : null)), limits.node, 'the RGB node (/nodeinfo)')
        .then(info => info?.pubkey || null).catch(() => null),
    ]);
    const tokens = (await Promise.all(listedAssets(listed).map(async asset => {
      const rows = await optional(withDeadline(listNodeTransfers(request, asset.assetId), limits.node, 'the RGB node (/listtransfers)'));
      // Anyone can send a token with numbers that cannot be read exactly: it must not hide the others.
      try { return { asset, balance: tokenBalance(asset), transfers: (rows || []).map(row => assetMovement(asset, row)) }; }
      catch (error) { errors.push(`${asset.assetId}: ${error.message}`); return null; }
    }))).filter(Boolean);
    const assets = tokens.map(({ asset }) => asset), transfers = tokens.flatMap(token => token.transfers);

    const state = financialState();
    if (state.error) errors.push(state.error);
    const proposals = state.proposals.filter(p => SEND_RAILS.has(p.rail) && (!identity || !p.wallet || p.wallet === identity || p.wallet === env.nodeUrl));
    const movements = mergeMovements({ transfers, transactions: history?.transactions || [], proposals, assets, at: now() });
    const open = proposals.filter(p => p.status === 'prepared' && Date.parse(p.expiresAt) > now() && isReviewable(p)).at(-1);
    const spendBlockers = state.policy ? [] : ['no_policy'];
    return {
      status: 'ready', network: await provenNetwork(env), nodeUrl: env.nodeUrl, fix: null, error: errors[0] || null,
      assets: balances(btc, tokens, movements), movements,
      canReceive: true, canSpend: !spendBlockers.length, spendBlockers,
      openProposal: open ? { ...open, origin: open.origin === 'agent' ? 'agent' : 'user', fields: proposalFields(open), review: sendReview(open) } : null,
    };
  }

  // The list of linked phones holds public data only. An unreadable list is not an empty one.
  function phone() {
    const empty = { at: null, assets: [], movements: [] };
    let devices;
    try { devices = JSON.parse(readFileSync(path.join(root, 'lan-devices.json'), 'utf8')).devices; }
    catch (error) { return { status: error.code === 'ENOENT' ? 'not_linked' : 'not_shared', name: null, ...empty }; }
    if (!Array.isArray(devices) || !devices.length) return { status: 'not_linked', name: null, ...empty };
    const latest = [...devices].sort((a, b) => b.lastAccessAt - a.lastAccessAt)[0];
    return { status: 'not_shared', name: typeof latest.name === 'string' ? latest.name : null, ...empty };
  }

  // Reading its balance would send its addresses to a public indexer: only the Node page does it.
  function oldWallet() {
    try {
      const network = resolveNetwork(config());
      return network.name === 'signet' && bitcoinWallet(network).exists() ? { network: 'signet', confirmedSats: null } : null;
    } catch { return null; }
  }

  return async function overview(params = {}) {
    const { refresh = false, ...unknown } = params;
    if (typeof refresh !== 'boolean' || Object.keys(unknown).length) throw fail('INVALID_PARAMS');
    const [wallet, quote] = await Promise.all([computer(refresh), price.read().catch(() => null)]);
    return { at: now(), computer: wallet, phone: phone(), policy: financialState().policy, oldWallet: oldWallet(), price: quote };
  };
}
