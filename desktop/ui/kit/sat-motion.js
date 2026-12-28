// Single-loop Bloub 3.0.0 motion controller for the four felt Sats.
// Drives body transforms and eye paths in place inside existing SVG elements,
// falling back to the legacy static CSS/SVG look under Attuale or reduced motion.
import { createEngine, defineExpression, defineShape, RADIAL_SAMPLES, SHAPES } from './bloub-motion.js';

export const SAT_MOTION_MODES = ['current', 'reduced', 'strong'];
const DEFAULT_MODE = 'reduced';
const STORAGE_KEY = 'bitcode.satMotion';
const REDUCED_STRENGTH = 0.4;
const FELT_RADIUS = 38;
const CENTER_X = 50;
const CENTER_Y = 52;
const STATIC_VIEWBOX = '6 8 88 88';
const ANIM_VIEWBOX = '-2 -2 104 104';
const STATIC_HALO_RADIUS = 48;
const ANIM_HALO_RADIUS = 38;
const STALE_UNMOUNTED_MS = 10000;

const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

// Build the four Sat silhouettes once. felt/hash.webp is a pointy-top hexagon,
// so rotate Bloub's flat-top hexagon radii by 90 degrees clockwise.
const hex = SHAPES.find(s => s.id === 'hexagon');
const quarterTurn = RADIAL_SAMPLES / 4;
const rotateRadii = arr => arr.map((_, i) => arr[(i - quarterTurn + arr.length) % arr.length]);
const SAT_SHAPES = {
  node: SHAPES.find(s => s.id === 'circle'),
  script: SHAPES.find(s => s.id === 'squircle'),
  hash: defineShape({
    name: 'hash-hexagon-pointy',
    radii: rotateRadii(hex.radii),
    safeRadii: rotateRadii(hex.safeRadii),
    travel: hex.travel,
    faceY: hex.faceY,
    zoom: hex.zoom,
    shiftY: hex.shiftY
  }),
  merkle: SHAPES.find(s => s.id === 'diamond')
};

// Staggered phase offsets so the four Sats do not breathe or blink in unison.
const PHASE_OFFSET = { node: 0.4, script: 1.9, hash: 3.3, merkle: 4.9 };

const FACES = {
  natural: defineExpression({ from: 'natural', gap: 0.72, gaze: { yaw: 0, pitch: 3, roll: 0 }, both: { width: 0.29, height: 0.54 } }),
  focus: defineExpression({ from: 'focus', gap: 0.68, both: { width: 0.34, height: 0.3, oval: 0.65 } }),
  curious: defineExpression({ from: 'curious', gap: 0.68 }),
  smile: defineExpression({ from: 'smile', gap: 0.684, both: { height: 0.145 } }),
  concern: defineExpression({ from: 'concern', gap: 0.66, both: { width: 0.42, height: 0.185 } })
};

const STATE_MAP = {
  idle: { bloub: 'idle', face: FACES.natural },
  thinking: { bloub: 'think', face: FACES.natural },
  reading: { bloub: 'work', face: FACES.natural },
  running: { bloub: 'work', face: FACES.focus },
  drafting: { bloub: 'speak', face: FACES.natural },
  waiting: { bloub: 'listen', face: FACES.curious },
  happy: { bloub: 'idle', face: FACES.smile, enterAction: 'hop' },
  concerned: { bloub: 'idle', face: FACES.concern },
  // Preview-only state (used exclusively by the comparison page).
  sleep: { bloub: 'sleep', face: FACES.natural }
};

const PREVIEW_ACTIONS = new Set(['nod', 'startle', 'laugh', 'wink']);

function readStoredMode() {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    return SAT_MOTION_MODES.includes(v) ? v : DEFAULT_MODE;
  } catch {
    return DEFAULT_MODE;
  }
}

let currentMode = readStoredMode();
let reducedMotion = false;
let docHidden = false;
let rafId = 0;
let baseWallMs = null;
let pausedAtMs = null;
let clockSeconds = 0;
let frameCount = 0;
let lastTickMs = 0;
let listenersReady = false;
let observer = null;
let cleanupTimer = 0;

