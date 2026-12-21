// Ported from UI Stacks Button, Icon button and Copy button (MIT, see THIRD_PARTY.md).
// motion/react springs became CSS transitions in the "kit: actions" section of styles.css.
import { icon } from '../icons.js';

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

// The close button of a dialog header: it closes the dialog it sits in.
export const closeButton = (h, label, { autofocus = true } = {}) => iconButton(h, { icon: 'close', label, autofocus, onClick: event => event.currentTarget.closest('dialog')?.close() });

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
function announce(text) {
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
