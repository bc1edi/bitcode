// Lays tennis-ball felt over a finished picture of a Sat. Runs in a page: window.feltImage(dataUrl, options).
// Pose, light and colours come from the picture; every fibre takes the colour found at its root, and stops
// where that colour ends, so two colours meet along a clean line. The visor, the eyes and black parts stay smooth.
const DARK = 95;
const COLOUR_STEP = 46;
const SYNTHETIC_SHARE = 0.34;

function generator(state) {
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function flood(size, inside, seeds, label, labels) {
  const stack = seeds;
  let count = 0;
  while (stack.length) {
    const i = stack.pop();
    if (labels[i] || !inside(i)) continue;
    labels[i] = label;
    count++;
    const x = i % size;
    if (x > 0) stack.push(i - 1);
    if (x < size - 1) stack.push(i + 1);
    if (i >= size) stack.push(i - size);
    if (i < size * (size - 1)) stack.push(i + size);
  }
  return count;
}

function largestRegion(size, inside) {
  const labels = new Int32Array(size * size);
  let best = { label: 0, count: 0 };
  let label = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] || !inside(i)) continue;
    const count = flood(size, inside, [i], ++label, labels);
    if (count > best.count) best = { label, count };
  }
  return Uint8Array.from(labels, (value) => (value === best.label && best.label ? 1 : 0));
}

function filled(size, mask) {
  const outside = new Int32Array(size * size);
  flood(size, (i) => !mask[i], [0], 1, outside);
  return Uint8Array.from(outside, (value) => (value ? 0 : 1));
}

function grown(size, mask, radius) {
  let current = mask;
  for (let step = 0; step < radius; step++) {
    const next = current.slice();
    for (let i = size; i < current.length - size; i++) {
      if (current[i] || current[i - 1] || current[i + 1] || current[i - size] || current[i + size]) next[i] = 1;
    }
    current = next;
  }
  return current;
}

// The gloss on the visor is bright but grey, unlike the felt around it.
function withReflections(size, data, figure, visor) {
  const GREY = 45;
  const labels = new Int32Array(size * size);
  const spread = (i) => {
    const rgb = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    return Math.max(...rgb) - Math.min(...rgb);
  };
  const seeds = [];
  visor.forEach((value, i) => value && seeds.push(i));
  flood(size, (i) => visor[i] || (figure[i] && spread(i) < GREY), seeds, 1, labels);
  return Uint8Array.from(labels);
}

async function loadScaled(url, size) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, size, size);
  return { canvas, ctx };
}

// Averages opaque neighbours only, so that no background seeps into the colour of the edge.
function softened(size, data, solid, radius) {
  const sums = new Float32Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    if (!solid[i]) continue;
    for (let c = 0; c < 3; c++) sums[i * 4 + c] = data[i * 4 + c];
    sums[i * 4 + 3] = 1;
  }
  let source = sums;
  for (const [stride, across] of [[1, true], [size, false]]) {
    const target = new Float32Array(source.length);
    for (let line = 0; line < size; line++) {
      const start = across ? line * size : line;
      const running = [0, 0, 0, 0];
      for (let k = -radius; k < size; k++) {
        const add = k + radius;
        const drop = k - radius - 1;
        for (let c = 0; c < 4; c++) {
          if (add < size) running[c] += source[(start + add * stride) * 4 + c];
          if (drop >= 0) running[c] -= source[(start + drop * stride) * 4 + c];
          if (k >= 0) target[(start + k * stride) * 4 + c] = running[c];
        }
      }
    }
    source = target;
  }
  for (let i = 0; i < size * size; i++) {
    const weight = Math.max(source[i * 4 + 3], 1e-6);
    for (let c = 0; c < 3; c++) source[i * 4 + c] /= weight;
  }
  return source;
}

window.feltImage = async (url, { size = 2048, density = 0.13, length = 21, overhang = 6, seed = 7 } = {}) => {
  const { canvas, ctx } = await loadScaled(url, size);
  const image = ctx.getImageData(0, 0, size, size);
  const { data } = image;
  const figure = largestRegion(size, (i) => data[i * 4 + 3] > 110);
  const brightness = (i) => Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  const dark = Uint8Array.from(figure, (value, i) => (value && brightness(i) < DARK ? 1 : 0));
  const visor = filled(size, grown(size, withReflections(size, data, figure, largestRegion(size, (i) => dark[i])), 2));
  const smooth = Uint8Array.from(visor, (value, i) => (value || dark[i] ? 1 : 0));
  const furry = Uint8Array.from(figure, (value, i) => (value && !smooth[i] ? 1 : 0));
  const base = softened(size, data, furry, 3);

  for (let i = 0; i < size * size; i++) {
    if (!figure[i]) data[i * 4 + 3] = 0;
    else if (furry[i]) for (let c = 0; c < 3; c++) data[i * 4 + c] = base[i * 4 + c] * 0.9;
  }
  ctx.putImageData(image, 0, 0);

  const random = generator(seed);
  const colourAt = (i, c) => base[i * 4 + c];
  const roots = [];
  for (let i = 0; i < size * size; i++) if (furry[i] && random() < density) roots.push(i);
  for (let i = roots.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [roots[i], roots[j]] = [roots[j], roots[i]];
  }

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const STEPS = 6;
  for (const root of roots) {
    const synthetic = random() < SYNTHETIC_SHARE;
    const reach = length * (0.55 + random() * 0.8);
    const bend = (random() - 0.5) * (synthetic ? 0.35 : 1.1);
    let heading = random() * Math.PI * 2;
    let x = (root % size) + random();
    let y = Math.floor(root / size) + random();
    const points = [[x, y]];
    let outside = 0;
    for (let step = 0; step < STEPS; step++) {
      heading += bend + (random() - 0.5) * (synthetic ? 0.1 : 0.7);
      x += (Math.cos(heading) * reach) / STEPS;
      y += (Math.sin(heading) * reach) / STEPS;
      const at = Math.floor(y) * size + Math.floor(x);
      if (x < 1 || y < 1 || x >= size - 1 || y >= size - 1) break;
      if (!figure[at]) {
        outside += reach / STEPS;
        if (outside > overhang) break;
      } else {
        if (!furry[at]) break;
        const change = Math.hypot(colourAt(at, 0) - colourAt(root, 0), colourAt(at, 1) - colourAt(root, 1), colourAt(at, 2) - colourAt(root, 2));
        if (change > COLOUR_STEP) break;
      }
      points.push([x, y]);
    }
    if (points.length < 3) continue;
    const tone = synthetic ? 1.02 + random() * 0.18 : 0.86 + random() * 0.26;
    const wash = synthetic ? 0.05 : random() > 0.75 ? 0.1 : 0;
    const colour = [0, 1, 2].map((c) => Math.min(255, Math.round(colourAt(root, c) * tone * (1 - wash) + 245 * wash)));
    ctx.strokeStyle = `rgba(${colour.join()},${synthetic ? 0.8 : 0.9})`;
    ctx.lineWidth = (synthetic ? 1.1 : 1.8) * (size / 2048);
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (let i = 1; i < points.length - 1; i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[i + 1];
      ctx.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2);
    }
    ctx.stroke();
  }
  return canvas;
};
