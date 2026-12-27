// Spending limits: read in one line, edited in place. What the user types stays in the draft across redraws.
const LIMITS = ['maxPaymentSats', 'dailyLimitSats', 'maxFeeSats', 'minReserveSats'];

export function checkLimits(draft) {
  const errors = {};
  for (const name of LIMITS) {
    const text = String(draft[name] ?? '').trim();
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) errors[name] = 'wa_errWhole';
    else if (Number(text) === 0 && name !== 'minReserveSats') errors[name] = 'wa_errPositive';
  }
  return errors;
}

export function createLimits({ parts, W, api, toast, errorText, refresh, rerender }) {
  const { h, t, fill, mark, glyph, button, sats, field } = parts;
  const draftFrom = policy => Object.fromEntries(LIMITS.map(name => [name, String(policy?.[name] ?? (name === 'minReserveSats' ? 0 : ''))]));
  function edit(policy) { W.limits = { open: true, draft: draftFrom(policy), errors: {}, saving: false }; }

  async function save(event) {
    event.preventDefault();
    const { limits } = W;
    limits.errors = checkLimits(limits.draft);
    const invalid = Object.keys(limits.errors)[0];
    if (invalid) { rerender(); document.getElementById(`w-limit-${invalid}`)?.focus(); return; }
    limits.saving = true; rerender();
    try { await api('finance.bitcoin.policy', Object.fromEntries(LIMITS.map(name => [name, Number(limits.draft[name])]))); }
    catch (error) { limits.saving = false; rerender(); toast(errorText(error), true); return; }
    toast(t('wa_limitsSaved'));
    // The form closes once the page has read the new limits: without them it would open again, empty.
    await refresh();
    W.limits = { open: true, draft: null };
    if (W.page === 'home') rerender();
  }

  function form(policy) {
    const { draft, errors, saving } = W.limits;
    return h('form', { class: 'wlimits', novalidate: true, onSubmit: save },
      LIMITS.map(name => field({ id: `w-limit-${name}`, label: t(`wa_${name}`), error: errors[name] && t(errors[name]),
        control: attributes => h('input', { ...attributes, type: 'text', inputmode: 'numeric', class: 'num', value: draft[name], onInput: event => { draft[name] = event.target.value; } }) })),
      h('p', { class: 'wnote wwide' }, t('wa_limitsHint')),
      h('div', { class: 'wbtns wwide' }, button(t('wa_saveLimits'), { variant: 'primary', type: 'submit', busy: saving }),
        policy ? button(t('cancel'), { variant: 'ghost', onClick: () => { W.limits = { open: true, draft: null }; rerender(); } }) : null));
  }
  const facts = policy => h('dl', { class: 'wfacts' }, LIMITS.map(name => h('div', {}, h('dt', {}, t(`wa_${name}`)), h('dd', {}, fill('wa_sats', { n: sats(policy[name]) })))),
    h('div', { class: 'wwide' }, h('span', { class: 'wnote' }, t('wa_limitsNote')), button(t('wa_editLimits'), { id: 'w-limits-edit', onClick: () => { edit(policy); rerender(); document.getElementById('w-limit-maxPaymentSats')?.focus(); } })));

  function view(policy) {
    if (!policy && !W.limits.draft) W.limits.draft = draftFrom(null);
    W.limits.errors ||= {};
    return h('details', { id: 'w-limits', open: W.limits.open, onToggle: event => { W.limits.open = event.currentTarget.open; } },
      h('summary', {}, mark('shield'), h('span', { class: 'wtxt' }, h('b', {}, t('wa_limits')), h('p', {}, policy ? fill('wa_limitsLine', { max: sats(policy.maxPaymentSats), day: sats(policy.dailyLimitSats) }) : t('wa_limitsMissing'))), glyph('chevronRight')),
      W.limits.draft ? form(policy) : facts(policy));
  }
  return { view, edit };
}
