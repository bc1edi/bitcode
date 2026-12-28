import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ACTIONS,
  RADIAL_SAMPLES,
  SHAPES,
  STATES,
  createEngine,
  defineExpression,
  defineShape
} from '../ui/kit/bloub-motion.js';
import {
  ANIM_HALO_RADIUS,
  ANIM_VIEWBOX,
  SAT_MOTION_MODES,
  STATIC_HALO_RADIUS,
  STATIC_VIEWBOX,
  getSatMotionStats,
  registerSatMotion,
  setSatMotionMode
} from '../ui/kit/sat-motion.js';

const R = 38;
const hex = SHAPES.find(s => s.id === 'hexagon');
const quarter = RADIAL_SAMPLES / 4;
const rot = arr => arr.map((_, i) => arr[(i - quarter + arr.length) % arr.length]);
const satShapes = {
  node: SHAPES.find(s => s.id === 'circle'),
  script: SHAPES.find(s => s.id === 'squircle'),
  hash: defineShape({
    name: 'hash-hexagon-pointy',
    radii: rot(hex.radii),
    safeRadii: rot(hex.safeRadii),
    travel: hex.travel,
    faceY: hex.faceY,
    zoom: hex.zoom,
    shiftY: hex.shiftY
  }),
  merkle: SHAPES.find(s => s.id === 'diamond')
};

const baseFace = defineExpression({ from: 'natural', gap: 0.72, gaze: { yaw: 0, pitch: 3, roll: 0 }, both: { width: 0.29, height: 0.54 } });
const focusFace = defineExpression({ from: 'focus', gap: 0.68, both: { width: 0.34, height: 0.3, oval: 0.65 } });
const curiousFace = defineExpression({ from: 'curious', gap: 0.68 });
const smileFace = defineExpression({ from: 'smile', gap: 0.684, both: { height: 0.145 } });
const concernFace = defineExpression({ from: 'concern', gap: 0.66, both: { width: 0.42, height: 0.185 } });

test('bloub motion bundle excludes WebGL, materials, DOM and player code', () => {
  const code = readFileSync(new URL('../ui/kit/bloub-motion.js', import.meta.url), 'utf8');
  const body = code.split('\n').slice(10).join('\n');
  for (const forbidden of ['WebGL', 'requestAnimationFrame', 'document.', 'window.', 'createElement', '.gemini/antigravity-cli', '/home/']) {
    assert.equal(body.includes(forbidden), false, `unexpected reference: ${forbidden}`);
  }
  assert.deepEqual(SHAPES.map(s => s.id), ['circle', 'diamond', 'squircle', 'hexagon']);
  assert.deepEqual(STATES.map(s => s.id), ['idle', 'listen', 'think', 'work', 'speak', 'sleep']);
  assert.deepEqual(ACTIONS.map(a => a.id), ['nod', 'startle', 'hop', 'laugh', 'wink']);
  assert.deepEqual(SAT_MOTION_MODES, ['current', 'reduced', 'strong']);
  assert.equal(STATIC_VIEWBOX, '6 8 88 88');
  assert.equal(ANIM_VIEWBOX, '-2 -2 104 104');
  assert.equal(STATIC_HALO_RADIUS, 48);
  assert.equal(ANIM_HALO_RADIUS, 38);
});

