// The Wallet page at rest: this computer, the phone, the other protocols and the limits.
import { sat } from '../marks.js';

const SHOWN_MOVEMENTS = 3;
const TROUBLED = new Set(['locked', 'stopped', 'error', 'not_test', 'not_configured', 'uninitialized']);
const NOTICE_KEY = 'bitcode.signetNoticeSeen';
const noticeSeen = () => { try { return localStorage.getItem(NOTICE_KEY) === '1'; } catch { return false; } };
const rememberNotice = () => { try { localStorage.setItem(NOTICE_KEY, '1'); } catch {} };

export function createHome({ parts, W, limits, actions }) {
  const { h, t, fill, glyph, mark, button, squareButton, when, clock, network, testLine, page, heading, alert, section, readOnly, assetCard, movementList } = parts;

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
    return [partial, openProposal(computer.openProposal), h('div', { class: 'wbox wassets' }, computer.assets.map(asset => assetCard(asset, price, { assets: computer.assets, onVerify: actions.verifyToken }))), buttons,
      isEmpty ? h('div', { class: 'wbox wempty' }, sat('hash', { size: 88 }), h('b', {}, t('wa_emptyTitle')), h('p', {}, t('wa_emptyBody')))
        : computer.movements.length ? movements(computer) : computer.error ? null : h('p', { class: 'wnote' }, t('wa_noMovements'))];
  }
  const computerSection = ({ computer, price }) => section('w-computer', t('wa_computer'), { lead: glyph('remote'), className: 'wmain' }, computer.status === 'ready' ? ready(computer, price) : trouble(computer));

  function phoneSection({ phone, price }) {
    const isShared = phone.status === 'shared';
    const invitation = (title, body, action) => h('div', { class: 'wbox wpad wstack' }, h('div', {}, h('b', { class: 'wstrong' }, title), h('p', { class: 'wnote' }, body)), action ? h('div', {}, action) : null);
    const content = isShared ? [h('div', { class: 'wbox wphone' }, h('div', { class: 'wassets' }, phone.assets.map(asset => assetCard(asset, price, { assets: phone.assets }))),
      h('div', { class: 'wkeys' }, mark('key'), h('span', {}, h('b', {}, t('wa_keysBold')), ' ', t('wa_keysBody')))),
    phone.movements.length ? [h('div', { class: 'wsec-h' }, h('h3', {}, t('wa_phoneMovements'))), movementList(phone.movements.slice(0, SHOWN_MOVEMENTS), phone.assets)] : null,
    phone.at ? h('p', { class: 'wnote' }, fill('wa_updated', { when: when(phone.at) })) : null]
      : phone.status === 'not_shared' ? invitation(phone.name ? fill('wa_phoneNotShared', { name: phone.name }) : t('wa_phoneNotSharedAnon'), t('wa_phoneNotSharedBody'))
        : invitation(t('wa_phoneNone'), t('wa_phoneNoneBody'), button(t('wa_linkPhone'), { onClick: actions.linkPhone }));
    return section('w-phone', t('wa_phone'), { lead: glyph('phone'), extra: isShared ? readOnly('wa_readOnly') : null }, content);
  }
  const more = policy => h('div', { class: 'wbox wmore' }, h('button', { type: 'button', class: 'wnav', id: 'w-protocols', onClick: actions.openProtocols },
    h('span', { class: 'wtile' }, glyph('layers')), h('span', { class: 'wtxt' }, h('b', {}, t('wa_protocols')), h('p', {}, t('wa_protocolsList'))), glyph('chevronRight')), limits.view(policy));

  return function home() {
    const { data, error, loading } = W, computer = data?.computer;
    const mood = error || (computer && (TROUBLED.has(computer.status) || computer.error)) ? 'concerned' : 'idle';
    const header = h('header', { class: 'whead' }, sat('hash', { size: 40, state: mood }), heading(t('wa_title')), h('span', { class: 'wgrow' }), network(computer?.network),
      squareButton(t('wa_refresh'), 'refresh', { id: 'w-refresh', 'aria-busy': loading ? 'true' : false, onClick: actions.refresh }));
    const failure = error ? [alert({ className: 'wtop', lead: glyph('warning'), title: t('wa_loadFailed'), body: error, actions: [button(t('wa_retry'), { id: 'w-retry-load', onClick: actions.refresh })] })] : null;
    if (!data) return page('wallet:home', '', header, failure || h('div', { class: 'wbox wpad', role: 'status' }, h('span', { class: 'typing' }, h('i'), h('i'), h('i')), ' ', t('wa_loading')));
    return page('wallet:home', '', header, computer.status === 'not_test' ? null : testLine(), failure, signetNotice(data.oldWallet), h('div', { class: 'wcols' }, computerSection(data), phoneSection(data)), more(data.policy));
  };
}
