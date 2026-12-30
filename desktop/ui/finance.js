// Composition of the two bitcoin pages: Wallet (receive, send, limits, other protocols) and Node (programs, proofs, connections).
import { createProtocolKit } from './protocols/kit.js';
import { connectionId, CONNECTED_PROTOCOLS } from './protocols/connections.js';
import { createProtocolList } from './protocols/list.js';
import { createNodePage } from './protocols/node-page.js';
import { createWalletView } from './wallet.js';

export { confirmedBalanceHistory } from './protocols/history.js';

export const viewName = view => (view === 'bitcoin' ? 'wallet' : view);

export function createFinanceView({ h, api, toast, guard, t, icon, errorText, copyText, language, showsEuro, currentView, showView, openRemote, rerender, openFixTerminal, nodeView, onTokenChange }) {
  const open = { wallet: 'home', node: 'home' };
  let started = false, readsBitcoin = false;
  const isShown = view => currentView() === view;
  const kit = createProtocolKit({ h, api, toast, guard, t, icon, openFixTerminal, openLimits: () => { openWallet(); wallet.openLimits(); }, rerender: () => {
    // The node manager redraws itself: a read finishing behind it must not reload its forms or its explorer.
    if (isShown('node') ? open.node !== 'bitcoin' : isShown('wallet') && open.wallet !== 'home') rerender();
  } });
  const go = (view, page) => { kit.forget(); open[view] = page; kit.V.protocol = page; showView(view); };
  function openWallet() { go('wallet', 'home'); }
  function openConnection(protocol) {
    openNode();
    const element = document.getElementById(connectionId(protocol));
    if (!element) return;
    element.open = true; element.scrollIntoView({ block: 'center' }); element.querySelector('summary').focus({ preventScroll: true });
  }
  function openNode() { start(); go('node', 'home'); }
  function openProtocols() { start(); go('wallet', 'protocols'); }
  function openProtocol(protocol) { go('wallet', protocol); if (!kit.V.data[protocol]) kit.load(protocol); }
  function openNodePage(page) {
    go('node', page);
    if (page === 'old') kit.load('bitcoin', { quiet: true });
  }

  const wallet = createWalletView({ h, t, api, toast, errorText, copyText, language, showsEuro, openFixTerminal, onTokenChange, linkPhone: openRemote, openProtocols, openNode,
    openOldWallet: () => { openNode(); document.getElementById('n-old')?.scrollIntoView({ block: 'center' }); },
    isShown: () => isShown('wallet') && open.wallet === 'home', rerender: () => { if (isShown('node') ? open.node === 'home' : isShown('wallet') && open.wallet === 'home') rerender(); } });
  const list = createProtocolList({ kit, parts: wallet.parts, goHome: openWallet, openList: openProtocols, openProtocol, openConnection });
  const node = createNodePage({ kit, parts: wallet.parts, wallet, nodeView, rerender, openPage: openNodePage });

  function start() {
    if (started) return;
    started = true;
    kit.readConnections();
    kit.load('rgb', { quiet: true });
    kit.loadAll(CONNECTED_PROTOCOLS.filter(protocol => protocol !== 'bitcoin'));
  }
  // The old wallet is looked up address by address on a public service, so only the Node page asks for it.
  function readBitcoin() {
    if (readsBitcoin) return;
    readsBitcoin = true;
    kit.load('bitcoin', { quiet: true });
  }
  const walletPage = () => (open.wallet === 'home' ? wallet.page() : open.wallet === 'protocols' ? list.list() : list.detail(open.wallet));
  function nodePage(redraw) {
    start(); readBitcoin();
    if (!wallet.state.data && !wallet.state.error) wallet.load();
    if (open.node === 'bitcoin') return nodeView.page(redraw, { onBack: () => openNodePage('home'), backLabel: t('wa_back') });
    return open.node === 'home' ? node.home() : node.detail(open.node);
  }
  // Back to the first page of a view, as when the user picks it in the sidebar.
  function reset(view) {
    if (view !== 'wallet' && view !== 'node') return;
    kit.forget(); kit.V.protocol = null; open[view] = 'home';
    if (view === 'wallet') wallet.reset(); else { nodeView.invalidate(); if (started) node.readRgb(); }
  }
  function onEvent(payload) {
    if (payload.type === 'environment.changed') toast(`${payload.protocol}: ${payload.from} → ${payload.to}`, payload.to !== 'test');
    if (payload.type === 'proposal' && isShown('wallet') && wallet.state.page === 'home') wallet.load();
  }
  // Something about a phone has changed: what it shares, its copies or a proposal.
  function onPhoneChange() { if (isShown('wallet') && wallet.state.page === 'home') wallet.reload(); }
  // A proposal in the chat shows the same price as the Wallet page, read in the same way.
  const lastPrice = () => wallet.state.data?.price ?? null;
  const readPrice = () => (wallet.state.data ? Promise.resolve() : wallet.load());
  return { walletPage, nodePage, reset, onEvent, onPhoneChange, lastPrice, readPrice, showPendingReview: wallet.showPendingReview };
}
