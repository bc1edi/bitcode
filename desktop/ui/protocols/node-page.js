// The Node page: the programs behind the Wallet, their proofs, the old Signet wallet and the connections.
import { badge } from '../kit/feedback.js';
import { createBitcoin } from './bitcoin.js';
import { createConnections } from './connections.js';
import { createRgb } from './rgb.js';

const RGB_TONES = { connected: 'success', error: 'danger', stopped: 'neutral' };

export function createNodePage({ kit, parts, wallet, nodeView, rerender, openPage }) {
  const { V, h, t, load, loadingCard, fixButton } = kit, { page, heading, flowHeader, section, network, squareButton, button, glyph, mark, when, capital, fill, bitcoin, readOnly } = parts;
  const connections = createConnections({ kit, parts });
  const details = { rgb: createRgb({ ...kit, tokenName: verifiedName }), old: createBitcoin(kit) };
  const overview = () => wallet.state.data;

  // The technical view keeps the rule of the Wallet: a token is named only when its identifier is verified.
  function verifiedName(assetId) {
    const known = overview()?.computer.assets.find(asset => asset.assetId === assetId);
    return known && known.source !== 'unknown' ? `${known.ticker} · ${known.name}` : t('wa_unknownToken');
  }

  function bitcoinNodes() {
    const { loaded, instances, candidates } = nodeView.summary();
    const add = () => nodeView.focusForm(() => openPage('bitcoin'));
    const addButton = variant => button(t('nd_add'), { variant, glyph: 'plus', id: 'w-add-node', onClick: add });
    const card = (instance, index) => h('div', { class: 'wbox wpad wstack' }, h('div', { class: 'wph' }, h('div', { class: 'wtxt' }, h('b', {}, instance.id), h('p', {}, [instance.id === instance.network ? null : instance.network, t(`nd_${instance.mode}`)].filter(Boolean).join(' · '))),
      badge(h, { key: `node-home:${instance.id}`, tone: instance.tone, dot: true, label: instance.ready ? t('nd_ready') : instance.phase })), instance.progress,
    h('div', { class: 'wbtns' }, instance.hasExplorer ? button(t('nd_explorer'), { onClick: () => { nodeView.openExplorer(instance.id); openPage('bitcoin'); } }) : null, button(t('nd_manage'), { id: `w-manage-${instance.id}`, onClick: () => openPage('bitcoin') }), index === instances.length - 1 ? addButton('ghost') : null));
    const content = !loaded ? h('div', { class: 'wbox wpad', role: 'status' }, t('nd_loading'))
      : instances.length ? instances.map(card)
        : h('div', { class: 'wbox wpad wstack' }, h('div', {}, h('b', { class: 'wstrong' }, t('nd_none')), h('p', { class: 'wnote' }, candidates.length ? fill('nd_found', { name: candidates.map(candidate => candidate.network).join(', ') }) : t('nd_noneBody'))), h('div', {}, addButton('primary')));
    return section('n-bitcoin', t('nd_bitcoin'), {}, content);
  }

  function rgbNodes() {
    const nodes = V.data.rgb?.nodes;
    const row = node => h('li', { class: 'wmove wrgb' }, h('span', { class: 'wtile' }, glyph('server')), h('div', { class: 'wtxt' }, h('b', {}, node.name), h('p', {}, node.configured ? `${t('nd_usedByWallet')} ` : '', h('span', { class: 'mono' }, node.nodeUrl))),
      badge(h, { key: `rgb-home:${node.nodeUrl}`, tone: RGB_TONES[node.status] || 'warning', dot: true, label: capital(t(`fin_rgbState_${node.status}`)), title: node.error || '' }), node.fix ? fixButton(node.fix, node.nodeUrl, { onClose: readRgb }) : null,
      node.configured ? button(t('nd_details'), { variant: 'sm ghost', id: 'w-rgb-details', onClick: () => openPage('rgb') }) : null);
    return section('n-rgb', t('nd_rgb'), {}, !V.data.rgb ? h('div', { class: 'wbox wpad', role: 'status' }, t('nd_loading')) : nodes?.length ? h('ul', { class: 'wbox wlist' }, nodes.map(row)) : h('div', { class: 'wbox wpad' }, V.data.rgb.error || t('nd_rgbNone')),
      h('p', { class: 'wnote' }, t('nd_rgbNote')));
  }

  function proofs() {
    const env = V.data.rgb?.env;
    if (!V.data.rgb) return section('n-proofs', t('nd_proofs'), {}, h('div', { class: 'wbox wpad', role: 'status' }, t('nd_loading')));
    const isConnected = env?.status === 'connected', isTest = isConnected && env.environment === 'test', isMutinynet = isTest && overview()?.computer.network === 'mutinynet';
    const [title, body] = isMutinynet ? ['nd_proofMutinynet', 'nd_proofRule'] : isTest ? ['nd_proofTest', 'nd_proofTestBody'] : isConnected ? ['nd_proofReal', 'nd_proofRealBody'] : env?.status === 'not_configured' ? ['nd_proofNone', 'nd_proofNoneBody'] : ['nd_proofFailed', 'nd_proofFailedBody'];
    const rows = [...(env?.evidence || []).map(({ source, value }) => [source, value]), ...(env?.at ? [[t('nd_lastCheck'), capital(when(new Date(env.at).getTime()))]] : [])];
    return section('n-proofs', t('nd_proofs'), {}, h('div', { class: 'wbox' }, h('div', { class: 'wkeys' }, isTest ? mark('shield') : glyph('warning'), h('span', {}, h('b', {}, t(title)), ' ', t(body))),
      rows.length ? h('div', { class: 'wblock' }, h('dl', { class: 'wlines' }, rows.map(([source, value]) => parts.line(source, String(value), { wraps: true })))) : null));
  }

  function oldWallet() {
    if (!overview()?.oldWallet) return null;
    const { env, balance } = V.data.bitcoin || {}, confirmedSats = env?.environment === 'test' ? balance?.confirmedSats : null;
    return section('n-old', t('nd_oldTitle'), { extra: readOnly('nd_consultOnly') }, h('div', { class: 'wbox wpad wstack wphone' }, confirmedSats == null ? h('p', { class: 'wnote' }, t('nd_oldUnread')) : h('div', {}, h('p', { class: 'wnote' }, t('nd_oldBalance')), h('div', { class: 'wamount' }, bitcoin(confirmedSats), ' ', h('small', {}, 'BTC'))),
      h('p', { class: 'wnote' }, t('nd_oldBody')), h('div', { class: 'wbtns' }, button(t('nd_oldMovements'), { id: 'w-old', onClick: () => openPage('old') }))));
  }

  const readRgb = () => Promise.all([load('rgb', { quiet: true }), wallet.load()]).then(rerender);
  function home() {
    const root = page('node:home', '', h('header', { class: 'whead' }, heading(t('nd_title')), h('span', { class: 'wgrow' }), network(overview()?.computer.network), squareButton(t('wa_refresh'), 'refresh', { id: 'w-refresh', onClick: () => { nodeView.refreshSummary(rerender); readRgb(); } })),
      h('p', { class: 'lead' }, t('nd_lead')), h('div', { class: 'wnsecs' }, h('div', { class: 'wcols weven' }, bitcoinNodes(), rgbNodes()), h('div', { class: 'wcols weven' }, proofs(), oldWallet()),
        section('n-connections', t('nd_connections'), {}, connections())));
    nodeView.watch(root, rerender);
    return root;
  }
  function detail(name) {
    const protocol = name === 'old' ? 'bitcoin' : 'rgb', data = V.data[protocol];
    return page(`node:${name}`, 'fin', flowHeader(t(name === 'old' ? 'nd_oldTitle' : 'nd_rgb'), () => openPage('home')), h('div', { class: 'fbody' }, data ? details[name](data) : loadingCard()));
  }
  return { home, detail, readRgb };
}
