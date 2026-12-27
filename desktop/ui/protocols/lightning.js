// Lightning: node, channels and test payments of an invoice.
export function createLightning({ V, h, api, toast, guard, t, confirmAction, sats, short, envChip, load, evidence, cannotSend, statusCard, rerender }) {
  function page(d) {
    const out = [];
    if (d.env?.status === 'connected' && d.node) out.push(h('div', { class: 'fgrid' },
      h('div', { class: 'card balance' }, h('div', { class: 'brow' }, h('span', { class: 'blabel' }, `${t('fin_channels')} · ${d.node.alias || ''}`), envChip(d.env)),
        h('div', { class: 'bbig num' }, sats(d.balance.localSats), h('span', { class: 'unit' }, 'sat')),
        h('div', { class: 'bsub num' }, `${t('fin_remote')} ${sats(d.balance.remoteSats)} · on-chain ${sats(d.balance.onchainSats)}`), evidence(d.env)),
      h('div', { class: 'card' }, h('h3', {}, t('fin_node')), h('dl', { class: 'kv' }, [['pubkey', short(d.node.pubkey)], ['synced', String(d.node.synced)], [t('fin_height'), d.node.height], ['peers', d.node.peers], [t('fin_activeCh'), d.node.active]].map(([k, v]) => [h('dt', {}, k), h('dd', { class: 'mono' }, v)])))),
      d.channels?.length ? h('div', { class: 'card flush' }, h('h3', { class: 'pad' }, t('fin_channels')), h('table', { class: 'list' }, h('tr', {}, h('th', {}, 'peer'), h('th', {}, t('fin_capacity')), h('th', {}, t('fin_local')), h('th', {}, t('fin_remote')), h('th', {}, t('state'))),
        d.channels.map(c => h('tr', {}, h('td', { class: 'num' }, short(c.peer)), h('td', { class: 'num' }, sats(c.capacity)), h('td', { class: 'num up' }, sats(c.local)), h('td', { class: 'num' }, sats(c.remote)), h('td', {}, h('span', { class: `chip ${c.active ? 'ok' : ''}` }, c.active ? 'active' : 'inactive')))))) : null,
      payInvoicePanel(d), invoiceProposals(d));
    else out.push(statusCard(d, 'lightning'));
    return out;
  }
  function payInvoicePanel(d) {
    if (!d.canSpend) return cannotSend(d, 'fin_payInvoice');
    if (V.proposal?.rail === 'lightning') {
      const p = V.proposal;
      return h('div', { class: 'card review' }, h('h3', {}, '✋ ', t('fin_review')),
        h('dl', { class: 'kv big' }, [[t('fin_network'), p.network], [t('fin_to'), p.to], [t('fin_amount'), `${sats(p.amountSats)} sat`], [t('fin_feeLimit'), `≤ ${sats(p.feeLimitSats)} sat`],
          [t('fin_total'), `≤ ${sats(p.amountSats + p.feeLimitSats)} sat`], ...(p.description ? [[t('fin_description'), p.description]] : []), [t('fin_paymentHash'), p.paymentHash],
          [t('fin_expires'), new Date(p.expiresAt).toLocaleTimeString()], ['id', p.id]].map(([k, val]) => [h('dt', {}, k), h('dd', { class: 'mono' }, val)])),
        h('p', { class: 'status' }, t('fin_lnReviewNote')),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onClick: guard(async () => {
          if (!await confirmAction({ title: `${t('fin_confirmPay')} ${sats(p.amountSats)} sat?`, body: `→ ${short(p.to)}`, confirmLabel: t('fin_confirmPayBtn') })) return;
          const r = await api('finance.lightning.execute', { proposalId: p.id, confirmedId: p.id }); V.proposal = null; toast(t('fin_st_' + r.status)); await load('lightning');
        }) }, t('fin_confirmPayBtn')), h('button', { class: 'btn', onClick: () => { V.proposal = null; rerender(); } }, t('cancel'))));
    }
    const f = V.payForm;
    return h('div', { class: 'card' }, h('h3', {}, t('fin_payInvoice')),
      h('div', { class: 'form tight' },
        h('label', {}, t('fin_invoice')), h('input', { type: 'text', class: 'mono', value: f.invoice, placeholder: 'lntbs…', onInput: e => { f.invoice = e.target.value.trim(); } }),
        h('label', {}, t('fin_feeLimit')), h('input', { type: 'number', min: 0, class: 'num', value: f.maxFeeSats, onInput: e => { f.maxFeeSats = e.target.value; } })),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', onClick: guard(async () => {
        V.proposal = await api('finance.lightning.prepare', { invoice: f.invoice, maxFeeSats: f.maxFeeSats === '' ? '' : Number(f.maxFeeSats) }); rerender();
      }) }, t('fin_prepare')), h('span', { class: 'status' }, t('fin_lnPrepareNote'))));
  }
  function invoiceProposals(d) {
    if (!d.proposals?.length) return null;
    return h('div', { class: 'card flush' }, h('h3', { class: 'pad' }, t('fin_proposals')), h('table', { class: 'list' },
      h('tr', {}, h('th', {}, 'id'), h('th', {}, t('fin_to')), h('th', {}, t('fin_amount')), h('th', {}, t('fin_feeLimit')), h('th', {}, t('state')), h('th', {})),
      d.proposals.map(p => h('tr', {}, h('td', { class: 'num' }, p.id.slice(0, 10)), h('td', { class: 'num', title: p.to }, short(p.to)), h('td', { class: 'num' }, sats(p.amountSats)),
        h('td', { class: 'num' }, p.feePaidSats != null ? sats(p.feePaidSats) : `≤ ${sats(p.feeLimitSats)}`),
        h('td', {}, h('span', { class: `chip ${p.status === 'confirmed' ? 'ok' : ['unknown', 'rejected', 'failed'].includes(p.status) ? 'err' : 'warn'}` }, t(`fin_st_${p.status}`))),
        h('td', {}, ['submitted', 'unknown', 'executing'].includes(p.status) && p.sendStartedAt ? h('button', { class: 'btn sm', onClick: guard(async () => { const r = await api('finance.lightning.reconcile', { proposalId: p.id }); toast(`${t('fin_reconciled')} · ${t(`fin_st_${r.status}`)}`); await load('lightning'); }) }, t('fin_reconcile')) : null)))));
  }
  return page;
}
