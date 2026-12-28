// Send: a form, one review that is the only confirmation, and the outcome.
import { amountInput } from './format.js';
import { checkDraft, largestAmount, outcomeOf } from './review.js';
import { choicesOf, kindOf } from './tokens.js';
import { sat } from '../marks.js';

const emptyDraft = () => ({ to: '', amount: '', ownsFee: false, feeRate: '', errors: {}, failure: null });
const FIELD_IDS = { to: 'w-to', amount: 'w-amount', feeRate: 'w-rate' };

export function createSend({ parts, W, api, toast, errorText, rerender, rerenderAt, goHome, openLimits, refresh, verifyToken }) {
  const { h, t, fill, button, glyph, mark, clock, sats, bitcoin, unitOf, withUnit, euroLine, page, flowHeader, field, line, picker, alert, language, nameOf, tokenNotices } = parts;
  const assets = () => (W.data?.computer.assets || []).filter(asset => asset.assetId === 'btc' || BigInt(asset.spendable) > 0n || BigInt(asset.reserved) > 0n);
  const assetById = assetId => W.data.computer.assets.find(asset => asset.assetId === assetId);
  const draftOf = assetId => (W.send.drafts[assetId] ||= emptyDraft());
  const header = (title, onBack) => flowHeader(title, onBack, W.data.computer.network);

  function open(assetId) {
    const list = assets(), wanted = assetId || W.send.assetId;
    W.page = 'send';
    W.send.assetId = list.some(asset => asset.assetId === wanted) ? wanted : (list.find(asset => kindOf(asset) === 'usdt') || list[0]).assetId;
    rerender();
  }
  function openReview(proposal, { fromForm = false } = {}) {
    W.send.review = { proposalId: proposal.id, fromForm, origin: proposal.origin, ...proposal.review, asset: assetById(proposal.review.assetId) };
    W.send.assetId = W.send.review.assetId; W.send.failure = null;
    W.page = 'review'; rerender();
  }

  // Giving up the prepared payment frees its amount, so the same request can be checked again at once.
  async function edit() {
    const { review } = W.send, { computer } = W.data;
    if (W.send.sending || review.isCancelling) return;
    review.isCancelling = true;
    try { await api('wallet.cancelSend', { proposalId: review.proposalId }); }
    catch (error) { toast(errorText(error), true); goHome(); return; }
    if (computer.openProposal?.id === review.proposalId) computer.openProposal = null;
    if (W.page === 'review') open(review.assetId);
  }

  // A review left open still counts in the limits. Only the one made in this window goes: the agent and other windows keep theirs.
  async function giveUpLeftReview() {
    const proposalId = W.send.ownReviewId, { computer } = W.data;
    if (!proposalId) return;
    W.send.ownReviewId = null;
    await api('wallet.cancelSend', { proposalId }).catch(() => {});
    if (computer.openProposal?.id === proposalId) computer.openProposal = null;
  }

  async function check(event) {
    event.preventDefault();
    if (W.send.checking) return;
    const { assetId } = W.send, draft = draftOf(assetId), asset = assetById(assetId), to = draft.to.trim(), feeRate = draft.ownsFee ? draft.feeRate : '';
    const { units, errors } = checkDraft({ to, amount: draft.amount, feeRate }, asset, language(), W.data.policy);
    if (draft.ownsFee && !feeRate.trim()) errors.feeRate = 'wa_errFeeRate';
    draft.errors = errors; draft.failure = null;
    const invalid = Object.keys(FIELD_IDS).find(name => errors[name]);
    if (invalid) { rerender(); document.getElementById(FIELD_IDS[invalid])?.focus(); return; }
    W.send.checking = true; rerender();
    try {
      await giveUpLeftReview();
      const proposal = await api('wallet.prepareSend', { assetId, to, amount: units, ...(feeRate ? { feeRate: Number(feeRate) } : {}) });
      W.send.checking = false; W.send.ownReviewId = proposal.id;
      if (W.page === 'send' && W.send.assetId === assetId) openReview(proposal, { fromForm: true });
    } catch (error) {
      W.send.checking = false;
      if (error.code === 'REQUEST_AMOUNT') Object.assign(draft, { requested: error.details.amount, amount: amountInput(error.details.amount, asset, language()), errors: { amount: 'wa_errRequestAmount' } });
      else draft.failure = errorText(error);
      if (W.page === 'send') rerender();
    }
  }

  function form() {
    const choices = choicesOf(assets(), t), asset = assetById(W.send.assetId), draft = draftOf(asset.assetId), isBitcoin = asset.assetId === 'btc', busy = !!W.send.checking;
    const { errors } = draft, message = name => errors[name] && fill(errors[name], { max: sats(W.data.policy?.maxPaymentSats ?? 0), n: withUnit(draft.requested ?? 0, asset) });
    const input = (name, attributes, extra) => h('input', { ...attributes, type: 'text', autocomplete: 'off', readonly: busy, value: draft[name], onInput: event => { draft[name] = event.target.value; }, ...extra });
    const useAll = () => { draft.amount = amountInput(largestAmount(asset, W.data.policy), asset, language()); delete errors.amount; rerender(); document.getElementById('w-amount')?.focus(); };
    return h('form', { class: 'wstack', novalidate: true, onSubmit: check },
      picker(t('wa_sendWhat'), choices, asset.assetId, open), isBitcoin ? null : tokenNotices(asset, verifyToken),
      draft.failure ? h('div', { role: 'alert' }, alert({ lead: glyph('warning'), title: t('wa_prepareFailed'), body: draft.failure })) : null,
      h('div', { class: 'wbox wpad wstack' },
        field({ id: 'w-to', label: t('wa_to'), hint: t(isBitcoin ? 'wa_toAddressHint' : 'wa_toRequestHint'), error: message('to'),
          control: attributes => h('textarea', { ...attributes, class: 'mono', spellcheck: 'false', readonly: busy, onInput: event => { draft.to = event.target.value; } }, draft.to) }),
        field({ id: 'w-amount', label: fill('wa_amountIn', { unit: unitOf(asset) }), hint: fill('wa_available', { n: withUnit(asset.spendable, asset) }), error: message('amount'),
          control: attributes => h('div', { class: 'wwith' }, input('amount', attributes, { inputmode: 'decimal' }), button(t('wa_useAll'), { id: 'w-all-funds', disabled: busy, onClick: useAll })) }),
        field({ id: 'w-fee', label: t('wa_fee'), hint: t('wa_feeHint'), control: attributes => h('select', { ...attributes, disabled: busy, onChange: event => { draft.ownsFee = event.target.value === 'own'; rerender(); if (draft.ownsFee) document.getElementById('w-rate')?.focus(); } },
          h('option', { value: 'auto', selected: !draft.ownsFee }, t('wa_feeAuto')), h('option', { value: 'own', selected: draft.ownsFee }, t('wa_feeOwn'))) }),
        draft.ownsFee ? field({ id: 'w-rate', label: t('wa_feeRate'), error: message('feeRate'), control: attributes => input('feeRate', attributes, { inputmode: 'numeric' }) }) : null),
      button(t('wa_check'), { variant: 'primary big', type: 'submit', id: 'w-check', busy }), h('p', { class: 'wnote' }, t('wa_checkNote')));
  }
  function blocked({ spendBlockers }) {
    const needsLimits = spendBlockers.includes('no_policy');
    return alert({ lead: needsLimits ? mark('shield') : glyph('warning'), title: t('wa_cannotSend'), body: spendBlockers.map(code => t(`fin_block_${code}`)).join(' '), actions: needsLimits ? [button(t('wa_setLimits'), { variant: 'primary', onClick: openLimits })] : [] });
  }
  const formView = () => page('wallet:send', 'wflow', header(t('wa_send'), goHome), W.data.computer.canSpend ? form() : blocked(W.data.computer));

  // Whatever the reply says or fails to say, the page asks the engine once and never sends a second time.
  async function confirm() {
    const { review } = W.send;
    if (W.send.sending) return;
    W.send.sending = true; W.send.failure = null; rerender();
    let status = 'unknown', failure = null;
    try { ({ status } = await api('wallet.send', { proposalId: review.proposalId, confirmedId: review.proposalId })); }
    catch (error) {
      failure = errorText(error);
      status = error.code === 'PAYMENT_NOT_SENT' ? 'rejected' : await api('wallet.refreshSend', { proposalId: review.proposalId }).then(result => result.status, () => 'unknown');
    }
    W.send.sending = false;
    const state = outcomeOf(status);
    if (state === 'notSent') W.send.failure = failure || t('wa_notSentBody');
    else { W.send.outcome = { proposalId: review.proposalId, assetId: review.assetId, state }; W.send.drafts[review.assetId] = emptyDraft(); W.send.review = null; if (W.page === 'review') W.page = 'sent'; }
    if (state !== 'notSent' && W.send.ownReviewId === review.proposalId) W.send.ownReviewId = null;
    rerender();
    refresh();
  }
  function costs(review, asset) {
    const isBitcoin = asset.assetId === 'btc', { price } = W.data, total = review.maxTotalSats;
    return h('div', { class: 'wblock' }, h('h3', {}, t(isBitcoin ? 'wa_costs' : 'wa_costsToken')), h('dl', { class: 'wlines' },
      isBitcoin ? line(t('wa_amount'), fill('wa_sats', { n: sats(review.amount) })) : line(t('wa_delivery'), fill('wa_sats', { n: sats(review.deliverySats) }), { note: t('wa_deliveryBody') }),
      line(t('wa_fee'), fill('wa_upTo', { n: sats(review.maxFeeSats) }), { note: t('wa_feeBody') }),
      line(t(isBitcoin ? 'wa_total' : 'wa_totalBtc'), fill('wa_upTo', { n: sats(total) }), { total: true, detail: [h('small', {}, fill('wa_upToBtc', { n: bitcoin(total) })), price ? h('small', {}, euroLine(total, price)) : null] })));
  }
  function limits(review, asset) {
    const max = W.data.policy?.maxPaymentSats, row = (bold, text) => h('div', { class: 'wkeys' }, mark('shield'), h('span', {}, h('b', {}, t(bold)), ' ', text));
    if (asset.assetId !== 'btc') return row('wa_tokenLimitsBold', t('wa_tokenLimits'));
    return max && BigInt(review.amount) <= BigInt(max) ? row('wa_withinBold', fill('wa_within', { n: sats(review.amount), max: sats(max) })) : null;
  }
  function reviewedToken(asset) {
    return h('div', { class: 'wreviewed' }, h('p', {}, h('b', { class: 'wstrong' }, h('bdi', {}, nameOf(asset, W.data.computer.assets)))), h('p', { class: 'mono wbreak' }, asset.assetId));
  }
  function reviewView() {
    const { review, sending, failure } = W.send, asset = assetById(review.assetId) || review.asset, isBitcoin = review.assetId === 'btc', isExpired = review.expiresAt <= Date.now();
    const goBack = () => { if (review.fromForm) edit(); else if (!sending) goHome(); };
    if (!asset) return page('wallet:review', 'wflow', header(t('wa_review'), goHome), alert({ lead: glyph('warning'), title: t('wa_unknownToken'), body: t('wa_errorBody') }));
    if (!sending) rerenderAt(review.expiresAt);
    return page('wallet:review', 'wflow', header(t('wa_review'), goBack), h('div', { class: 'wstack' },
      review.origin === 'agent' ? alert({ lead: glyph('info'), title: t('wa_byAgentTitle'), body: t('wa_byAgentBody') }) : null, isBitcoin ? null : tokenNotices(asset, verifyToken), h('div', { class: 'wbox' },
      h('div', { class: 'wheadline' }, h('p', {}, t('wa_aboutToSend')), h('div', { class: 'wamount' }, amountOf(review.amount, asset)), isBitcoin && W.data.price ? h('p', {}, euroLine(review.amount, W.data.price)) : null,
        isBitcoin ? null : reviewedToken(asset), h('p', {}, fill('wa_leftAfter', { n: withUnit(review.assetLeft, asset) }))),
      h('div', { class: 'wblock' }, h('h3', {}, t(isBitcoin ? 'wa_toAddress' : 'wa_toRequest')), h('div', { class: 'wcode mono' }, review.to), h('p', { class: 'wnote' }, t(isBitcoin ? 'wa_compareAddress' : 'wa_compareRequest'))),
      costs(review, asset), limits(review, asset)),
    failure ? h('div', { role: 'alert' }, alert({ lead: glyph('warning'), title: t('wa_notSentTitle'), body: failure })) : null,
    failure ? h('div', { class: 'wactions' }, button(t('wa_redo'), { variant: 'primary big', id: 'w-redo', onClick: edit })) : [h('div', { class: 'wactions' }, button(t('wa_edit'), { variant: 'big', id: 'w-edit', disabled: !!sending, onClick: edit }), button(t('wa_confirm'), { variant: 'primary big', id: 'w-confirm', busy: !!sending, disabled: isExpired, onClick: confirm })),
    h('p', { class: 'wnote', role: isExpired ? 'alert' : false }, isExpired ? t('wa_reviewExpired') : fill('wa_noUndo', { time: clock(review.expiresAt) }))]));
  }
  function amountOf(units, asset) {
    const [number, ...unit] = withUnit(units, asset).split(' ');
    return [number, ' ', h('small', {}, unit.join(' '))];
  }

  async function recheck(proposalId) {
    let state = 'uncertain';
    try { state = outcomeOf((await api('wallet.refreshSend', { proposalId })).status); }
    catch (error) { toast(errorText(error), true); return; }
    if (W.send.outcome?.proposalId === proposalId) W.send.outcome.state = state;
    toast(t(state === 'uncertain' ? 'wa_stillUncertain' : 'wa_checked'));
    rerender();
    await refresh();
  }
  // Closing only stops counting a payment the node never listed; if the last lookup finds it, it is settled instead.
  async function close(proposalId) {
    if (W.send.closing?.busy) return;
    W.send.closing = { proposalId, busy: true }; rerender();
    try {
      const { status } = await api('wallet.closeSend', { proposalId, confirmedId: proposalId });
      toast(t(status === 'submitted' || status === 'confirmed' ? 'wa_closeFound' : 'wa_closeDone'));
    } catch (error) { toast(errorText(error), true); }
    W.send.closing = null; rerender();
    await refresh();
  }
  const closing = {
    onAskClose: proposalId => { W.send.closing = { proposalId, busy: false }; rerender(); document.getElementById(`w-close-panel-${proposalId}`)?.focus(); },
    onCancelClose: () => { const { proposalId } = W.send.closing; W.send.closing = null; rerender(); document.getElementById(`w-close-${proposalId}`)?.focus(); },
    onClose: close
  };
  function sentView() {
    const { proposalId, assetId, state } = W.send.outcome, isToken = assetId !== 'btc';
    const text = { sent: isToken ? 'wa_sentToken' : 'wa_sentBtc', done: 'wa_done', failed: 'wa_failed', notSent: 'wa_notSent', uncertain: 'wa_uncertain' }[state];
    const title = state === 'sent' ? text : `${text}Title`, needsStep = state === 'uncertain' || state === 'notSent';
    return page('wallet:sent', 'wflow', header(t('wa_send'), goHome), h('div', { class: 'wbox wempty', role: 'status' }, sat('hash', { size: 88, state: state === 'sent' || state === 'done' ? 'happy' : 'concerned' }),
      h('b', {}, t(title)), h('p', {}, t(`${text}Body`)), state === 'uncertain' ? button(t('wa_checkNow'), { variant: 'primary big', id: 'w-recheck', onClick: () => recheck(proposalId) }) : state === 'notSent' ? button(t('wa_redo'), { variant: 'primary big', id: 'w-redo', onClick: () => open(assetId) }) : null,
      button(t('wa_backHome'), { variant: needsStep ? 'big' : 'primary big', id: 'w-home', onClick: goHome })));
  }
  return { open, openReview, recheck, closing, views: { send: formView, review: reviewView, sent: sentView } };
}
