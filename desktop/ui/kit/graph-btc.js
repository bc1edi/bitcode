// graph btc: a line chart lit from inside. A light runs along the line as it draws in, then follows the point being
// read by pointer or arrow keys. The SVG is the chart; a WebGL canvas over it only adds dotted light, so without
// WebGL or with reduced motion the chart stays complete. Styles are in styles.css ("kit: graph btc").
const SVG_NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 270;
const PLOT = { top: 14, right: 6, bottom: 34, left: 46 };
const BASELINE = HEIGHT - PLOT.bottom;
const PLOT_HEIGHT = BASELINE - PLOT.top;
const GRID_STEPS = 4;
const PIXELS_PER_DATE = 110;
const LIGHT_BLEED = 28;
const DRAW_MS = 1800;
const LINGER_MS = 900;
const LIGHT_PALETTE = ['#f7931a', '#ffb454', '#f7931a', '#ff7a1a'];
const playedKeys = new WeakSet();
let chartCount = 0;

export function niceCeiling(peak) {
  const step = Math.max(GRID_STEPS, peak) / GRID_STEPS;
  const magnitude = 10 ** Math.floor(Math.log10(step));
  return [1, 2, 2.5, 5, 10].find(factor => factor * magnitude >= step) * magnitude * GRID_STEPS;
}

// A monotone cubic: smooth between the points and never above or below them.
export function smoothPath(xs, ys) {
  const last = xs.length - 1;
  const slopes = xs.slice(1).map((x, index) => (ys[index + 1] - ys[index]) / (x - xs[index]));
  const tangents = xs.map((_, index) => {
    if (index === 0) return slopes[0];
    if (index === last) return slopes[last - 1];
    return slopes[index - 1] * slopes[index] <= 0 ? 0 : (slopes[index - 1] + slopes[index]) / 2;
  });
  slopes.forEach((slope, index) => {
    if (slope === 0) { tangents[index] = tangents[index + 1] = 0; return; }
    const start = tangents[index] / slope, end = tangents[index + 1] / slope;
    const steepness = start * start + end * end;
    if (steepness <= 9) return;
    const limit = 3 / Math.sqrt(steepness);
    tangents[index] = limit * start * slope;
    tangents[index + 1] = limit * end * slope;
  });
  return slopes.reduce((path, _, index) => {
    const third = (xs[index + 1] - xs[index]) / 3;
    return `${path}C${[xs[index] + third, ys[index] + tangents[index] * third, xs[index + 1] - third,
      ys[index + 1] - tangents[index + 1] * third, xs[index + 1], ys[index + 1]].join(',')}`;
  }, `M${xs[0]},${ys[0]}`);
}

const VERTEX_SHADER = 'attribute vec2 corner;varying vec2 v;void main(){v=corner*.5+.5;gl_Position=vec4(corner,0.,1.);}';
// uMask holds the chart in its channels: red the line, green its glow, blue the fill under it.
const FRAGMENT_SHADER = `
precision highp float;
varying vec2 v;
uniform sampler2D uMask;
uniform vec2 uSize;
uniform float uFront, uSettle, uTime, uWhiteCore;
uniform vec3 uPointer, uColor0, uColor1, uColor2, uColor3;
const float BAND = 28., TRAIL = 160., POOL = 90., CELL = 4.;
vec3 palette(float t) {
  t = fract(t) * 4.;
  if (t < 1.) return mix(uColor0, uColor1, t);
  if (t < 2.) return mix(uColor1, uColor2, t - 1.);
  if (t < 3.) return mix(uColor2, uColor3, t - 2.);
  return mix(uColor3, uColor0, t - 3.);
}
void main() {
  vec2 uv = vec2(v.x, 1. - v.y), p = uv * uSize;
  float behind = uFront - p.x;
  float wobble = (sin(p.y * .09 + uTime * 7.) + .6 * sin(p.y * .21 - uTime * 11.)) * 3. * exp(-(behind * behind) / (BAND * BAND * 9.));
  vec4 mask = texture2D(uMask, vec2(uv.x + wobble / uSize.x, uv.y));
  float front = exp(-(behind * behind) / (BAND * BAND)) * 1.7 + (behind > 0. ? exp(-behind / TRAIL) : 0.) * .75;
  vec2 toPointer = p - uPointer.xy;
  float energy = front * (1. - uSettle) + uPointer.z * exp(-dot(toPointer, toPointer) / (POOL * POOL)) * 1.25;
  float light = (mask.r + mask.g * .8 + mask.b * .275) * energy;
  vec3 color = palette(p.x / uSize.x * .85 + p.y / uSize.y * .15 - uTime * .09);
  color = mix(color, vec3(1.), clamp(mask.r * energy * uWhiteCore, 0., .85));
  float radius = length(mod(p, CELL) - CELL * .5) / (CELL * .5);
  float dots = step(radius, sqrt(clamp(light, 0., 1.)) * 1.15) * min(light * 1.6 + .25, 1.) * step(.02, light);
  float alpha = clamp(dots, 0., 1.);
  gl_FragColor = vec4(color * alpha, alpha);
}`;
const UNIFORMS = ['uSize', 'uFront', 'uSettle', 'uTime', 'uWhiteCore', 'uPointer', 'uColor0', 'uColor1', 'uColor2', 'uColor3'];
const rgbOf = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);

