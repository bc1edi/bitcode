// Liquid: read only.
export function createLiquid({ h, t, envChip, evidence, statusCard }) {
  return function page(d) {
    const out = [];
    if (d.env?.status === 'connected') out.push(h('div', { class: 'fgrid' },
      h('div', { class: 'card balance' }, h('div', { class: 'brow' }, h('span', { class: 'blabel' }, `Liquid · ${d.env.network}`), envChip(d.env)), h('div', { class: 'bempty' }, t('fin_liquidNoWallet')), evidence(d.env)),
      h('div', { class: 'card flush' }, h('h3', { class: 'pad' }, t('fin_blocks')), h('table', { class: 'list' }, h('tr', {}, h('th', {}, t('fin_height')), h('th', {}, 'tx'), h('th', {}, t('fin_date'))),
        (d.blocks || []).map(b => h('tr', {}, h('td', { class: 'num' }, b.height), h('td', { class: 'num' }, b.txs), h('td', { class: 'num' }, new Date(b.time).toLocaleTimeString())))))));
    else out.push(statusCard(d, 'liquid'));
    return out;
  }
}