const entries = new Set();
const bySvg = new WeakMap();
const slots = new Map();

function nowMs() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function effectiveMode(entry) {
  if (reducedMotion) return 'current';
  return entry.overrideMode && SAT_MOTION_MODES.includes(entry.overrideMode) ? entry.overrideMode : currentMode;
}

function nowSeconds() {
  if (typeof performance === 'undefined') return clockSeconds;
  const now = performance.now();
  if (baseWallMs === null) baseWallMs = now;
  if (pausedAtMs !== null) return clockSeconds;
  clockSeconds = (now - baseWallMs) / 1000;
  return clockSeconds;
}

function pauseClock() {
  if (typeof performance === 'undefined' || pausedAtMs !== null) return;
  pausedAtMs = performance.now();
  if (baseWallMs !== null) clockSeconds = (pausedAtMs - baseWallMs) / 1000;
}

function resumeClock() {
  if (typeof performance === 'undefined') return;
  const now = performance.now();
  if (pausedAtMs !== null) {
    baseWallMs = now - clockSeconds * 1000;
    pausedAtMs = null;
  } else if (baseWallMs === null) {
    baseWallMs = now;
  }
}

function ensureGlobalListeners() {
  if (listenersReady || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  listenersReady = true;
  docHidden = Boolean(document.hidden);
  document.addEventListener('visibilitychange', () => {
    docHidden = Boolean(document.hidden);
    pruneEntries();
    if (docHidden) {
      pauseClock();
      stopLoop();
      scheduleCleanup();
    } else {
      resumeClock();
      syncLoopState();
    }
  });
  if (typeof globalThis.matchMedia === 'function') {
    const mq = globalThis.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotion = mq.matches;
    const onChange = e => {
      reducedMotion = Boolean(e.matches);
      applyAllModes();
      syncLoopState();
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
  if (typeof globalThis.IntersectionObserver === 'function') {
    observer = new IntersectionObserver(list => {
      for (const item of list) {
        const entry = bySvg.get(item.target);
        if (entry) {
          if (item.target.isConnected) entry.wasConnected = true;
          entry.visible = item.isIntersecting;
        }
      }
      syncLoopState();
    }, { threshold: 0 });
  }
}

function createSatEngine(id, state, now) {
  const shape = SAT_SHAPES[id] || SAT_SHAPES.node;
  const spec = STATE_MAP[state] || STATE_MAP.thinking;
  const offset = PHASE_OFFSET[id] ?? 0;
  const engine = createEngine({ state: spec.bloub, shape, face: spec.face, now: now - offset });
  engine.sample(now, 28);
  return { engine, shape, face: spec.face, state, offset, restoreTimer: 0 };
}

function formatEyePath(points) {
  let d = 'M';
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (i > 0) d += 'L';
    d += (CENTER_X + p.x * FELT_RADIUS).toFixed(2) + ' ' + (CENTER_Y + p.y * FELT_RADIUS).toFixed(2);
  }
  return d + 'Z';
}

function renderEntry(entry, now) {
  const mode = effectiveMode(entry);
  if (mode === 'current') return;
  const strength = mode === 'strong' ? 1 : REDUCED_STRENGTH;
  const frame = entry.engine.sample(now, entry.size);
  const T = frame.transform;

  // Apply full Bloub motion in Forti (1.0) and 40% damped motion in Ridotte (0.4).
  const tx = T.x * strength * FELT_RADIUS;
  const ty = T.y * strength * FELT_RADIUS;
  const deg = (T.roll * strength * 180) / Math.PI;
  const sx = 1 + (T.scaleX - 1) * strength;
  const sy = 1 + (T.scaleY - 1) * strength;
  entry.bob.setAttribute(
    'transform',
    `translate(${(CENTER_X + tx).toFixed(2)} ${(CENTER_Y + ty).toFixed(2)}) rotate(${deg.toFixed(2)}) scale(${sx.toFixed(4)} ${sy.toFixed(4)}) translate(${-CENTER_X} ${-CENTER_Y})`
  );

  const eyes = frame.eyes;
  let shiftX = 0;
  let shiftY = 0;
  if (strength < 1 && eyes.length === 2) {
    // Damp only the shared gaze/travel offset so blinks and expressions stay crisp.
    const avgX = (eyes[0].x + eyes[1].x) / 2;
    const avgY = (eyes[0].y + eyes[1].y) / 2;
    shiftX = (avgX * (strength - 1)) * FELT_RADIUS;
    shiftY = ((avgY - (entry.shape.faceY || 0)) * (strength - 1)) * FELT_RADIUS;
  }
  if (strength < 1) {
    entry.eyesGroup.setAttribute('transform', `translate(${shiftX.toFixed(2)} ${shiftY.toFixed(2)})`);
  } else if (entry.eyesGroup.hasAttribute('transform')) {
    entry.eyesGroup.removeAttribute('transform');
  }

  for (let i = 0; i < 2; i++) {
    const eye = eyes[i];
    const pathEl = entry.eyePaths[i];
    const glossEl = entry.eyeGloss[i];
    if (!eye) {
      pathEl.setAttribute('d', '');
      glossEl.setAttribute('opacity', '0');
      continue;
    }
    pathEl.setAttribute('d', formatEyePath(eye.points));
    const m = eye.matrix;
    const localScaleX = Math.hypot(m[0], m[1]);
    const localScaleY = Math.hypot(m[2], m[3]);
    const openHeight = eye.height * localScaleY;
    const glossOpacity = clamp((openHeight - 0.19) / 0.1, 0, 1) * 0.8;
    if (glossOpacity <= 0.01) {
      glossEl.setAttribute('opacity', '0');
    } else {
      const ly = -eye.height * 0.32;
      const gx = CENTER_X + (eye.x + m[2] * ly) * FELT_RADIUS;
      const gy = CENTER_Y + (eye.y + m[3] * ly) * FELT_RADIUS;
      const rx = clamp(eye.width * 0.2, 0.04, 0.085) * FELT_RADIUS * clamp(localScaleX, 0.55, 1.25);
      const ry = clamp(eye.height * 0.075, 0.025, 0.055) * FELT_RADIUS * clamp(localScaleY, 0.35, 1.25);
      const angle = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
      glossEl.setAttribute('cx', gx.toFixed(2));
      glossEl.setAttribute('cy', gy.toFixed(2));
      glossEl.setAttribute('rx', rx.toFixed(2));
      glossEl.setAttribute('ry', ry.toFixed(2));
      glossEl.setAttribute('opacity', glossOpacity.toFixed(2));
      if (Math.abs(angle) > 0.2) {
        glossEl.setAttribute('transform', `rotate(${angle.toFixed(1)} ${gx.toFixed(2)} ${gy.toFixed(2)})`);
      } else if (glossEl.hasAttribute('transform')) {
        glossEl.removeAttribute('transform');
      }
    }
  }
}

function applyEntryMode(entry) {
  const mode = effectiveMode(entry);
  const animated = mode !== 'current';
  entry.svg.dataset.satMotion = mode;
  entry.svg.classList.toggle('sat-anim', animated);
  entry.svg.setAttribute('viewBox', animated ? ANIM_VIEWBOX : STATIC_VIEWBOX);
  if (entry.halo) {
    entry.halo.setAttribute('r', String(animated ? ANIM_HALO_RADIUS : STATIC_HALO_RADIUS));
  }
  if (!animated) {
    entry.bob.removeAttribute('transform');
    entry.eyesGroup.removeAttribute('transform');
  } else {
    renderEntry(entry, nowSeconds());
  }
}

function applyAllModes() {
  pruneEntries();
  for (const entry of entries) {
    applyEntryMode(entry);
  }
}

function hasSharedData(data) {
  for (const other of entries) {
    if (other.data === data) return true;
  }
  return false;
}

function cleanupEntry(entry) {
  entries.delete(entry);
  if (observer) observer.unobserve(entry.svg);
  if (!hasSharedData(entry.data)) {
    if (entry.data.restoreTimer) {
      clearTimeout(entry.data.restoreTimer);
      entry.data.restoreTimer = 0;
    }
    if (entry.slot && slots.get(entry.slot) === entry.data) {
      slots.delete(entry.slot);
    }
  }
}

function pruneEntries(ts = nowMs()) {
  for (const entry of entries) {
    if (entry.svg.isConnected) {
      entry.wasConnected = true;
    } else if (entry.wasConnected || ts - entry.createdAtMs >= STALE_UNMOUNTED_MS) {
      cleanupEntry(entry);
    }
  }
  for (const [key, data] of slots) {
    if (!hasSharedData(data)) slots.delete(key);
  }
  if (entries.size === 0) clearCleanupTimer();
}

function clearCleanupTimer() {
  if (cleanupTimer) {
    clearTimeout(cleanupTimer);
    cleanupTimer = 0;
  }
}

function scheduleCleanup() {
  if (cleanupTimer || rafId || entries.size === 0 || typeof setTimeout !== 'function') return;
  cleanupTimer = setTimeout(() => {
    cleanupTimer = 0;
    pruneEntries();
    if (!rafId && entries.size > 0) scheduleCleanup();
  }, STALE_UNMOUNTED_MS);
  if (cleanupTimer && typeof cleanupTimer.unref === 'function') cleanupTimer.unref();
}

function hasActiveEntry() {
  pruneEntries();
  for (const entry of entries) {
    if (entry.visible && effectiveMode(entry) !== 'current') return true;
  }
  return false;
}

function stopLoop() {
  if (rafId && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(rafId);
  }
  rafId = 0;
}

function tick() {
  rafId = 0;
  pruneEntries();
  if (docHidden || reducedMotion) {
    pauseClock();
    scheduleCleanup();
    return;
  }
  const tStart = typeof performance !== 'undefined' ? performance.now() : 0;
  const now = nowSeconds();
  let active = 0;
  for (const entry of entries) {
    if (!entry.svg.isConnected || !entry.visible || effectiveMode(entry) === 'current') continue;
    renderEntry(entry, now);
    active++;
  }
  if (typeof performance !== 'undefined') lastTickMs = performance.now() - tStart;
  frameCount++;
  if (active > 0 && typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(tick);
  } else {
    scheduleCleanup();
  }
}

function syncLoopState() {
  if (typeof requestAnimationFrame !== 'function' || docHidden || reducedMotion || !hasActiveEntry()) {
    stopLoop();
    scheduleCleanup();
    return;
  }
  clearCleanupTimer();
  resumeClock();
  if (!rafId) rafId = requestAnimationFrame(tick);
}

export function registerSatMotion(svg, { id, size = 28, state = 'idle', slot = null, motion = null } = {}) {
  if (!svg || typeof svg.querySelector !== 'function') return null;
  ensureGlobalListeners();
  const bob = svg.querySelector('.bob');
  const halo = svg.querySelector('.halo');
  const eyesGroup = svg.querySelector('.eyes-bloub');
  const eyePaths = eyesGroup ? [...eyesGroup.querySelectorAll('.eye-bloub')] : [];
  const eyeGloss = eyesGroup ? [...eyesGroup.querySelectorAll('.gloss-bloub')] : [];
  if (!bob || eyePaths.length !== 2 || eyeGloss.length !== 2) return null;

  const now = nowSeconds();
  const felt = SAT_SHAPES[id] ? id : 'node';
  let data = slot ? slots.get(slot) : null;
  if (data && data.id === felt) {
    if (data.state !== state) {
      applyStateToData(data, state, now);
    }
  } else {
    data = { id: felt, ...createSatEngine(felt, state, now) };
    if (slot) slots.set(slot, data);
  }

  const entry = {
    svg,
    id: felt,
    size,
    slot,
    overrideMode: motion,
    createdAtMs: nowMs(),
    wasConnected: Boolean(svg.isConnected),
    visible: typeof globalThis.IntersectionObserver !== 'function',
    bob,
    halo,
    eyesGroup,
    eyePaths,
    eyeGloss,
    get engine() { return data.engine; },
    get shape() { return data.shape; },
    get state() { return data.state; },
    set state(v) { data.state = v; },
    get restoreTimer() { return data.restoreTimer; },
    set restoreTimer(v) { data.restoreTimer = v; },
    data
  };
  bySvg.set(svg, entry);
  entries.add(entry);
  pruneEntries();
  if (observer) observer.observe(svg);
  // Check immediately if element already sits inside viewport without waiting for IO async delay.
  if (svg.isConnected && typeof svg.getBoundingClientRect === 'function') {
    const r = svg.getBoundingClientRect();
    const vh = globalThis.innerHeight || 0;
    const vw = globalThis.innerWidth || 0;
    if (r.width > 0 && r.height > 0 && r.bottom >= 0 && r.right >= 0 && r.top <= vh && r.left <= vw) {
      entry.visible = true;
    }
  }
  applyEntryMode(entry);
  syncLoopState();
  return entry;
}

function applyStateToData(data, state, now) {
  const spec = STATE_MAP[state] || STATE_MAP.thinking;
  if (data.restoreTimer) {
    clearTimeout(data.restoreTimer);
    data.restoreTimer = 0;
  }
  data.state = state;
  data.face = spec.face;
  data.engine.setState(spec.bloub, now);
  data.engine.setFace(spec.face, now);
  if (spec.enterAction) data.engine.play(spec.enterAction, now);
}

export function updateSatMotionState(svg, state) {
  pruneEntries();
  const entry = bySvg.get(svg);
  if (!entry) return;
  if (entry.state === state) return;
  const now = nowSeconds();
  applyStateToData(entry.data, state, now);
  if (effectiveMode(entry) !== 'current') {
    renderEntry(entry, now);
    syncLoopState();
  }
}

// Test-page-only helper for previewing Bloub gestures (nod, startle, laugh, wink) and sleep.
export function triggerSatAction(svg, action) {
  pruneEntries();
  const entry = bySvg.get(svg);
  if (!entry) return false;
  if (action === 'sleep') {
    updateSatMotionState(svg, 'sleep');
    return true;
  }
  if (!PREVIEW_ACTIONS.has(action)) return false;
  const now = nowSeconds();
  if (entry.data.restoreTimer) {
    clearTimeout(entry.data.restoreTimer);
    entry.data.restoreTimer = 0;
  }
  if (entry.state === 'sleep') {
    applyStateToData(entry.data, 'idle', now);
  }
  if (action === 'laugh') {
    entry.engine.setFace(FACES.smile, now);
    entry.engine.play('laugh', now);
    entry.data.restoreTimer = setTimeout(() => {
      entry.data.restoreTimer = 0;
      const spec = STATE_MAP[entry.state] || STATE_MAP.idle;
      entry.engine.setFace(spec.face, nowSeconds());
    }, 1150);
  } else {
    entry.engine.play(action, now);
  }
  if (effectiveMode(entry) !== 'current') {
    renderEntry(entry, now);
    syncLoopState();
  }
  return true;
}

export function getSatMotionMode() {
  return currentMode;
}

export function setSatMotionMode(mode, { persist = true } = {}) {
  if (!SAT_MOTION_MODES.includes(mode)) return currentMode;
  currentMode = mode;
  if (persist) {
    try { globalThis.localStorage?.setItem(STORAGE_KEY, mode); } catch { /* ignore */ }
  }
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.satMotion = mode;
  }
  ensureGlobalListeners();
  applyAllModes();
  syncLoopState();
  return currentMode;
}

export function sampleSatAt(svg, seconds) {
  const entry = bySvg.get(svg);
  if (!entry || effectiveMode(entry) === 'current') return;
  renderEntry(entry, seconds);
}

export function getSatMotionStats() {
  pruneEntries();
  let visible = 0;
  let connected = 0;
  for (const entry of entries) {
    if (!entry.svg.isConnected) continue;
    connected++;
    if (entry.visible) visible++;
  }
  return {
    mode: currentMode,
    reducedMotion,
    hidden: docHidden,
    rafActive: rafId !== 0,
    total: connected,
    tracked: entries.size,
    slots: slots.size,
    visible,
    frameCount,
    lastTickMs
  };
}

export { STATIC_VIEWBOX, ANIM_VIEWBOX, STATIC_HALO_RADIUS, ANIM_HALO_RADIUS };