function createLight(canvas) {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'corner');
  gl.enableVertexAttribArray(corner); gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
  const at = Object.fromEntries(UNIFORMS.map(name => [name, gl.getUniformLocation(program, name)]));
  LIGHT_PALETTE.forEach((color, index) => gl.uniform3fv(at[`uColor${index}`], rgbOf(color)));
  return {
    setMask(mask, { width, height, isDark }) {
      canvas.width = mask.width; canvas.height = mask.height;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(at.uSize, width, height); gl.uniform1f(at.uWhiteCore, isDark ? 1 : 0);
    },
    draw({ front, settle, seconds, pointer }) {
      gl.uniform1f(at.uFront, front + LIGHT_BLEED); gl.uniform1f(at.uSettle, settle); gl.uniform1f(at.uTime, seconds);
      gl.uniform3f(at.uPointer, pointer.x + LIGHT_BLEED, pointer.y + LIGHT_BLEED, pointer.strength);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    release: () => gl.getExtension('WEBGL_lose_context')?.loseContext()
  };
}

function paintMask({ lines, width, height, scale }) {
  const mask = document.createElement('canvas');
  mask.width = Math.round(width * scale); mask.height = Math.round(height * scale);
  const context = mask.getContext('2d');
  context.fillStyle = '#000'; context.fillRect(0, 0, mask.width, mask.height);
  context.setTransform(scale, 0, 0, scale, LIGHT_BLEED * scale, LIGHT_BLEED * scale);
  context.globalCompositeOperation = 'lighter';
  const fade = context.createLinearGradient(0, PLOT.top, 0, BASELINE);
  fade.addColorStop(0, 'rgba(0,0,255,.9)'); fade.addColorStop(1, 'rgba(0,0,255,0)');
  for (const { linePath, areaPath } of lines) {
    const line = new Path2D(linePath);
    context.fillStyle = fade; context.fill(new Path2D(areaPath));
    context.filter = `blur(${6 * scale}px)`; context.strokeStyle = '#0f0'; context.lineWidth = 9; context.stroke(line);
    context.filter = 'none'; context.strokeStyle = '#f00'; context.lineWidth = 2; context.stroke(line);
  }
  return mask;
}

function svgElement(tag, attributes = {}, ...children) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

