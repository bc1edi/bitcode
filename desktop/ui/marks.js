// Brand marks: the bitcode pixel "b" as vector and the four Sats as felt shapes
// (ui/felt, from scripts/sats/build-assets.mjs) with vector eyes. Every state is a CSS class driven by
// real run events (idle, thinking, reading, running, drafting, waiting, happy, concerned).
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, children = []) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  for (const c of children) n.append(c);
  return n;
};

// The 4×5 pixel "b" from the bitcode design system; each cell is its own piece
// so the mark can assemble itself like on the website.
const B_PIECES = [[0, 0, 1, 4], [1, 0, 2, 1], [2, 1, 1, 1], [1, 2, 1, 1], [3, 2, 1, 2]];
const B_BASE = [0, 4, 2, 1];
export function logo({ size = 24, build = false, variant = 'ink' } = {}) {
  const body = variant === 'orange' ? 'var(--accent)' : 'var(--ink)', base = variant === 'orange' ? 'var(--ink)' : 'var(--accent)';
  const pieces = [...B_PIECES.map(p => [p, body]), [B_BASE, base]].map(([[x, y, w, hgt], fill], i) =>
    el('rect', { x, y, width: w, height: hgt, fill, class: 'lp', style: `--i:${i}` }));
  return el('svg', { viewBox: '0 0 4 5', width: size * 0.8, height: size, 'shape-rendering': 'crispEdges', class: `logo${build ? ' build' : ''}`, 'aria-hidden': 'true' }, pieces);
}

export const SAT_META = {
  node: { color: 'var(--sat-node)' },
  script: { color: 'var(--sat-script)' },
  hash: { color: 'var(--sat-hash)' },
  merkle: { color: 'var(--sat-merkle)' }
};
const STATES = new Set(['idle', 'thinking', 'reading', 'running', 'drafting', 'waiting', 'happy', 'concerned']);
// The viewBox is the box around the widest shape, so a Sat fills its size; halo and dots go past it.
export function sat(id, { size = 28, state = 'idle', title } = {}) {
  const felt = SAT_META[id] ? id : 'node', meta = SAT_META[felt];
  const eye = (x, side) => el('g', { class: `eye ${side}`, transform: `translate(${x} 50)` }, [
    el('g', { class: 'open' }, [el('rect', { x: -6, y: -11, width: 12, height: 22, rx: 6 }), el('ellipse', { cx: 0, cy: -7, rx: 2.2, ry: 1.4, class: 'gloss' })]),
    el('path', { d: 'M-8 4 Q0 -9 8 4', class: 'arc' })
  ]);
  const svg = el('svg', { viewBox: '6 8 88 88', width: size, height: size, class: `sat sat-${id} st-${STATES.has(state) ? state : 'thinking'}`, style: `--sat:${meta.color}`, role: 'img', 'aria-label': title || id }, [
    title ? el('title', {}, [document.createTextNode(title)]) : '',
    el('circle', { cx: 50, cy: 52, r: 48, class: 'halo' }),
    el('g', { class: 'bob' }, [el('image', { href: `felt/${felt}.webp`, width: 100, height: 104, class: 'body' }), el('g', { class: 'eyes' }, [eye(37, 'left'), eye(63, 'right')])]),
    el('g', { class: 'think' }, [el('circle', { cx: 82, cy: 14, r: 7 }), el('circle', { cx: 95, cy: 3, r: 4.5 })])
  ].filter(Boolean));
  return svg;
}
export function setSatState(svg, state) {
  svg.setAttribute('class', svg.getAttribute('class').replace(/st-\S+/, `st-${STATES.has(state) ? state : 'thinking'}`));
}
// Typing indicator: three dots in the Sat's colour (or the accent).
export const typing = color => Object.assign(document.createElement('span'), { className: 'typing', style: color ? `--dot:${color}` : '', innerHTML: '<i></i><i></i><i></i>' });
