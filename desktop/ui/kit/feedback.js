// Ported from UI Stacks Status icon (MIT, see THIRD_PARTY.md), the Todo and Done states on the 16px grid:
// each state has its own shape, so it reads without colour. A state that changes turns in and draws its mark
// (el.animate instead of motion/react); the last state per key is remembered because views re-render whole.
const SVG_NS = 'http://www.w3.org/2000/svg';
const lastStatusByKey = new Map();
const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function svgElement(tag, attributes) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

const GLYPHS = {
  todo: () => [svgElement('circle', { cx: 8, cy: 8, r: 6.4, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2 })],
  done: () => [
    svgElement('circle', { cx: 8, cy: 8, r: 7, fill: 'currentColor' }),
    svgElement('path', { d: 'M4.93 7.828 7.092 9.988 11.07 6.01', class: 'kstatus-cut', fill: 'none', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', pathLength: 1 })]
};

// status: todo | done. label is the accessible name; key lets a re-rendered icon animate a real change.
export function statusIcon({ status, label, key }) {
  const svg = svgElement('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', role: 'img', class: 'kstatus', 'data-status': status });
  const title = svgElement('title', {});
  title.textContent = label;
  const glyph = svgElement('g', { class: 'kstatus-glyph' });
  glyph.append(...GLYPHS[status]());
  svg.append(title, glyph);
  const previous = key == null ? undefined : lastStatusByKey.get(key);
  if (key != null) lastStatusByKey.set(key, status);
  if (previous && previous !== status && !prefersReducedMotion()) {
    glyph.animate([{ opacity: 0, transform: 'scale(.55) rotate(-50deg)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.34, 1.56, .64, 1)' });
    glyph.querySelector('path')?.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 260, delay: 70, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'backwards' });
  }
  return svg;
}