test('controller switches halo/viewBox for current mode and prunes detached entries and slots', () => {
  const mkEl = () => {
    const attrs = new Map();
    const classes = new Set();
    return {
      attrs,
      dataset: {},
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k),
      hasAttribute: k => attrs.has(k),
      removeAttribute: k => attrs.delete(k),
      classList: {
        toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
        contains: name => classes.has(name)
      }
    };
  };
  const bob = mkEl();
  const halo = mkEl();
  const paths = [mkEl(), mkEl()];
  const gloss = [mkEl(), mkEl()];
  const eyesGroup = Object.assign(mkEl(), {
    querySelectorAll: sel => (sel === '.eye-bloub' ? paths : sel === '.gloss-bloub' ? gloss : [])
  });
  const svg = Object.assign(mkEl(), {
    isConnected: true,
    querySelector: sel => (sel === '.bob' ? bob : sel === '.halo' ? halo : sel === '.eyes-bloub' ? eyesGroup : null)
  });

  setSatMotionMode('current', { persist: false });
  registerSatMotion(svg, { id: 'node', size: 28, state: 'idle', slot: 'test-slot' });
  assert.equal(svg.getAttribute('viewBox'), STATIC_VIEWBOX);
  assert.equal(halo.getAttribute('r'), String(STATIC_HALO_RADIUS));
  assert.equal(getSatMotionStats().tracked, 1);
  assert.equal(getSatMotionStats().slots, 1);

  setSatMotionMode('strong', { persist: false });
  assert.equal(svg.getAttribute('viewBox'), ANIM_VIEWBOX);
  assert.equal(halo.getAttribute('r'), String(ANIM_HALO_RADIUS));

  setSatMotionMode('current', { persist: false });
  assert.equal(svg.getAttribute('viewBox'), STATIC_VIEWBOX);
  assert.equal(halo.getAttribute('r'), String(STATIC_HALO_RADIUS));

  // Detach while loop is stopped (current mode) and verify immediate prune of entry + slot.
  svg.isConnected = false;
  const stats = getSatMotionStats();
  assert.equal(stats.tracked, 0);
  assert.equal(stats.slots, 0);
});

test('hash hexagon is rotated pointy-top to match felt/hash.webp', () => {
  const deg0 = satShapes.hash.radii[0];
  const deg90 = satShapes.hash.radii[quarter];
  assert.ok(deg90 > deg0, `expected pointy-top radius at 90deg (${deg90}) > 0deg (${deg0})`);
});

test('state transitions blend smoothly without discontinuous jumps', () => {
  const engine = createEngine({ state: 'idle', shape: satShapes.node, face: baseFace, now: 0 });
  const before = engine.sample(1.0, 28);
  engine.setState('think', 1.0);
  engine.setFace(baseFace, 1.0);
  const rightAfter = engine.sample(1.0 + 1 / 60, 28);
  assert.ok(Math.abs(rightAfter.transform.x - before.transform.x) < 0.02);
  assert.ok(Math.abs(rightAfter.transform.y - before.transform.y) < 0.02);
  assert.ok(Math.abs(rightAfter.transform.roll - before.transform.roll) < 0.05);
  assert.ok(Math.abs(rightAfter.eyes[0].x - before.eyes[0].x) < 0.05);
});

test('all four Sats stay finite and inside ANIM_VIEWBOX across states and gestures at full strength', () => {
  const [, , vbW, vbH] = ANIM_VIEWBOX.split(' ').map(Number);
  const [vbX, vbY] = ANIM_VIEWBOX.split(' ').map(Number);
  const specs = [
    ['idle', baseFace, null],
    ['think', baseFace, null],
    ['work', baseFace, null],
    ['work', focusFace, null],
    ['speak', baseFace, null],
    ['listen', curiousFace, null],
    ['idle', smileFace, 'hop'],
    ['idle', concernFace, null],
    ['idle', baseFace, 'nod'],
    ['idle', baseFace, 'startle'],
    ['idle', smileFace, 'laugh'],
    ['idle', baseFace, 'wink'],
    ['sleep', baseFace, null]
  ];
  for (const [id, shape] of Object.entries(satShapes)) {
    for (const [state, face, act] of specs) {
      const engine = createEngine({ state, shape, face, now: 0 });
      engine.sample(0, 88);
      if (act) engine.play(act, 0);
      for (let t = 0; t <= 5.6; t += 1 / 20) {
        const frame = engine.sample(t, 88);
        const T = frame.transform;
        for (const v of [T.x, T.y, T.roll, T.scaleX, T.scaleY]) assert.ok(Number.isFinite(v));
        assert.equal(frame.eyes.length, 2);
        const c = Math.cos(T.roll);
        const s = Math.sin(T.roll);
        for (const eye of frame.eyes) {
          for (const p of eye.points) {
            const x = p.x * R * T.scaleX;
            const y = p.y * R * T.scaleY;
            const sx = 50 + T.x * R + x * c - y * s;
            const sy = 52 + T.y * R + x * s + y * c;
            assert.ok(sx >= vbX && sx <= vbX + vbW, `${id}:${state}:${act} eye x=${sx} out of box`);
            assert.ok(sy >= vbY && sy <= vbY + vbH, `${id}:${state}:${act} eye y=${sy} out of box`);
          }
        }
      }
    }
  }
});
