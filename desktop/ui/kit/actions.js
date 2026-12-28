// Ported from UI Stacks Button, Icon button and Copy button (MIT, see THIRD_PARTY.md).
// motion/react springs became CSS transitions in the "kit: actions" section of styles.css.
import { icon } from '../icons.js';
import { closeDialog } from './overlays.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const COPIED_FOR_MS = 1400;

function svgElement(tag, attributes) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function spinner() {
  const svg = svgElement('svg', { viewBox: '0 0 20 20', fill: 'none', class: 'kspinner', 'aria-hidden': 'true' });
  svg.append(
    svgElement('circle', { cx: 10, cy: 10, r: 7.25, stroke: 'currentColor', 'stroke-opacity': 0.25, 'stroke-width': 2 }),
    svgElement('path', { d: 'M17.25 10A7.25 7.25 0 0 0 10 2.75', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }));
  return svg;
}

function drawnCheck() {
  const svg = svgElement('svg', { viewBox: '4.125 6.625 15.75 11.25', width: 10.5, height: 7.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'kcheck', 'aria-hidden': 'true' });
  svg.append(svgElement('path', { d: 'M5 12.5l4.5 4.5L19 7.5', pathLength: 1 }));
  return svg;
}

const variantClass = variant => (variant && variant !== 'secondary' ? ` ${variant}` : '');

// variant: secondary | primary | ghost | danger; size: md | sm. While loading the label keeps its width under a spinner.
export function button(h, { label, variant = 'secondary', size = 'md', loading = false, disabled = false, className = '', ...attributes }) {
  return h('button', {
    type: 'button', ...attributes,
    class: `btn${variantClass(variant)}${size === 'sm' ? ' sm' : ''}${className ? ` ${className}` : ''}`,
    disabled: disabled || loading, 'aria-busy': loading ? 'true' : false
  }, h('span', { class: 'klabel' }, label), loading ? h('span', { class: 'kbusy' }, spinner()) : null);
}

// An icon-only button: label is required and becomes both the accessible name and the tooltip.
export function iconButton(h, { icon: glyph, label, className = '', ...attributes }) {
  return h('button', { type: 'button', ...attributes, class: `iconbtn kicon${className ? ` ${className}` : ''}`, 'aria-label': label, title: label },
    typeof glyph === 'string' ? icon(glyph) : glyph);
}

// The close button of a dialog header: it closes the dialog it sits in, or runs onClose when given (toasts).
export const closeButton = (h, label, { autofocus = true, onClose } = {}) => iconButton(h, {
  icon: 'close', label, autofocus, onClick: event => (onClose ? onClose(event) : closeDialog(event.currentTarget.closest('dialog')))
});

// Idle (copy icon + label) and Copied (drawn check + copiedLabel) share one grid cell, so the width never changes.
export function copyButton(h, { label, copiedLabel, title, variant = 'ghost', className = '', onCopy }) {
  return h('button', {
    type: 'button', class: `kcopy copy ${variant}${className ? ` ${className}` : ''}`, title: title || label, 'aria-label': label, 'data-kit': 'copy', 'data-copied-label': copiedLabel,
    onClick: event => onCopy(event.currentTarget, event)
  },
  h('span', { class: 'kcopy-face', 'aria-hidden': 'true' },
    h('span', { class: 'kcopy-idle' }, icon('copy', { size: 14 }), h('span', { class: 'kcopy-text' }, label)),
    h('span', { class: 'kcopy-done' }, drawnCheck(), h('span', { class: 'kcopy-text' }, copiedLabel))));
}

export const isCopyButton = element => element?.dataset?.kit === 'copy';

// Screen readers skip a repeated identical line, so every announcement toggles a trailing space.
export function announce(text) {
  let region = document.getElementById('kit-announcer');
  if (!region) { region = Object.assign(document.createElement('div'), { id: 'kit-announcer', className: 'sr-only' }); region.setAttribute('role', 'status'); document.body.append(region); }
  region.textContent = region.textContent === text ? `${text} ` : text;
}

// Shows Copied for a moment; a second copy restarts the timer.
export function markCopied(element) {
  announce(element.dataset.copiedLabel);
  element.dataset.state = 'copied';
  clearTimeout(element.copiedTimer);
  element.copiedTimer = setTimeout(() => { element.dataset.state = 'idle'; }, COPIED_FOR_MS);
}

// ---- Hold to confirm (original bitcode component): a destructive action fires only after the pointer, Space or
// Enter is held for holdMs. A fill sweeps across the button while held; letting go early drains it back.
const HOLD_KEYS = new Set([' ', 'Enter']);
const CONFIRMED_FOR_MS = 1200;
const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let holdHintCount = 0;

const filledShare = fill => {
  const transform = getComputedStyle(fill).transform;
  return transform.startsWith('matrix(') ? Number(transform.slice(7).split(',')[0]) : 0;
};

export function holdToConfirm(h, { label, hint, holdMs = 1200, onConfirm, danger = false, size = 'md', disabled = false, title }) {
  const hintId = `khold-hint-${++holdHintCount}`;
  const fill = h('span', { class: 'khold-fill', 'aria-hidden': 'true' });
  const control = h('button', {
    type: 'button', class: `btn khold${danger ? ' danger' : ''}${size === 'sm' ? ' sm' : ''}`, disabled,
    'aria-describedby': hintId, title: title || hint, 'data-state': 'idle'
  }, fill, h('span', { class: 'klabel' }, drawnCheck(), label));
  let sweep = null;

  const settle = () => { control.dataset.state = 'idle'; sweep?.cancel(); sweep = null; };
  const completeHold = async () => {
    control.dataset.state = 'confirmed';
    try { await onConfirm(); } finally { setTimeout(() => { if (control.isConnected) settle(); }, CONFIRMED_FOR_MS); }
  };
  const start = () => {
    if (control.disabled || control.dataset.state === 'holding' || control.dataset.state === 'confirmed') return;
    control.dataset.state = 'holding';
    const from = sweep ? filledShare(fill) : 0;
    sweep?.cancel();
    sweep = fill.animate([{ transform: `scaleX(${from})` }, { transform: 'scaleX(1)' }], { duration: holdMs * (1 - from), easing: 'linear', fill: 'forwards' });
    sweep.onfinish = () => { if (control.dataset.state === 'holding') completeHold(); };
  };
  const release = () => {
    if (control.dataset.state !== 'holding') return;
    control.dataset.state = 'idle';
    const from = filledShare(fill);
    sweep?.cancel();
    sweep = prefersReducedMotion() ? null
      : fill.animate([{ transform: `scaleX(${from})` }, { transform: 'scaleX(0)' }], { duration: 120 + 240 * from, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'forwards' });
  };

  control.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    control.setPointerCapture(event.pointerId);
    start();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) control.addEventListener(type, release);
  control.addEventListener('keydown', event => {
    if (!HOLD_KEYS.has(event.key)) return;
    event.preventDefault();
    if (!event.repeat) start();
  });
  control.addEventListener('keyup', event => { if (HOLD_KEYS.has(event.key)) { event.preventDefault(); release(); } });
  control.addEventListener('blur', release);
  control.addEventListener('contextmenu', event => event.preventDefault());
  return h('span', { class: 'khold-wrap' }, control, h('span', { id: hintId, class: 'sr-only' }, hint));
}
