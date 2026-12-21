// Ported from UI Stacks Stat card (MIT, see THIRD_PARTY.md): its sparkline, a straight-segment line over a soft
// fade with an end dot, and the scrubber that reads one point at a time by pointer or arrow keys. The count-up
// number and the previous-period line are not ported: the views have no second period to compare against.
// motion/react became CSS keyframes ("kit: charts" in styles.css), played once per key.
const SVG_NS = 'http://www.w3.org/2000/svg';
const PLOT_HEIGHT = 56;
const PADDING = { top: 7, right: 7, bottom: 7, left: 2 };
const drawnSparklineKeys = new Set();
let sparklineCount = 0;

function svgElement(tag, attributes = {}) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

const rounded = value => Math.round(value * 100) / 100;
const straightPath = coordinates => coordinates.map(([x, y], index) => `${index ? 'L' : 'M'}${rounded(x)},${rounded(y)}`).join('');

// points: [{ value, label }], oldest first. format(value) renders a value for the readout and screen readers.
export function sparkline(h, { label, points, format, hint, key }) {
  const gradientId = `kspark-fade-${++sparklineCount}`;
  const lastIndex = points.length - 1;
  const values = points.map(point => point.value);
  const low = Math.min(...values), high = Math.max(...values);
  const pointText = index => `${points[index].label}: ${format(points[index].value)}`;
  const summary = `${label}: ${pointText(0)} → ${pointText(lastIndex)}`;
  let active = null, width = 0;

  const svg = svgElement('svg', { role: 'img', 'aria-label': summary, height: PLOT_HEIGHT, class: 'kspark-svg' });
  const gradient = svgElement('linearGradient', { id: gradientId, x1: 0, x2: 0, y1: 0, y2: 1 });
  gradient.append(svgElement('stop', { offset: '0%', class: 'kspark-stop-top' }), svgElement('stop', { offset: '100%', class: 'kspark-stop-bottom' }));
  const defs = svgElement('defs');
  defs.append(gradient);
  const area = svgElement('path', { class: 'kspark-area', fill: `url(#${gradientId})` });
  const line = svgElement('path', { class: 'kspark-line', pathLength: 1 });
  const endDot = svgElement('circle', { class: 'kspark-end', r: 3.5 });
  const crosshair = svgElement('line', { class: 'kspark-cross', y1: 0, y2: PLOT_HEIGHT });
  const activeDot = svgElement('circle', { class: 'kspark-active', r: 4 });
  const activeMarks = svgElement('g', { 'aria-hidden': 'true', class: 'kspark-marks' });
  activeMarks.append(crosshair, activeDot);
  svg.append(defs, area, line, endDot, activeMarks);

  const readout = h('p', { class: 'kspark-readout num', 'aria-hidden': 'true' });
  const hintId = `${gradientId}-hint`;
  const scrubber = h('div', {
    class: 'kspark-scrub', role: 'slider', tabindex: '0', 'aria-label': label, 'aria-describedby': hintId,
    'aria-valuemin': 0, 'aria-valuemax': lastIndex
  });
  const plot = h('div', { class: 'kspark-plot' }, svg, scrubber, h('span', { id: hintId, class: 'sr-only' }, hint));
  const element = h('div', { class: `kspark${key != null && !drawnSparklineKeys.has(key) ? ' enter' : ''}` }, plot, readout);
  if (key != null) drawnSparklineKeys.add(key);

  const xAt = index => PADDING.left + (lastIndex > 0 ? index / lastIndex : 0.5) * Math.max(width - PADDING.left - PADDING.right, 1);
  const yAt = value => PADDING.top + (1 - (value - low) / (high - low || 1)) * (PLOT_HEIGHT - PADDING.top - PADDING.bottom);

  function showActive() {
    const index = active ?? lastIndex;
    scrubber.setAttribute('aria-valuenow', index);
    scrubber.setAttribute('aria-valuetext', pointText(index));
    readout.textContent = active == null ? `${points[0].label} – ${points[lastIndex].label}` : pointText(active);
    readout.classList.toggle('on', active != null);
    activeMarks.classList.toggle('on', active != null);
    if (active == null) return;
    const x = rounded(xAt(active));
    crosshair.setAttribute('x1', x); crosshair.setAttribute('x2', x);
    activeDot.setAttribute('cx', x); activeDot.setAttribute('cy', rounded(yAt(values[active])));
  }
  function draw() {
    svg.setAttribute('width', width);
    const coordinates = values.map((value, index) => [xAt(index), yAt(value)]);
    const path = straightPath(coordinates);
    line.setAttribute('d', path);
    area.setAttribute('d', `${path}L${rounded(xAt(lastIndex))},${PLOT_HEIGHT}L${rounded(xAt(0))},${PLOT_HEIGHT}Z`);
    endDot.setAttribute('cx', rounded(coordinates[lastIndex][0])); endDot.setAttribute('cy', rounded(coordinates[lastIndex][1]));
    showActive();
  }
  const setActive = index => { active = index; showActive(); };
  const indexAt = event => {
    const bounds = plot.getBoundingClientRect();
    const share = (event.clientX - bounds.left - PADDING.left) / Math.max(bounds.width - PADDING.left - PADDING.right, 1);
    return Math.min(lastIndex, Math.max(0, Math.round(share * lastIndex)));
  };
  scrubber.addEventListener('pointermove', event => setActive(indexAt(event)));
  scrubber.addEventListener('pointerdown', event => setActive(indexAt(event)));
  scrubber.addEventListener('pointerleave', () => setActive(null));
  scrubber.addEventListener('focus', () => { if (scrubber.matches(':focus-visible')) setActive(active ?? lastIndex); });
  scrubber.addEventListener('blur', () => setActive(null));
  scrubber.addEventListener('keydown', event => {
    const at = active ?? lastIndex;
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: lastIndex }[event.key];
    if (event.key === 'Escape') return setActive(null);
    if (next == null) return;
    event.preventDefault();
    setActive(Math.min(lastIndex, Math.max(0, next)));
  });

  const observer = new ResizeObserver(([entry]) => {
    if (!element.isConnected) return observer.disconnect();
    const measured = Math.round(entry.contentRect.width);
    if (measured !== width) { width = measured; draw(); }
  });
  observer.observe(plot);
  showActive();
  return element;
}
