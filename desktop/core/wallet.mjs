// One read-only summary for the Wallet page (docs/plans/desktop-wallet-contract.md).
// Every source has its own time limit and fails alone, so the page always gets an answer.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { resolveNetwork } from '../../src/bitcoin/network.mjs';
import { wallet as bitcoinWallet } from '../../src/bitcoin/wallet.mjs';
import { financeStatus, isClosedUnlisted } from '../../src/finance/engine.mjs';
import { proposalFields, sendReview } from '../../src/finance/review.mjs';
import { SEND_RAILS, readNodeWallet, withDeadline } from '../../src/rgb/wallet.mjs';
import { createPriceReader } from './prices.mjs';
import { fail } from './primitives.mjs';

export const MUTINYNET_HEIGHT_URL = 'https://mutinynet.com/api/blocks/tip/height';
const HEIGHT_TOLERANCE = 20;
const CACHE_MS = 5 * 60_000;
const TIMEOUTS = { node: 10_000, refresh: 8000, reconcile: 15_000, fix: 4000, price: 8000, height: 5000 };

// A proposal saved by an earlier version may lack the figures the review shows.
const isReviewable = p => p.feeLimitSats != null && (p.rail === 'rgb-bitcoin' ? p.balanceSats : p.spendableBaseUnits) != null;
const UNSETTLED = new Set(['executing', 'submitted', 'unknown']);

const unavailable = (status, extra = {}) => ({
  status, network: null, nodeUrl: null, fix: null, error: null, assets: [], movements: [],
  canReceive: false, canSpend: false, spendBlockers: [], openProposal: null, ...extra,
});

export function createWalletOverview({
  home, config, rgb, finance, verifications, settings, fetchImpl = fetch, publicFetch = fetch, now = Date.now, timeouts = {},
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
    let state;
    const readSends = () => { state = financialState(); return state.proposals; };
    const { assets, movements, sends, errors } = await readNodeWallet(env.nodeUrl, { compared: verifications.read(), readSends, fetchImpl, now, timeouts: limits });
    const open = sends.filter(p => p.status === 'prepared' && Date.parse(p.expiresAt) > now() && isReviewable(p)).at(-1);
    const spendBlockers = state.policy ? [] : ['no_policy'];
    return {
      status: 'ready', network: await provenNetwork(env), nodeUrl: env.nodeUrl, fix: null, error: errors[0] || state.error || null,
      assets, movements,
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