const easeInOut = share => (share < 0.5 ? 4 * share ** 3 : 1 - (-2 * share + 2) ** 3 / 2);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// points: [{ time, ...values }], at least two, oldest first. series: [{ key, name, format, tone: 'accent' | 'muted' }], the
// first one leads and a muted one is dashed. notes: rows of the readout that have no line. playKey: an object whose
// chart draws in only the first time it is shown.
export function graphBtc(h, { label, hint, points, series, notes = [], formatAxis, shortDate, longDate, playKey }) {
  const id = `gbtc-${++chartCount}`;
  const lastIndex = points.length - 1;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  const ceiling = niceCeiling(Math.max(...points.flatMap(point => series.map(({ key }) => point[key]))));
  const yOf = value => BASELINE - value / ceiling * PLOT_HEIGHT;
  const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, strength: 0, targetStrength: 0 };
  const createdAt = performance.now();
  let width = 0, xs = [], lines = [], active = null, frame = 0, drawStartedAt = 0;

  const svg = svgElement('svg', { 'aria-hidden': 'true', height: HEIGHT });
  const canvas = h('canvas', { class: 'gbtc-light' });
  const readout = h('div', { class: 'gbtc-readout' });
  const card = h('div', { class: 'gbtc-card', hidden: true }, readout);
  const datePill = h('div', { class: 'gbtc-pill num', hidden: true });
  const plot = h('div', { class: 'gbtc-plot', tabindex: '0', role: 'slider', 'aria-label': label, 'aria-describedby': `${id}-hint`,
    'aria-valuemin': 0, 'aria-valuemax': lastIndex }, svg, canvas, card, datePill);
  const element = h('div', { class: 'gbtc' },
    h('div', { class: 'gbtc-legend' }, series.map(({ name, tone }) => h('span', { class: tone }, h('i', {}), name))),
    plot, h('span', { id: `${id}-hint`, class: 'sr-only' }, hint));
  const reveal = svgElement('rect', { height: HEIGHT, width: 0 });
  const dates = svgElement('g', { class: 'gbtc-dates' }), marks = svgElement('g');
  const light = createLight(canvas);

  const pointText = index => `${longDate(points[index].time)}: ${[...series, ...notes].map(({ key, name, format }) => `${name} ${format(points[index][key])}`).join(', ')}`;
  const dateIndexes = () => {
    const step = Math.ceil(points.length / clamp(Math.floor(width / PIXELS_PER_DATE), 2, 7));
    return points.map((_, index) => index).filter(index => (lastIndex - index) % step === 0);
  };
  const dateAnchor = index => (index === lastIndex ? 'end' : index === 0 ? 'start' : 'middle');

  function lightMask() {
    const isDark = getComputedStyle(document.documentElement).colorScheme === 'dark';
    element.classList.toggle('on-dark', isDark);
    if (!light) return;
    const size = { width: width + LIGHT_BLEED * 2, height: HEIGHT + LIGHT_BLEED * 2 };
    Object.assign(canvas.style, { width: `${size.width}px`, height: `${size.height}px` });
    light.setMask(paintMask({ lines, ...size, scale: Math.min(devicePixelRatio || 1, 2) }), { ...size, isDark });
  }
  function layOut() {
    xs = points.map((_, index) => PLOT.left + index / lastIndex * (width - PLOT.left - PLOT.right));
    lines = series.map(({ key, tone }) => {
      const ys = points.map(point => yOf(point[key])), linePath = smoothPath(xs, ys);
      return { tone, ys, linePath, areaPath: `${linePath}L${xs[lastIndex]},${BASELINE}L${xs[0]},${BASELINE}Z` };
    });
    svg.setAttribute('width', width);
    const grid = Array.from({ length: GRID_STEPS + 1 }, (_, step) => {
      const value = ceiling * step / GRID_STEPS, y = yOf(value);
      const amount = svgElement('text', { x: PLOT.left - 8, y: y + 4, 'text-anchor': 'end' }, formatAxis(value));
      return svgElement('g', {}, svgElement('line', { class: step ? 'gbtc-grid' : 'gbtc-axis', x1: PLOT.left, x2: width, y1: y, y2: y }), amount);
    });
    dates.replaceChildren(...dateIndexes().map(index => svgElement('text', { x: xs[index], y: BASELINE + 20, 'text-anchor': dateAnchor(index) }, shortDate(points[index].time))));
    const paths = lines.flatMap(({ tone, linePath, areaPath }) => [
      svgElement('path', { class: `gbtc-area ${tone}`, d: areaPath, mask: `url(#${id}-mask)` }), svgElement('path', { class: `gbtc-line ${tone}`, d: linePath })]);
    svg.replaceChildren(
      svgElement('defs', {},
        svgElement('linearGradient', { id: `${id}-fade`, x2: 0, y2: 1 },
          svgElement('stop', { 'stop-color': '#fff', 'stop-opacity': 0.5 }), svgElement('stop', { offset: 1, 'stop-color': '#fff', 'stop-opacity': 0 })),
        svgElement('mask', { id: `${id}-mask`, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width, height: HEIGHT },
          svgElement('rect', { y: PLOT.top, width, height: PLOT_HEIGHT, fill: `url(#${id}-fade)` })),
        svgElement('clipPath', { id: `${id}-reveal` }, reveal)),
      ...grid, dates, svgElement('g', { 'clip-path': `url(#${id}-reveal)` }, ...paths), marks);
    lightMask();
    read(null);
  }

  // Before DRAW_MS the front crosses the chart; for LINGER_MS after it the trail fades (settle goes from 0 to 1).
  function frontAt(now) {
    if (!drawStartedAt) return { front: width + LIGHT_BLEED, settle: 1 };
    const elapsed = Math.max(0, now - drawStartedAt);
    const front = -LIGHT_BLEED + easeInOut(Math.min(1, elapsed / DRAW_MS)) * (width + LIGHT_BLEED * 2);
    return { front, settle: 1 - (1 - clamp((elapsed - DRAW_MS) / LINGER_MS, 0, 1)) ** 3 };
  }
  function drawFrame(now) {
    frame = 0;
    if (!element.isConnected) return;
    const { front, settle } = frontAt(now);
    reveal.setAttribute('width', Math.max(0, front));
    pointer.x += (pointer.targetX - pointer.x) * 0.22;
    pointer.y += (pointer.targetY - pointer.y) * 0.22;
    pointer.strength += (pointer.targetStrength - pointer.strength) * 0.14;
    light?.draw({ front, settle, seconds: (now - createdAt) / 1000, pointer });
    const isPointerLit = pointer.strength > 0.01 || pointer.targetStrength > 0;
    if (!reducedMotion.matches && (settle < 1 || isPointerLit)) requestFrame();
  }
  function requestFrame() { frame ||= requestAnimationFrame(drawFrame); }

  function read(index) {
    active = index;
    const isReading = index !== null, shown = index ?? lastIndex;
    plot.setAttribute('aria-valuenow', shown); plot.setAttribute('aria-valuetext', pointText(shown));
    card.hidden = datePill.hidden = !isReading;
    dates.classList.toggle('dim', isReading);
    pointer.targetStrength = isReading ? 1 : 0;
    requestFrame();
    if (!isReading) return marks.replaceChildren();
    const x = xs[index], point = points[index];
    marks.replaceChildren(svgElement('line', { class: 'gbtc-cross', x1: x, x2: x, y1: 6, y2: BASELINE }),
      ...lines.flatMap(({ tone, ys }) => [svgElement('circle', { class: `gbtc-halo ${tone}`, cx: x, cy: ys[index], r: 9 }), svgElement('circle', { class: `gbtc-dot ${tone}`, cx: x, cy: ys[index], r: 4 })]));
    readout.replaceChildren(h('b', {}, longDate(point.time)),
      ...[...series, ...notes].map(({ key, name, format, tone }) => h('p', {}, tone ? h('i', { class: tone }) : null, name, h('em', { class: 'num' }, format(point[key])))));
    card.style.transform = `translate(${x}px, ${PLOT.top}px)`;
    card.classList.toggle('left', x > width / 2);
    datePill.textContent = shortDate(point.time);
    datePill.style.left = `${clamp(x, 36, width - 36)}px`;
    pointer.targetX = x; pointer.targetY = lines[0].ys[index];
    if (pointer.strength < 0.02) Object.assign(pointer, { x: pointer.targetX, y: pointer.targetY });
  }
  const readAtPointer = event => {
    const share = (event.clientX - plot.getBoundingClientRect().left - PLOT.left) / (width - PLOT.left - PLOT.right);
    const index = clamp(Math.round(share * lastIndex), 0, lastIndex);
    if (index !== active) read(index);
  };
  plot.addEventListener('pointermove', readAtPointer);
  plot.addEventListener('pointerdown', readAtPointer);
  plot.addEventListener('pointerleave', () => read(null));
  plot.addEventListener('blur', () => read(null));
  plot.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active !== null) { event.preventDefault(); return read(null); }
    const at = active ?? lastIndex;
    const next = { ArrowRight: at + 1, ArrowLeft: active === null ? lastIndex : at - 1, Home: 0, End: lastIndex }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    read(clamp(next, 0, lastIndex));
  });

  const repaintLight = () => { if (width) { lightMask(); requestFrame(); } };
  const themeObserver = new MutationObserver(repaintLight);
  function release() {
    cancelAnimationFrame(frame); sizeObserver.disconnect(); themeObserver.disconnect();
    systemTheme.removeEventListener('change', repaintLight); light?.release();
  }
  function startDrawing() {
    if (reducedMotion.matches || (playKey && playedKeys.has(playKey))) return;
    if (playKey) playedKeys.add(playKey);
    drawStartedAt = performance.now();
  }
  const sizeObserver = new ResizeObserver(([entry]) => {
    if (!element.isConnected) return release();
    const measured = Math.round(entry.contentRect.width);
    if (!measured || measured === width) return;
    const isFirstLayout = width === 0;
    width = measured;
    if (isFirstLayout) startDrawing();
    layOut();
  });
  sizeObserver.observe(plot);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  systemTheme.addEventListener('change', repaintLight);
  return element;
}
