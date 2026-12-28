// The Wallet page at rest: this computer, the phone, the other protocols and the limits.
import { graphBtc } from '../kit/graph-btc.js';
import { sat } from '../marks.js';
import { confirmedAssetHistory } from './balance-history.js';
import { amountText } from './format.js';
import { kindOf } from './tokens.js';

const SHOWN_MOVEMENTS = 3;
const HISTORY_HEIGHT = 112;
const TROUBLED = new Set(['locked', 'stopped', 'error', 'not_test', 'not_configured', 'uninitialized']);
const NOTICE_KEY = 'bitcode.signetNoticeSeen';
const noticeSeen = () => { try { return localStorage.getItem(NOTICE_KEY) === '1'; } catch { return false; } };
const rememberNotice = () => { try { localStorage.setItem(NOTICE_KEY, '1'); } catch {} };

export function createHome({ parts, W, limits, phone, actions }) {
  const { h, t, fill, glyph, mark, button, squareButton, clock, network, testLine, page, heading, alert, section, assetCard, movementList, language, sats, unitOf } = parts;
  const chartKeys = new Map();
  const chartKey = id => {
    if (!chartKeys.has(id)) chartKeys.set(id, {});
    return chartKeys.get(id);
  };
  const dateLocale = () => (language() === 'en' ? 'en-GB' : 'it-IT');
  const shortDate = time => new Date(time).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' });
  const longDate = time => new Date(time).toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

  function balanceCharts(computer) {
    const cards = computer.assets.map(asset => {
      const history = confirmedAssetHistory(asset, computer.movements, { error: computer.error });
      if (!history) return null;
      const isBtc = kindOf(asset) === 'btc';
      const label = t(isBtc ? 'wa_btcHistory' : 'wa_usdtHistory');
      const format = isBtc ? value => `${sats(value)} sat` : value => `${amountText(value, asset, language())} ${unitOf(asset)}`;
      return h('div', { class: 'gbtc-balance-card' },
        h('p', { class: 'gbtc-balance-head' }, label),
        graphBtc(h, {
          label, hint: t('wa_historyHint'), points: history, height: HISTORY_HEIGHT, axis: false, step: true, timeScale: true,
          playKey: chartKey(`${computer.network || ''}:${asset.assetId}`),
          series: [{ key: 'value', name: t('wa_historyBalance'), format, tone: 'accent' }],
          shortDate, longDate
        }));
    }).filter(Boolean);
    return cards.length ? h('div', { class: 'gbtc-balances' }, cards) : null;
  }

  function signetNotice(oldWallet) {
    if (!oldWallet || W.noticeSeen || noticeSeen()) return null;
    return alert({ className: 'wtop', lead: glyph('info'), title: t('wa_signetTitle'), body: t('wa_signetBody'), actions: [button(t('wa_openNode'), { onClick: actions.openOldWallet }),
      button(t('wa_understood'), { variant: 'ghost', onClick: () => { W.noticeSeen = true; rememberNotice(); actions.rerender(); document.querySelector('.w h1')?.focus(); } })] });
  }
  const nodeHint = () => h('p', { class: 'wnote' }, t('wa_nodeHint'), ' ', h('button', { type: 'button', class: 'wlink', onClick: actions.openNode }, t('nd_title')), '.');
  const technical = text => (text ? h('details', { class: 'wtech', id: 'w-technical' }, h('summary', {}, t('wa_details')), h('p', { class: 'mono' }, text)) : null);

  function trouble({ status, fix, nodeUrl, error }) {
    const fixLabel = { unlock: 'fin_rgbFix_unlock', init: 'fin_rgbFix_init', start: 'fin_rgbFix_start' }[fix] || 'wa_fixHere';
    const action = fix && nodeUrl ? button(t(fixLabel), { variant: 'primary', id: 'w-fix', onClick: () => actions.fix(fix, nodeUrl) })
      : status === 'not_configured' ? button(t('wa_openNode'), { variant: 'primary', onClick: actions.openNode }) : null;
    return [alert({ lead: status === 'locked' ? mark('key') : glyph('warning'), title: t(`wa_${status}Title`), body: t(`wa_${status}Body`), actions: action ? [action] : [] }),
      status === 'locked' ? h('p', { class: 'wnote' }, t('wa_lockedNote')) : status === 'not_configured' ? null : nodeHint(), status === 'locked' ? null : technical(error)];
  }

  function openProposal(proposal) {
    if (!proposal) return null;
    return alert({ lead: glyph('clock'), title: t(proposal.origin === 'agent' ? 'wa_openAgentTitle' : 'wa_openTitle'), body: fill('wa_openBody', { time: clock(proposal.review.expiresAt) }), actions: [button(t('wa_openReview'), { onClick: () => actions.openReview(proposal) })] });
  }
  function movements(computer) {
    // A payment still to check is never left behind "See all".
    const all = computer.movements, shown = W.showAll ? all : all.filter((movement, index) => index < SHOWN_MOVEMENTS || movement.state === 'uncertain');
    return [h('div', { class: 'wsec-h' }, h('h3', {}, t('wa_movements')), all.length > SHOWN_MOVEMENTS ? h('button', { type: 'button', class: 'wlink', id: 'w-all', 'aria-expanded': W.showAll ? 'true' : 'false', onClick: () => { W.showAll = !W.showAll; actions.rerender(); } }, t(W.showAll ? 'wa_seeLess' : 'wa_seeAll')) : null),
      movementList(shown, computer.assets, { closing: W.send.closing, onCheck: actions.checkSend, ...actions.closing })];
  }
  function ready(computer, price) {
    const isEmpty = !computer.movements.length && !computer.error && computer.assets.every(({ spendable, incoming, reserved }) => [spendable, incoming, reserved].every(value => BigInt(value) === 0n));
    const partial = computer.error ? [alert({ lead: glyph('warning'), title: t('wa_partialTitle'), body: t('wa_partialBody'), actions: [button(t('wa_retry'), { id: 'w-retry', onClick: actions.refresh })] }), technical(computer.error)] : null;
    const buttons = isEmpty ? h('div', { class: 'wpair wone' }, button(t('wa_receiveFirst'), { variant: 'primary big', glyph: 'receive', id: 'w-receive', disabled: !computer.canReceive, onClick: () => actions.openReceive('btc') }))
      : h('div', { class: 'wpair' }, button(t('wa_receive'), { variant: 'primary big', glyph: 'receive', id: 'w-receive', disabled: !computer.canReceive, onClick: () => actions.openReceive() }),
        button(t('wa_send'), { variant: 'big', glyph: 'send', id: 'w-send', onClick: () => actions.openSend() }));
    return [partial, openProposal(computer.openProposal), h('div', { class: 'wbox wassets' }, computer.assets.map(asset => assetCard(asset, price, { assets: computer.assets, onVerify: actions.verifyToken }))), balanceCharts(computer), buttons,
      isEmpty ? h('div', { class: 'wbox wempty' }, sat('hash', { size: 88 }), h('b', {}, t('wa_emptyTitle')), h('p', {}, t('wa_emptyBody')))
        : computer.movements.length ? movements(computer) : computer.error ? null : h('p', { class: 'wnote' }, t('wa_noMovements'))];
  }
  const computerSection = ({ computer, price }) => section('w-computer', t('wa_computer'), { lead: glyph('remote'), className: 'wmain' }, computer.status === 'ready' ? ready(computer, price) : trouble(computer));

  const more = policy => h('div', { class: 'wbox wmore' }, h('button', { type: 'button', class: 'wnav', id: 'w-protocols', onClick: actions.openProtocols },
    h('span', { class: 'wtile' }, glyph('layers')), h('span', { class: 'wtxt' }, h('b', {}, t('wa_protocols')), h('p', {}, t('wa_protocolsList'))), glyph('chevronRight')), limits.view(policy));

  return function home() {
    const { data, error, loading } = W, computer = data?.computer;
    const mood = error || (computer && (TROUBLED.has(computer.status) || computer.error)) ? 'concerned' : 'idle';
    const header = h('header', { class: 'whead' }, sat('hash', { size: 40, state: mood }), heading(t('wa_title')), h('span', { class: 'wgrow' }), network(computer?.network),
      squareButton(t('wa_refresh'), 'refresh', { id: 'w-refresh', 'aria-busy': loading ? 'true' : false, onClick: actions.refresh }));
    const failure = error ? [alert({ className: 'wtop', lead: glyph('warning'), title: t('wa_loadFailed'), body: error, actions: [button(t('wa_retry'), { id: 'w-retry-load', onClick: actions.refresh })] })] : null;
    if (!data) return page('wallet:home', '', header, failure || h('div', { class: 'wbox wpad', role: 'status' }, h('span', { class: 'typing' }, h('i'), h('i'), h('i')), ' ', t('wa_loading')));
    return page('wallet:home', '', header, computer.status === 'not_test' ? null : testLine(), failure, signetNotice(data.oldWallet), h('div', { class: 'wcols' }, computerSection(data), phone.view(data)), more(data.policy));
  };
}
