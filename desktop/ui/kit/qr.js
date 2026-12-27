// QR code as SVG, dark on light in both themes: many cameras cannot read an inverted code.
import { encode } from 'uqr';

const SVG_NS = 'http://www.w3.org/2000/svg', QUIET_ZONE = 4;

export function qrCode(text, { label }) {
  const { data, size } = encode(text, { ecc: 'M', border: 0 }), side = size + 2 * QUIET_ZONE;
  const svg = document.createElementNS(SVG_NS, 'svg'), path = document.createElementNS(SVG_NS, 'path');
  for (const [name, value] of Object.entries({ viewBox: `0 0 ${side} ${side}`, 'shape-rendering': 'crispEdges', role: 'img', 'aria-label': label })) svg.setAttribute(name, value);
  path.setAttribute('d', data.flatMap((row, y) => row.map((isDark, x) => (isDark ? `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z` : ''))).join(''));
  svg.append(path);
  return svg;
}
