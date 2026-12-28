// Receive: one request per token, created when the page opens and kept until it expires.
import { qrCode } from '../kit/qr.js';
import { amountText, parseAmount } from './format.js';
import { choicesOf, kindOf } from './tokens.js';

export function createReceive({ parts, W, api, toast, copyText, errorText, rerender, rerenderAt, goHome, verifyToken }) {
  const { h, t, fill, button, glyph, when, capital, withUnit, unitOf, nameOf, shortNameOf, tokenNotices, page, flowHeader, field, line, picker, alert, language } = parts;
  const assets = () => W.data?.computer.assets || [];
  const current = () => assets().find(asset => asset.assetId === W.receive.assetId);
  const isExpired = request => request?.result?.expiresAt != null && request.result.expiresAt <= Date.now();

  async function create(assetId, amount = null) {
    const { requests } = W.receive;
    if (requests[assetId]?.loading) return false;
    requests[assetId] = { ...requests[assetId], loading: true, error: null }; rerender();
    try { requests[assetId] = { result: await api('wallet.receive', { assetId, amount }) }; }
    catch (error) { requests[assetId] = { ...requests[assetId], loading: false, error: errorText(error) }; }
    if (W.page === 'receive') rerender();
    return !requests[assetId].error;
  }
  function open(assetId) {
    const list = assets();
    W.page = 'receive'; W.receive.error = null;
    W.receive.assetId = list.some(asset => asset.assetId === assetId) ? assetId : (list.find(asset => kindOf(asset) === 'usdt') || list[0]).assetId;
    const known = W.receive.requests[W.receive.assetId];
    if (!known?.result || isExpired(known)) create(W.receive.assetId); else rerender();
  }
  function pick(assetId) { open(assetId); }

  async function ask(event) {
    event.preventDefault();
    const asset = current(), text = (W.receive.asked[asset.assetId] || '').trim(), units = text ? parseAmount(text, asset.precision, language()) : null;
    W.receive.error = text && !units ? 'wa_errAsk' : null;
    if (W.receive.error) { rerender(); document.getElementById('w-ask')?.focus(); return; }
    if (await create(asset.assetId, units)) toast(t('wa_newRequestDone'));
  }
  function askForm(asset, loading) {
    return h('form', { class: 'wblock', novalidate: true, onSubmit: ask }, field({ id: 'w-ask', label: t('wa_askAmount'), hint: fill('wa_askHint', { n: unitOf(asset) }), error: W.receive.error && t(W.receive.error),
      control: attributes => h('div', { class: 'wwith' }, h('input', { ...attributes, type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: fill('wa_askPlaceholder', { n: amountText(10n * 10n ** BigInt(asset.precision), asset, language()) }), value: W.receive.asked[asset.assetId] || '', onInput: event => { W.receive.asked[asset.assetId] = event.target.value; } }),
        button(t('wa_newRequest'), { type: 'submit', busy: loading })) }));
  }
  function card(asset, request) {
    const isInvoice = request.result.kind === 'invoice', { text, amount, expiresAt, payerAddsSats } = request.result;
    const copyButton = button(t(isInvoice ? 'wa_copyRequest' : 'wa_copyAddress'), { variant: 'primary big', glyph: 'copy', id: 'w-copy', onClick: event => copyText(text, event.currentTarget.querySelector('.wlabel')) });
    return h('div', { class: 'wqrgrid' }, h('div', { class: 'wqr' }, qrCode(text, { label: t(isInvoice ? 'wa_qrRequest' : 'wa_qrAddress') })), h('div', { class: 'wstack' },
      h('div', {}, h('h2', {}, isInvoice ? fill('wa_requestTitle', { n: shortNameOf(asset, assets()) }) : t('wa_addressTitle')), h('p', { class: 'wnote' }, t(isInvoice ? 'wa_requestHint' : 'wa_addressHint'))),
      h('div', { class: 'wcode mono' }, text), copyButton,
      h('dl', { class: 'wlines' }, isInvoice ? line(t('wa_tokenToPay'), kindOf(asset) === 'usdt' ? t('wa_testUsdt') : h('bdi', {}, nameOf(asset, assets())), { wraps: true, detail: [kindOf(asset) === 'usdt' ? h('small', {}, t('wa_fromKaleido')) : null, h('small', { class: 'mono wbreak' }, asset.assetId)] }) : null, line(t('wa_amount'), amount ? withUnit(amount, asset) : t('wa_payerChooses'), { wraps: true }), isInvoice ? line(t('wa_validFor'), t('wa_onePayment'), { wraps: true }) : null, line(t('wa_expires'), expiresAt == null ? t('wa_never') : capital(when(expiresAt)), { wraps: true })),
      isInvoice ? h('p', { class: 'wnote' }, t('wa_tellToken')) : null, payerAddsSats ? h('p', { class: 'wnote' }, t('wa_payerAdds')) : null));
  }
  function content(asset) {
    const request = W.receive.requests[asset.assetId], asksAmount = asset.assetId !== 'btc', retry = button(t('wa_newRequest'), { variant: 'primary', id: 'w-new', busy: !!request?.loading, onClick: () => create(asset.assetId) });
    if (request?.error) return alert({ lead: glyph('warning'), title: t('wa_receiveFailed'), body: request.error, actions: [retry] });
    if (!request?.result) return h('div', { class: 'wbox wpad', role: 'status' }, h('span', { class: 'typing' }, h('i'), h('i'), h('i')), ' ', t('wa_preparingRequest'));
    if (isExpired(request)) return alert({ lead: glyph('clock'), title: t('wa_expired'), body: t('wa_expiredBody'), actions: [retry] });
    rerenderAt(request.result.expiresAt);
    return h('div', { class: 'wbox' }, card(asset, request), asksAmount ? askForm(asset, !!request.loading) : null);
  }
  function view() {
    const asset = current();
    return page('wallet:receive', 'wflow', flowHeader(t('wa_receive'), goHome, W.data.computer.network), h('div', { class: 'wstack' }, picker(t('wa_receiveWhat'), choicesOf(assets(), t), asset.assetId, pick), asset.assetId === 'btc' ? null : tokenNotices(asset, verifyToken), content(asset),
      h('p', { class: 'wnote' }, t('wa_receiveNote'), asset.assetId === 'btc' ? ` ${t('wa_receiveNoteBtc')}` : '')));
  }
  return { open, view };
}
