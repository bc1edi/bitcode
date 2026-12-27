// Technical view of the RGB node: identity, channels, assets and transfers. Payments start from the Wallet page.
import { badge, emptyState } from '../kit/feedback.js';
import { RGB_WAIT } from './kit.js';

const RGB_TRANSFER_TONES = { Settled: 'success', Failed: 'danger', WaitingConfirmations: 'confirming', WaitingCounterparty: 'pending' };
const RECHECK_MS = 5000;

export function createRgb({ V, h, api, toast, guard, t, sats, short, copy, envChip, load, evidence, statusCard, refreshButton, fixButton, tokenName }) {
  function rgbWaitCard(env) {
    return h('div', { class: 'card warnc' }, h('div', { class: 'brow' }, h('h3', {}, t(`fin_rgb_${env.status}`)), envChip(env)),
      h('p', {}, t(`fin_rgb_${env.status}P`).replace('{url}', env.nodeUrl)),
      h('div', { class: 'row' }, env.fix ? fixButton(env.fix, env.nodeUrl, { primary: true }) : null, refreshButton('rgb')),
      !env.fix && env.status !== 'busy' ? h('p', { class: 'status' }, t('fin_rgbNoFix')) : null,
      h('p', { class: 'status' }, t('fin_rgbAuto')),
      h('details', {}, h('summary', {}, t('fin_rgbDetails')), h('p', { class: 'mono' }, env.detail || env.error)));
  }
  // Polls only while this page is rendered: a page that is not shown never re-arms it.
  function recheckSoon() {
    if (V.rgbTimer) return;
    V.rgbTimer = setTimeout(() => { V.rgbTimer = null; if (V.protocol === 'rgb') load('rgb', { quiet: true }); }, RECHECK_MS);
  }
  function page(d) {
    const waiting = RGB_WAIT.has(d.env?.status) || (d.env?.status === 'error' && d.env.nodeUrl);
    if (waiting) recheckSoon();
    if (waiting) return [RGB_WAIT.has(d.env.status) ? rgbWaitCard(d.env) : statusCard(d, 'rgb')];
    if (d.env?.status !== 'connected') return [statusCard(d, 'rgb')];
    const top = h('div', { class: 'fgrid' },
      h('div', { class: 'card balance' },
        h('div', { class: 'brow' }, h('span', { class: 'blabel' }, `${t('fin_rgbNode')} · ${d.env.network}`), envChip(d.env)),
        h('div', { class: 'bbig num' }, sats(d.btc.vanillaSats), h('span', { class: 'unit' }, 'sat')),
        h('div', { class: 'bsub num' }, `${t('fin_rgbColored')} ${sats(d.btc.coloredSats)} sat`, d.btc.pendingSats ? h('span', { class: 'up' }, ` · +${sats(d.btc.pendingSats)} ${t('fin_inMempool')}`) : null),
        h('div', { class: 'row', style: 'margin-top:16px' }, refreshButton('rgb')),
        evidence(d.env)),
      h('div', { class: 'card' }, h('h3', {}, t('fin_node')),
        h('dl', { class: 'kv' }, [['pubkey', short(d.node.pubkey)], [t('fin_channels'), `${d.node.usableChannels} / ${d.node.channels}`], ['peers', d.node.peers],
          ['WDK', `${d.via.core} · ${d.via.wallet}`]].map(([k, v]) => [h('dt', {}, k), h('dd', { class: 'mono' }, v)]))));
    const assets = h('div', { class: 'card flush' }, h('h3', { class: 'pad' }, t('fin_assets')),
      d.assets.length ? h('table', { class: 'list' }, h('tr', {}, h('th', {}, t('fin_asset')), h('th', {}, 'id'), h('th', {}, t('fin_rgbSpendable')), h('th', {}, t('fin_rgbSettled')), h('th', {}, t('fin_rgbIncoming'))),
        d.assets.map(a => h('tr', {}, h('td', {}, tokenName(a.assetId)), h('td', { class: 'num', title: a.assetId, style: 'cursor:copy', onClick: () => copy(a.assetId, t('fin_idCopied')) }, short(a.assetId)),
          h('td', { class: 'num' }, a.spendable), h('td', { class: 'num' }, a.settled), h('td', { class: 'num' }, a.future !== a.settled ? a.future : '—'))))
        : emptyState(h, { key: 'rgb-assets', title: t('fin_noAssets'), description: t('fin_noAssetsP') }));
    const transfers = h('div', { class: 'card flush' }, h('h3', { class: 'pad' }, t('fin_rgbTransfers')),
      d.transfers.length ? h('table', { class: 'list' }, h('tr', {}, h('th', {}, t('fin_asset')), h('th', {}, t('fin_rgbKind')), h('th', {}, t('fin_amount')), h('th', {}, t('state')), h('th', {}, 'txid'), h('th', {}, t('fin_date'))),
        d.transfers.map(x => h('tr', {}, h('td', {}, transferToken(x.ticker, d.assets)), h('td', {}, x.kind), h('td', { class: `num ${/^Receive/.test(x.kind) ? 'up' : x.kind === 'Send' ? 'down' : ''}` }, x.amount),
          h('td', {}, badge(h, { key: `rgb-transfer:${x.ticker}:${x.txid || `${x.kind}:${x.amount}`}`, tone: RGB_TRANSFER_TONES[x.status] || 'pending', dot: true, label: x.status })),
          h('td', { class: 'num', title: x.txid || '', style: x.txid ? 'cursor:copy' : '', onClick: () => x.txid && copy(x.txid) }, x.txid ? short(x.txid) : '—'),
          h('td', { class: 'num' }, new Date(x.updatedAt).toLocaleString()))))
        : emptyState(h, { key: 'rgb-transfers', title: t('fin_noTxs'), description: t('fin_rgbNoTransfersP') }));
    return [top, assets, proposals(d), transfers, h('p', { class: 'status' }, t('fin_rgbHowTo'))];
  }
  // A transfer reports only a ticker, which any token can copy: it is trusted when every token with that ticker is verified.
  function transferToken(ticker, assets) {
    const names = new Set(assets.filter(a => (a.ticker || a.name) === ticker).map(a => tokenName(a.assetId)));
    return names.size === 1 ? [...names][0] : t('wa_unknownToken');
  }
  function proposals(d) {
    if (!d.proposals?.length) return null;
    return h('div', { class: 'card flush' }, h('h3', { class: 'pad' }, t('fin_proposals')), h('table', { class: 'list' },
      h('tr', {}, h('th', {}, 'id'), h('th', {}, t('fin_asset')), h('th', {}, t('fin_to')), h('th', {}, t('fin_amount')), h('th', {}, t('state')), h('th', {})),
      d.proposals.map(p => h('tr', {}, h('td', { class: 'num' }, p.id.slice(0, 10)), h('td', { title: p.assetId }, tokenName(p.assetId)),
        h('td', { class: 'num', title: p.to }, short(p.to)), h('td', { class: 'num' }, `${p.displayAmount} (${p.baseUnits})`),
        h('td', {}, h('span', { class: `chip ${p.status === 'confirmed' ? 'ok' : ['unknown', 'rejected', 'failed'].includes(p.status) ? 'err' : 'warn'}` }, t(`fin_st_${p.status}`))),
        h('td', {}, ['submitted', 'unknown', 'executing'].includes(p.status) && (p.txid || p.sendStartedAt)
          ? h('button', { class: 'btn sm', onClick: guard(async () => { const r = await api('finance.rgb.reconcile', { proposalId: p.id }); toast(`${t('fin_reconciled')} · ${t(`fin_st_${r.status}`)}`); await load('rgb'); }) }, t('fin_reconcile')) : null)))));
  }
  return page;
}
