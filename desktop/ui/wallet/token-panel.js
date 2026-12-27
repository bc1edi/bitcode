// The panel behind "Verify": what the node knows about a contract, and the comparison only a person can make.
import { sat } from '../marks.js';
import { showPanel } from '../kit/overlays.js';
import { amountText } from './format.js';
import { imitationKey, isUnverified } from './tokens.js';

const FIELD = 'w-published';

export function createTokenPanel({ parts, api, copyText, errorText, onChanged }) {
  const { h, t, fill, glyph, mark, button, squareButton, when, capital, alert, field, line, language, shortNameOf } = parts;

  function verdict({ verification }) {
    const method = verification?.method || 'none', title = t(`wa_tk_${method}`);
    return h('div', { id: 'w-verdict', tabindex: '-1' }, alert({ className: verification ? 'wproven' : '', lead: verification ? mark('shield') : glyph('info'), title,
      body: verification?.at ? fill('wa_tk_comparedBody', { when: when(verification.at) }) : t(`wa_tk_${method}Body`) }));
  }
  function declared(asset) {
    const { issued, createdAt } = asset.contract, missing = t('wa_tk_missing'), row = (key, value) => line(t(key), h('bdi', {}, value), { wraps: true });
    return h('section', {}, h('h3', {}, t('wa_tk_declared')), h('dl', { class: 'wlines' }, row('wa_tk_name', asset.name || missing), row('wa_tk_ticker', asset.ticker || missing),
      row('wa_tk_issuedUnits', issued == null ? missing : amountText(issued, asset, language())), row('wa_tk_decimals', String(asset.precision)), row('wa_tk_createdAt', createdAt == null ? missing : capital(when(createdAt)))));
  }

  return function open(asset, assets) {
    const body = h('div', { class: 'w wstack' }), state = { typed: '', problem: null, isSame: false, busy: false };
    const focus = id => body.querySelector(`#${id}`)?.focus();
    const draw = () => body.replaceChildren(content());
    function apply(verification) { asset = { ...asset, verification }; onChanged(asset.assetId, verification); }

    async function change(method, params, onDone) {
      if (state.busy) return;
      state.busy = true; draw();
      try { onDone(await api(method, { assetId: asset.assetId, ...params })); }
      catch (error) { state.problem = errorText(error); }
      state.busy = false; draw();
      focus(state.problem ? FIELD : 'w-verdict');
    }
    const compare = event => {
      event.preventDefault();
      return change('wallet.verifyToken', { publishedId: state.typed }, ({ result, verification }) => {
        state.isSame = result === 'same'; state.problem = state.isSame ? null : t(`wa_tk_${result}`);
        if (state.isSame && isUnverified(asset)) apply(verification);
      });
    };
    const forget = () => change('wallet.unverifyToken', {}, ({ verification }) => { Object.assign(state, { typed: '', problem: null, isSame: false }); apply(verification); });

    const comparison = () => h('form', { class: 'wstack', novalidate: true, onSubmit: compare },
      field({ id: FIELD, label: t('wa_tk_published'), hint: t('wa_tk_publishedHint'), error: state.problem,
        control: attributes => h('textarea', { ...attributes, class: 'mono', rows: 2, spellcheck: 'false', autocomplete: 'off', readonly: state.busy, onInput: event => { state.typed = event.target.value; } }, state.typed) }),
      h('div', {}, button(t('wa_tk_compare'), { type: 'submit', id: 'w-compare', busy: state.busy })));
    const content = () => h('div', { class: 'wstack' },
      imitationKey(asset) ? alert({ lead: glyph('warning'), title: t(imitationKey(asset)), body: t('wa_lookalikeBody') }) : null,
      verdict(asset), state.isSame ? h('p', { class: 'wstrong', role: 'status' }, t('wa_tk_same')) : null,
      h('section', { class: 'wstack' }, h('h3', {}, t('wa_tk_id')), h('div', { class: 'wcode mono', id: 'w-contract' }, asset.assetId),
        h('div', { class: 'wbtns' }, button(t('wa_tk_copyId'), { glyph: 'copy', id: 'w-copy-id', onClick: event => copyText(asset.assetId, event.currentTarget.querySelector('.wlabel')) })),
        h('p', { class: 'wnote' }, t('wa_tk_proof'))),
      asset.verification?.method === 'compared' ? h('div', {}, button(t('wa_tk_forget'), { id: 'w-forget', busy: state.busy, onClick: forget })) : isUnverified(asset) ? comparison() : null,
      declared(asset));

    draw();
    showPanel(h, { title: `${t('wa_tk_title')}: ${shortNameOf(asset, assets)}`, lead: h('span', { 'aria-hidden': 'true' }, sat('hash', { size: 48 })), className: 'wtoken',
      closeButton: close => squareButton(t('close'), 'close', { id: 'w-panel-close', onClick: close }) }, body);
  };
}
