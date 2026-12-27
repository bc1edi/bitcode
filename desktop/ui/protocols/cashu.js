// Cashu: mint, permission for a test mint, tokens sent and invoices paid.
export function createCashu({ V, h, api, toast, guard, t, confirmAction, sats, copy, envChip, load, evidence, cannotSend, statusCard, rerender }) {
  function page(d) {
    const out = [];
    if (d.env?.status === 'connected') {
      const allowed = d.allowList?.includes(d.mintUrl);
      out.push(h('div', { class: 'fgrid' },
        h('div', { class: 'card balance' }, h('div', { class: 'brow' }, h('span', { class: 'blabel' }, d.env.mint?.name || 'Mint'), envChip(d.env)),
          h('div', { class: 'bempty mono' }, d.mintUrl), h('p', {}, d.env.mint?.description || ''), h('p', { class: 'status' }, t('fin_cashuWallet')), evidence(d.env)),
        h('div', { class: 'card' }, h('h3', {}, t('fin_cashuTest')), h('p', {}, t('fin_cashuRule')),
          h('div', { class: 'row' }, h('button', { class: `btn ${allowed ? '' : 'primary'}`, onClick: guard(async () => { if (!allowed && !await confirmAction({ title: `${t('fin_allowConfirm')}?`, body: d.mintUrl, confirmLabel: t('fin_allow') })) return; await api('finance.cashuAllow', { mintUrl: d.mintUrl, allowed: !allowed }); await load('cashu'); }) }, allowed ? t('fin_disallow') : t('fin_allow'))),
          h('div', { class: 'status', style: 'margin-top:8px' }, `NUTs: ${(d.env.mint?.nuts || []).join(', ')}`))),
        cashuSpendPanel(d), cashuProposals(d));
    } else out.push(statusCard(d, 'cashu'));
    return out;
  }
  function cashuSpendPanel(d) {
    if (!d.canSpend) return cannotSend(d, 'fin_cashuSpend');
    if (V.proposal?.rail === 'cashu') {
      const p = V.proposal;
      return h('div', { class: 'card review' }, h('h3', {}, '✋ ', t('fin_review')),
        h('dl', { class: 'kv big' }, (p.fields || []).map(([k, val]) => [h('dt', {}, k), h('dd', { class: 'mono' }, val)])),
        h('p', { class: 'status' }, p.action === 'melt' ? t('fin_lnReviewNote') : t('fin_reviewNote')),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onClick: guard(async () => {
          if (!await confirmAction({ title: `${t('fin_confirmPay')} ${sats(p.amountSats)} sat (${p.action})?`, confirmLabel: t('fin_confirmPayBtn') })) return;
          const r = await api('finance.cashu.execute', { proposalId: p.id, confirmedId: p.id });
          V.proposal = null;
          V.cashuToken = r.token || null;
          toast(t('fin_st_' + r.status));
          await load('cashu');
        }) }, p.action === 'melt' ? t('fin_confirmPayBtn') : t('fin_confirmSendBtn')), h('button', { class: 'btn', onClick: () => { V.proposal = null; rerender(); } }, t('cancel'))));
    }
    const f = V.cashuForm;
    return h('div', { class: 'card' }, h('h3', {}, t('fin_cashuSpend')),
      V.cashuToken ? h('div', { class: 'card', style: 'margin-bottom:12px' },
        h('div', { class: 'brow' }, h('strong', {}, t('fin_cashuEmitted')), h('button', { class: 'btn sm', onClick: () => copy(V.cashuToken, t('copied')) }, t('copyL'))),
        h('div', { class: 'addr mono', onClick: () => copy(V.cashuToken, t('copied')) }, V.cashuToken)) : null,
      h('div', { class: 'form tight' },
        h('label', {}, t('fin_cashuAction')),
        h('select', { onChange: e => { f.action = e.target.value; rerender(); } },
          h('option', { value: 'send', selected: f.action === 'send' }, 'send'),
          h('option', { value: 'melt', selected: f.action === 'melt' }, 'melt')),
        ...(f.action === 'send'
          ? [h('label', {}, t('fin_amountSats')), h('input', { type: 'number', min: 1, class: 'num', value: f.amountSats, onInput: e => { f.amountSats = e.target.value; } }),
            h('label', {}, t('fin_cashuLocktime')), h('input', { type: 'number', min: 1, class: 'num', value: f.locktimeSeconds, onInput: e => { f.locktimeSeconds = e.target.value; } })]
          : [h('label', {}, t('fin_invoice')), h('input', { type: 'text', class: 'mono', value: f.invoice, placeholder: 'lntb…', onInput: e => { f.invoice = e.target.value.trim(); } }),
            h('label', {}, t('fin_feeLimit')), h('input', { type: 'number', min: 0, class: 'num', value: f.maxFeeSats, onInput: e => { f.maxFeeSats = e.target.value; } })])),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', onClick: guard(async () => {
        V.cashuToken = null;
        V.proposal = await api('finance.cashu.prepare', f.action === 'send'
          ? { action: 'send', amountSats: Number(f.amountSats), locktimeSeconds: f.locktimeSeconds === '' ? null : Number(f.locktimeSeconds) }
          : { action: 'melt', invoice: f.invoice, maxFeeSats: f.maxFeeSats === '' ? '' : Number(f.maxFeeSats) });
        rerender();
      }) }, t('fin_prepare')), h('span', { class: 'status' }, t('fin_lnPrepareNote'))));
  }
  function cashuProposals(d) {
    if (!d.proposals?.length) return null;
    return h('div', { class: 'card flush' }, h('h3', { class: 'pad' }, t('fin_proposals')), h('table', { class: 'list' },
      h('tr', {}, h('th', {}, 'id'), h('th', {}, t('fin_cashuAction')), h('th', {}, t('fin_amount')), h('th', {}, t('fin_fee')), h('th', {}, t('state')), h('th', {})),
      d.proposals.map(p => h('tr', {}, h('td', { class: 'num' }, p.id.slice(0, 10)), h('td', {}, p.action), h('td', { class: 'num' }, sats(p.amountSats)),
        h('td', { class: 'num' }, p.feePaidSats != null ? sats(p.feePaidSats) : p.feeLimitSats != null ? `≤ ${sats(p.feeLimitSats)}` : sats(p.feeSats ?? 0)),
        h('td', {}, h('span', { class: `chip ${p.status === 'confirmed' ? 'ok' : ['unknown', 'rejected', 'failed'].includes(p.status) ? 'err' : 'warn'}` }, t(`fin_st_${p.status}`))),
        h('td', {}, ['submitted', 'unknown', 'executing'].includes(p.status) && p.sendStartedAt ? h('button', { class: 'btn sm', onClick: guard(async () => { const r = await api('finance.cashu.reconcile', { proposalId: p.id }); toast(`${t('fin_reconciled')} · ${t(`fin_st_${r.status}`)}`); await load('cashu'); }) }, t('fin_reconcile')) : null)))));
  }
  return page;
}
