// Taproot Assets: read only.
import { emptyState } from '../kit/feedback.js';

export function createTaproot({ h, t, short, envChip, evidence, statusCard }) {
  return function page(d) {
    const out = [];
    if (d.env?.status === 'connected') out.push(h('div', { class: 'card flush' }, h('div', { class: 'brow pad' }, h('h3', {}, t('fin_assets')), envChip(d.env)),
      d.assets?.length ? h('table', { class: 'list' }, h('tr', {}, h('th', {}, t('fin_asset')), h('th', {}, 'id'), h('th', {}, t('fin_balance'))), d.assets.map(a => h('tr', {}, h('td', {}, a.name), h('td', { class: 'num' }, short(a.id)), h('td', { class: 'num' }, a.balance))))
        : emptyState(h, { key: 'taproot-assets', title: t('fin_noAssets'), description: t('fin_noAssetsP') }), h('div', { class: 'pad' }, evidence(d.env))));
    else out.push(statusCard(d, 'taproot'));
    return out;
  }
}
