import * as THREE from "three";

const SIZE = 1024;
const FIBRES = 26000;
const RELIEF = 3;

function generator(state) {
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas2d() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  return canvas.getContext("2d", { willReadFrequently: true });
}

// Later fibres lie on top and are lighter, so the drawing doubles as a height map.
function drawFibres(ctx) {
  const random = generator(0xfe17);
  ctx.fillStyle = "#d6d6d6";
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.lineCap = "round";
  for (let i = 0; i < FIBRES; i++) {
    const synthetic = random() > 0.66;
    const depth = i / FIBRES;
    const grey = Math.round(255 * Math.min(1, 0.8 + 0.16 * depth + (random() - 0.5) * 0.16 + (synthetic ? 0.04 : 0)));
    const angle = random() * Math.PI * 2;
    const reach = (synthetic ? 34 : 24) * (0.6 + random() * 0.8);
    const bend = () => (random() - 0.5) * (synthetic ? 10 : 30);
    const x = random() * SIZE;
    const y = random() * SIZE;
    const end = [Math.cos(angle) * reach, Math.sin(angle) * reach];
    const curve = [end[0] * 0.33 + bend(), end[1] * 0.33 + bend(), end[0] * 0.66 + bend(), end[1] * 0.66 + bend(), ...end];
    ctx.strokeStyle = `rgb(${grey},${grey},${grey})`;
    ctx.lineWidth = synthetic ? 1.3 : 2.2;
    const margin = reach + 30;
    const wraps = (value) => [0, ...(value < margin ? [SIZE] : []), ...(value > SIZE - margin ? [-SIZE] : [])];
    for (const dx of wraps(x))
      for (const dy of wraps(y)) {
        const at = curve.map((value, axis) => value + (axis % 2 ? y + dy : x + dx));
        ctx.beginPath();
        ctx.moveTo(x + dx, y + dy);
        ctx.bezierCurveTo(...at);
        ctx.stroke();
      }
  }
}

function reliefFrom(heights) {
  const ctx = canvas2d();
  const image = ctx.createImageData(SIZE, SIZE);
  const height = (x, y) => heights[(((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)) * 4] / 255;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const dx = (height(x - 1, y) - height(x + 1, y)) * RELIEF;
      const dy = (height(x, y + 1) - height(x, y - 1)) * RELIEF;
      const length = Math.hypot(dx, dy, 1);
      image.data.set([dx, dy, 1].map((v) => Math.round((v / length) * 127.5 + 127.5)).concat(255), (y * SIZE + x) * 4);
    }
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}

function tiled(canvas, colorSpace) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = colorSpace;
  texture.anisotropy = 8;
  return texture;
}

// One seamless square of felt, neutral in colour so that the material's own colour dyes it.
export function createFeltMaps() {
  const ctx = canvas2d();
  drawFibres(ctx);
  const relief = reliefFrom(ctx.getImageData(0, 0, SIZE, SIZE).data);
  return { map: tiled(ctx.canvas, THREE.SRGBColorSpace), normalMap: tiled(relief, THREE.NoColorSpace) };
}
