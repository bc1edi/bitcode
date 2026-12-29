// The Wallet page: one state for every step, so a redraw never loses what the user typed or the review on screen.
// Reads and payments follow docs/plans/desktop-wallet-contract.md; the main process decides what may be sent.
import { createHome } from './wallet/home.js';
import { createLimits } from './wallet/limits.js';
import { createParts } from './wallet/parts.js';
import { createPhoneSection, newPhoneState } from './wallet/phone.js';
import { createReceive } from './wallet/receive.js';
import { refusalKey } from './wallet/refusals.js';
import { createSend } from './wallet/send.js';
import { createTokenPanel } from './wallet/token-panel.js';

const RECHECK_MS = 5000, READY_RECHECK_MS = 30_000, MAX_TIMER_MS = 2_147_483_647;
const NEEDS_READY_WALLET = new Set(['receive', 'send']);

export function createWalletView({ h, t, api, toast, errorText, copyText, language, showsEuro, openFixTerminal, isShown, rerender, openNode, openOldWallet, openProtocols, linkPhone, onTokenChange = () => {} }) {
  const problemText = error => { const key = refusalKey(error?.message); return key ? t(key) : errorText(error); };
  const W = { page: 'home', data: null, error: null, loading: false, showAll: false, noticeSeen: false, phone: newPhoneState(), limits: { open: false, draft: null },
    receive: { assetId: null, requests: {}, asked: {}, error: null }, send: { assetId: null, drafts: {}, review: null, ownReviewId: null, outcome: null, checking: false, sending: false, failure: null, closing: null } };
  let recheckTimer = null, expiryTimer = null, reading = null;

  async function read(refresh) {
    W.loading = true;
    const overview = async () => { try { W.data = await api('wallet.overview', refresh ? { refresh: true } : {}); W.error = null; } catch (error) { W.error = errorText(error); } };
    await Promise.all([overview(), phone.read()]);
    W.loading = false;
  }
  // Only the resting page redraws by itself: a form or a review stays as the user left it.
  async function load({ refresh = false } = {}) {
    if (reading) { await reading; if (!refresh) return; }
    reading = read(refresh);
    try { await reading; } finally { reading = null; }
    if (W.page === 'home') rerender();
  }
  // A reading that started before a change still carries the old answer.
  async function reload() { if (reading) await reading; return load(); }
  const refresh = () => { const done = load({ refresh: true }); if (W.page === 'home') rerender(); return done; };
  function scheduleRecheck() {
    clearTimeout(recheckTimer);
    const isReady = W.data?.computer.status === 'ready' && !W.error;
    recheckTimer = setTimeout(() => { if (isShown() && W.page === 'home') load(); }, isReady ? READY_RECHECK_MS : RECHECK_MS);
  }
  function rerenderAt(time) {
    clearTimeout(expiryTimer);
    const wait = time == null ? 0 : time - Date.now();
    if (wait > 0 && wait < MAX_TIMER_MS) expiryTimer = setTimeout(rerender, wait);
  }

  function goHome() { W.page = 'home'; rerender(); load(); }
  function openLimits() {
    if (!W.limits.draft) limits.edit(W.data?.policy);
    W.limits.open = true; W.page = 'home'; rerender();
    document.getElementById('w-limits')?.scrollIntoView({ block: 'center' });
    document.getElementById('w-limit-maxPaymentSats')?.focus({ preventScroll: true });
  }
  const parts = createParts({ h, t, language, showsEuro });
  const openTokenPanel = createTokenPanel({ parts, api, copyText, errorText, onChanged: (assetId, verification) => {
    const asset = W.data?.computer.assets.find(listed => listed.assetId === assetId);
    if (asset) asset.verification = verification;
    if (reading) reload();
    onTokenChange();
    rerender();
  } });
  const verifyToken = asset => openTokenPanel(asset, W.data.computer.assets);
  const limits = createLimits({ parts, W, api, toast, errorText: problemText, refresh, rerender });
  const receive = createReceive({ parts, W, api, toast, copyText, errorText, rerender, rerenderAt, goHome, verifyToken });
  const send = createSend({ parts, W, api, toast, errorText: problemText, rerender, rerenderAt, goHome, openLimits, refresh, verifyToken });
  const phone = createPhoneSection({ parts, W, api, toast, errorText, rerender, reload, linkPhone, refresh });
  const home = createHome({ parts, W, limits, phone, actions: { verifyToken, rerender, refresh, openNode, openOldWallet, openProtocols, openReceive: receive.open, openSend: send.open, openReview: send.openReview, checkSend: send.recheck, closing: send.closing, fix: (action, nodeUrl) => openFixTerminal(action, nodeUrl, () => load()) } });
  const VIEWS = { home, receive: receive.view, ...send.views };

  function page() {
    if (!W.data && !W.error && !reading) load();
    if (NEEDS_READY_WALLET.has(W.page) && W.data?.computer.status !== 'ready') W.page = 'home';
    if (W.page === 'home') scheduleRecheck();
    return VIEWS[W.page]();
  }
  // A payment on its way keeps its page: leaving it must not hide the outcome.
  function reset() { if (!W.send.sending) W.page = 'home'; W.showAll = false; if (W.data) load(); }
  // Shows the payment that waits for a review, if there is one: only the button of that page sends it.
  async function showPendingReview() {
    await reload();
    const proposal = W.data?.computer.openProposal;
    if (proposal && isShown() && W.page === 'home') send.openReview(proposal);
  }
  return { page, reset, load, showPendingReview, reload, openLimits, parts, state: W };
}
