// Ported from UI Stacks Approval request (MIT, see THIRD_PARTY.md). The motion/react springs became CSS
// keyframes in the "kit: agent" section of styles.css. The thread re-renders on every event, so the decision
// and the first appearance are remembered per request id: a re-render neither replays the entrance nor
// brings back the buttons while the decision is on its way.
import { icon } from '../icons.js';
import { button } from './actions.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const decisionByRequest = new Map();
const shownRequests = new Set();

function drawnMark(decision) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'kmark', 'aria-hidden': 'true' })) svg.setAttribute(name, value);
  const strokes = decision === 'approve' ? ['M5 12.5l4.5 4.5L19 7.5'] : ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'];
  for (const d of strokes) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d); path.setAttribute('pathLength', 1);
    svg.append(path);
  }
  return svg;
}

// details: [{ label, value, mono? }]. extraActions sit between Deny (left) and Allow once (right).
// onDecide(decision) may return a promise; if it rejects, the request goes back to pending.
export function approvalRequest(h, { id, overline, title, tile, body, details = [], expiry, extraActions = [], labels, onDecide }) {
  const firstShow = !shownRequests.has(id);
  shownRequests.add(id);
  const footer = h('div', { class: 'kappr-footer' });
  const announcer = h('span', { class: 'sr-only', role: 'status' });
  const card = h('div', { class: `kappr${firstShow ? ' enter' : ''}`, role: 'group', 'aria-label': title, 'data-status': 'pending' },
    h('div', { class: 'kappr-head' },
      h('div', { class: 'kappr-tile', 'aria-hidden': 'true' }, tile),
      h('div', { class: 'kappr-titles' }, overline ? h('p', { class: 'kappr-overline' }, overline) : null, h('p', { class: 'kappr-title' }, title))),
    body ? h('div', { class: 'kappr-body' }, body) : null,
    details.length ? h('dl', { class: 'kappr-details' }, details.map((detail, index) => [
      h('dt', { style: `--row: ${index}` }, detail.label),
      h('dd', { class: detail.mono ? 'mono' : null, style: `--row: ${index}` }, detail.value)])) : null,
    expiry ? h('p', { class: 'kappr-expiry' }, icon('timer', { size: 14 }), h('span', {}, expiry)) : null,
    footer, announcer);

  const showPending = () => {
    card.dataset.status = 'pending';
    footer.replaceChildren(
      button(h, { label: labels.deny, className: 'pill kappr-deny', onClick: () => decide('deny') }),
      ...extraActions,
      button(h, { label: labels.allow, variant: 'primary', className: 'pill', onClick: () => decide('approve') }));
  };
  const showDecision = (decision, { justDecided }) => {
    const text = decision === 'approve' ? labels.allowed : labels.denied;
    const result = h('div', { class: `kappr-result${justDecided ? ' fresh' : ''}`, tabindex: '-1' }, h('span', { class: 'kappr-mark' }, drawnMark(decision)), h('span', {}, text));
    card.dataset.status = decision;
    footer.replaceChildren(result);
    if (!justDecided) return;
    announcer.textContent = text;
    result.focus({ preventScroll: true });
  };
  const decide = decision => {
    decisionByRequest.set(id, decision);
    showDecision(decision, { justDecided: true });
    Promise.resolve().then(() => onDecide(decision)).catch(() => {
      decisionByRequest.delete(id);
      showPending();
    });
  };

  const remembered = decisionByRequest.get(id);
  if (remembered) showDecision(remembered, { justDecided: false }); else showPending();
  return card;
}
