// The card of a payment proposed to the phone: it waits, then shows the outcome in the same place. It has no way to approve or sign.
import { amountText, satsText } from './format.js';
import { lookOf, phaseOf } from './proposal-state.js';
import { isUnverified, kindOf, verifyKey } from './tokens.js';

const BITCOIN = { assetId: 'btc', precision: 8 };
const shownIds = new Set();

export function createProposalCard({ parts, price, onWithdraw, onAskClose, onCancelClose, onClose }) {
  const { h, t, fill, fillNodes, glyph, mark, button, when, clock, euroLine, alert, nameOf, unitOf, imitationLine, language } = parts;

  function resultTime(at) {
    const isToday = new Date(at).toDateString() === new Date().toDateString();
    return isToday ? fill('wa_pp_at', { time: clock(at) }) : when(at);
  }
  /** The outcome in words, also for screen readers. */
  function outcomeText(proposal) {
    const phase = phaseOf(proposal);
    if (lookOf(phase).tone === 'pending') return t(`wa_pp_${phase}Wait`);
    return fill(`wa_pp_${phase}Result`, { when: resultTime(phase === 'closed' ? proposal.closedAt : proposal.updatedAt) });
  }
  const spokenText = proposal => {
    const phase = phaseOf(proposal), isPending = lookOf(phase).tone === 'pending';
    return [t(`wa_pp_${phase}`), outcomeText(proposal), isPending ? null : t(`wa_pp_${phase}After`)].filter(Boolean).join('. ');
  };

  // A token bitcode does not recognise never lends its ticker to the amount: the ticker has its own row, next to the ID.
  function amount({ assetId, amount: units, precision, token: asset }) {
    if (assetId === 'btc') return [h('p', { class: 'kpay' }, amountText(units, BITCOIN, language()), ' ', h('small', {}, 'BTC')), h('p', { class: 'sub' }, euroLine(units, price()))];
    const [value, unit] = precision === null ? [satsText(units, language()), t('wa_pp_units')] : [amountText(units, { assetId, precision }, language()), unitOf(asset)];
    return h('p', { class: 'kpay' }, value, ' ', h('small', {}, unit));
  }
  // The same words as the Wallet page: a ticker alone would pass for the name of a token someone has checked.
  function token({ token: asset }) {
    if (!asset) return null;
    if (kindOf(asset) === 'usdt') return `${t('wa_testUsdt')}, ${t('wa_fromKaleido')}`;
    return [h('bdi', { class: 'wstrong' }, nameOf(asset, [asset])), imitationLine(asset), h('span', { class: 'mono kid' }, asset.assetId),
      isUnverified(asset) ? null : h('span', { class: 'kchecked' }, glyph('check', 16), t(verifyKey(asset))), h('span', { class: 'sub' }, t('wa_pp_unknownToken'))];
  }
  function details(proposal) {
    const rows = [['wa_pp_to', proposal.destination, 'mono'], ['wa_pp_token', token(proposal)], ['wa_pp_reason', h('bdi', {}, proposal.reason)], ['wa_pp_fee', t('wa_pp_feeByPhone')], ['wa_pp_network', t('wa_pp_mutinynet')]];
    return h('dl', { class: 'kappr-details' }, rows.filter(([, value]) => value).map(([label, value, className]) => [h('dt', {}, t(label)), h('dd', { class: className }, value)]));
  }

  function closeQuestion({ proposalId }, isBusy) {
    return h('div', { class: 'wask', role: 'group', tabindex: '-1', id: `pp-ask-${proposalId}`, 'aria-label': t('wa_pp_close') }, h('p', {}, t('wa_pp_closeBody')),
      h('div', { class: 'wbtns' }, button(t('wa_pp_close'), { id: `pp-close-yes-${proposalId}`, busy: isBusy, onClick: () => onClose(proposalId) }), button(t('cancel'), { variant: 'ghost', id: `pp-close-no-${proposalId}`, disabled: isBusy, onClick: () => onCancelClose(proposalId) })));
  }
  function waiting(proposal, phase, isBusy) {
    const { proposalId, assetId, expiresAt, canWithdraw } = proposal;
    return [phase === 'open' && assetId !== 'btc' ? h('div', { class: 'kppnote' }, alert({ lead: glyph('warning'), title: t('wa_pp_invoice'), body: t('wa_pp_invoiceBody') })) : null,
      h('div', { class: 'wkeys' }, mark('shield'), h('span', {}, h('b', {}, t('wa_pp_signBold')), ' ', t('wa_pp_signBody'))),
      h('p', { class: 'kappr-expiry' }, glyph('timer', 14), h('span', {}, fill('wa_pp_expires', { time: clock(expiresAt) }))),
      h('div', { class: 'kappr-footer' }, h('span', { class: 'kwait' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), outcomeText(proposal)),
        canWithdraw ? button(t('wa_pp_withdraw'), { id: `pp-withdraw-${proposalId}`, busy: isBusy, onClick: () => onWithdraw(proposalId) }) : null)];
  }
  function outcome(proposal, phase, { isBusy, isClosing }) {
    const { proposalId, canClose } = proposal;
    return [h('div', { class: 'kappr-footer' }, h('div', { class: 'kappr-result' }, h('span', { class: 'kappr-mark' }, glyph(lookOf(phase).mark, 16)), h('span', {}, outcomeText(proposal)))),
      h('p', { class: 'after' }, t(`wa_pp_${phase}After`)),
      canClose ? (isClosing ? closeQuestion(proposal, isBusy) : h('div', { class: 'wbtns' }, button(t('wa_pp_close'), { id: `pp-close-${proposalId}`, onClick: () => onAskClose(proposalId) }))) : null];
  }
  function card(proposal, situation) {
    const phase = phaseOf(proposal), { tone } = lookOf(phase), titleId = `pp-title-${proposal.proposalId}`, isFirst = !shownIds.has(proposal.proposalId);
    shownIds.add(proposal.proposalId);
    return h('section', { class: `kappr kpp${isFirst ? ' enter' : ''}`, id: `pp-${proposal.proposalId}`, tabindex: '-1', 'aria-labelledby': titleId, 'data-tone': tone },
      h('div', { class: 'kappr-head' }, h('div', { class: 'kappr-tile', 'aria-hidden': 'true' }, glyph('phone')),
        h('div', { class: 'kappr-titles' }, h('p', { class: 'kappr-overline' }, fillNodes('wa_pp_from', { name: h('bdi', {}, proposal.phoneName) })), h('h3', { class: 'kappr-title', id: titleId }, t(`wa_pp_${phase}`)))),
      h('div', { class: 'kappr-body' }, amount(proposal)), details(proposal),
      tone === 'pending' ? waiting(proposal, phase, situation.isBusy) : outcome(proposal, phase, situation));
  }
  return { card, spokenText };
}
