// Ported from UI Stacks Status icon (MIT, see THIRD_PARTY.md), the Todo and Done states on the 16px grid:
// each state has its own shape, so it reads without colour. A state that changes turns in and draws its mark
// (el.animate instead of motion/react); the last state per key is remembered because views re-render whole.
import { button, closeButton } from './actions.js';
import { icon } from '../icons.js';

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

// ---- Ported from UI Stacks Badge (MIT, see THIRD_PARTY.md): a full pill in one tone with an optional dot.
// The tx-state tones keep a neutral pill and colour only the dot, since those hues are too light for text.
// A badge whose label changes under the same key slides the new label in (el.animate instead of motion/react).
const lastBadgeLabelByKey = new Map();
const BADGE_RISE = { duration: 260, easing: 'cubic-bezier(.22, 1, .36, 1)' };

const badgeDot = () => {
  const svg = svgElement('svg', { width: 6, height: 6, viewBox: '0 0 8 8', class: 'kbadge-dot', 'aria-hidden': 'true' });
  svg.append(svgElement('circle', { cx: 4, cy: 4, r: 4, fill: 'currentColor' }));
  return svg;
};

// tone: neutral | accent | success | warning | danger | info | pending | mempool | confirming | confirmed
export function badge(h, { label, tone = 'neutral', dot = false, key, title }) {
  const text = h('span', { class: 'kbadge-label' }, label);
  const element = h('span', { class: `kbadge ${tone}`, title }, dot ? badgeDot() : null, text);
  const previous = key == null ? undefined : lastBadgeLabelByKey.get(key);
  if (key != null) lastBadgeLabelByKey.set(key, label);
  if (previous != null && previous !== label && !prefersReducedMotion()) {
    text.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], BADGE_RISE);
    element.querySelector('.kbadge-dot')?.animate([{ transform: 'scale(.3)' }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.34, 1.56, .64, 1)' });
  }
  return element;
}

// ---- Ported from UI Stacks Empty state (MIT, see THIRD_PARTY.md): text only, a title, one line on what happens
// next and up to two actions. It rises in the first time its key is shown, not on every re-render of the view.
const shownEmptyStateKeys = new Set();

export function emptyState(h, { key, title, description, actions = [], align = 'center', headingLevel = 4 }) {
  const entering = key != null && !shownEmptyStateKeys.has(key);
  if (key != null) shownEmptyStateKeys.add(key);
  const rows = [
    h(`h${headingLevel}`, { class: 'kempty-title' }, title),
    description ? h('p', { class: 'kempty-text' }, description) : null,
    actions.length ? h('div', { class: 'kempty-actions' }, actions.map(({ label, onClick }, index) => button(h, { label, onClick, size: 'sm', variant: index ? 'secondary' : 'primary' }))) : null
  ].filter(Boolean);
  rows.forEach((row, index) => row.style.setProperty('--row', index));
  return h('div', { class: `kempty${entering ? ' enter' : ''}`, 'data-align': align, role: 'status' }, rows);
}

// ---- Ported from UI Stacks Progress (MIT, see THIRD_PARTY.md), the bar type: a full-width fill revealed by a
// rounded clip, so it moves without re-laying out. Under the same key it eases from the last value shown.
const lastProgressShareByKey = new Map();
const PROGRESS_EASE = { duration: 600, easing: 'cubic-bezier(.22, 1, .36, 1)' };
let progressLabelCount = 0;

const clampShare = share => Math.min(1, Math.max(0, share));
const revealClip = share => `inset(0 ${(100 - share * 100).toFixed(3)}% 0 0 round 999px)`;
// Floored, so a node at 99.96% never reads as done.
const percentText = share => (share >= 1 ? '100%' : `${(Math.floor(share * 1000) / 10).toFixed(1)}%`);

const easeOutCubic = progress => 1 - (1 - progress) ** 3;

function countPercent(element, from, to, duration) {
  const startedAt = performance.now();
  const step = now => {
    const progress = Math.min(1, (now - startedAt) / duration);
    element.textContent = percentText(from + (to - from) * easeOutCubic(progress));
    if (progress < 1 && element.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// Moving dotted light drawn over the filled part of an active sync bar (no WebGL context needed).
function startProgressLight(canvas, from, to, duration) {
  if (prefersReducedMotion() || to <= 0 || to >= 1) return;
  const startedAt = performance.now();
  let frame = 0, mounted = canvas.isConnected, missedFrames = 0, stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame); frame = 0;
    document.removeEventListener('visibilitychange', onVisibility);
  };
  const schedule = () => {
    if (!stopped && !document.hidden && !prefersReducedMotion()) frame ||= requestAnimationFrame(draw);
  };
  const onVisibility = () => {
    if (document.hidden) { cancelAnimationFrame(frame); frame = 0; }
    else schedule();
  };
  const draw = now => {
    frame = 0;
    if (stopped) return;
    if (canvas.isConnected) { mounted = true; missedFrames = 0; }
    else if (mounted || ++missedFrames >= 2) return stop();
    if (prefersReducedMotion()) return stop();
    if (document.hidden) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (width && height) {
      const ratio = Math.min(devicePixelRatio || 1, 2);
      const pixelWidth = Math.round(width * ratio), pixelHeight = Math.round(height * ratio);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) { canvas.width = pixelWidth; canvas.height = pixelHeight; }
      const context = canvas.getContext('2d');
      if (!context) return stop();
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      const progress = Math.min(1, Math.max(0, (now - startedAt) / duration));
      const share = from + (to - from) * easeOutCubic(progress);
      const end = width * share;
      const isDark = getComputedStyle(document.documentElement).colorScheme === 'dark';
      const run = ((now / 1400) % 1) * (end + 80) - 20;
      context.fillStyle = isDark ? '#ffe2b8' : '#b45f00';
      for (let px = 2; px < end; px += 4) {
        for (let py = 2; py < height; py += 4) {
          const distance = run - px;
          const nearEdge = Math.exp(-((end - px) ** 2) / 900);
          const intensity = Math.max(nearEdge, distance > 0 ? Math.exp(-distance / 60) : Math.exp(-(distance * distance) / 200));
          if (intensity < 0.08) continue;
          context.globalAlpha = Math.min(1, intensity);
          context.beginPath();
          context.arc(px, py, 0.5 + 1.3 * Math.sqrt(intensity), 0, Math.PI * 2);
          context.fill();
        }
      }
      context.globalAlpha = 1;
    }
    schedule();
  };
  document.addEventListener('visibilitychange', onVisibility);
  schedule();
}

// tone: neutral | accent | success | danger. valueText is read by screen readers along with the percent.
// light: optional moving dotted sheen while syncing advances (never alters percent or accessible text).
export function progressBar(h, { label, value, max, valueText, tone = 'neutral', key, light = false }) {
  const share = clampShare(max > 0 ? value / max : 0);
  const previous = key == null ? 0 : lastProgressShareByKey.get(key) ?? 0;
  if (key != null) lastProgressShareByKey.set(key, share);
  const showLight = Boolean(light && share > 0 && share < 1);
  const labelId = `kprogress-label-${++progressLabelCount}`;
  const percent = h('span', { class: 'kprogress-percent' }, percentText(share));
  const fill = h('span', { class: 'kprogress-fill' });
  fill.style.clipPath = revealClip(share);
  const sheen = showLight ? h('canvas', { class: 'kprogress-light', 'aria-hidden': 'true' }) : null;
  const element = h('div', {
    class: `kprogress ${tone}${showLight ? ' has-light' : ''}`, role: 'progressbar', 'aria-labelledby': labelId,
    'aria-valuemin': 0, 'aria-valuemax': max, 'aria-valuenow': Math.min(max, Math.max(0, value)),
    'aria-valuetext': valueText ? `${valueText} · ${percentText(share)}` : percentText(share)
  },
  h('div', { class: 'kprogress-head' }, h('span', { id: labelId, class: 'kprogress-label' }, label),
    h('span', { class: 'kprogress-value num' }, valueText ? h('span', {}, valueText) : null, percent)),
  h('div', { class: 'kprogress-track' }, fill, sheen));
  if (previous !== share && !prefersReducedMotion()) {
    fill.animate([{ clipPath: revealClip(previous) }, { clipPath: revealClip(share) }], PROGRESS_EASE);
    countPercent(percent, previous, share, PROGRESS_EASE.duration);
  }
  if (sheen) startProgressLight(sheen, previous !== share ? previous : share, share, PROGRESS_EASE.duration);
  return element;
}

// ---- Toast (original bitcode component): a stack of short notes in the bottom corner. Newest at the bottom,
// at most MAX_VISIBLE_TOASTS.
const MAX_VISIBLE_TOASTS = 4;
const TOAST_ENTER = { duration: 240, easing: 'cubic-bezier(.22, 1, .36, 1)' };
const TOAST_EXIT = { duration: 160, easing: 'cubic-bezier(.4, 0, 1, 1)' };
const TOAST_SHIFT = { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)' };

// Pointing at or focusing any note holds every countdown, so nothing slides away while it is being read.
const countdowns = new WeakMap();
const watchedRegions = new WeakSet();

function watchRegion(region) {
  if (watchedRegions.has(region)) return;
  watchedRegions.add(region);
  const each = action => { for (const element of region.children) countdowns.get(element)?.[action](); };
  const resumeUnlessHeld = () => { if (!region.matches(':hover, :focus-within')) each('resume'); };
  region.addEventListener('pointerenter', () => each('pause'));
  region.addEventListener('focusin', () => each('pause'));
  region.addEventListener('pointerleave', () => setTimeout(resumeUnlessHeld));
  region.addEventListener('focusout', () => setTimeout(resumeUnlessHeld));
}

function slideSiblingsIntoPlace(region, leaving) {
  if (prefersReducedMotion()) { leaving.remove(); return; }
  const siblings = [...region.children].filter(element => element !== leaving);
  const before = new Map(siblings.map(element => [element, element.getBoundingClientRect().top]));
  leaving.remove();
  for (const element of siblings) {
    const shift = before.get(element) - element.getBoundingClientRect().top;
    if (shift) element.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], TOAST_SHIFT);
  }
}

function dismissToast(element) {
  if (element.dataset.leaving != null) return;
  element.dataset.leaving = '';
  clearTimeout(element.dismissTimer);
  const region = element.parentElement;
  const movement = prefersReducedMotion() ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(16px)' }];
  element.animate(movement, { ...TOAST_EXIT, fill: 'forwards' }).finished
    .catch(() => {})
    .then(() => (region ? slideSiblingsIntoPlace(region, element) : element.remove()));
}

// tone: success | error. Errors are role="alert" so they interrupt; successes ride the region's polite status.
export function showToast(h, region, { text, tone = 'success', durationMs, closeLabel }) {
  const countdown = h('span', { class: 'ktoast-countdown', 'aria-hidden': 'true' });
  countdown.style.animationDuration = `${durationMs}ms`;
  const element = h('div', { class: `toast ktoast ${tone}`, role: tone === 'error' ? 'alert' : false },
    h('span', { class: 'ktoast-mark', 'aria-hidden': 'true' }, icon(tone === 'error' ? 'issue' : 'check', { size: 16 })),
    h('span', { class: 'ktoast-text' }, text),
    closeButton(h, closeLabel, { autofocus: false, onClose: () => dismissToast(element) }),
    countdown);
  let remainingMs = durationMs, startedAt = 0;
  const run = () => { startedAt = Date.now(); element.dismissTimer = setTimeout(() => dismissToast(element), remainingMs); };
  countdowns.set(element, {
    pause: () => { if (element.dataset.paused != null) return; element.dataset.paused = ''; clearTimeout(element.dismissTimer); remainingMs -= Date.now() - startedAt; },
    resume: () => { if (element.dataset.paused == null || element.dataset.leaving != null) return; delete element.dataset.paused; run(); }
  });
  watchRegion(region);

  region.append(element);
  const visible = [...region.children].filter(child => child.dataset.leaving == null);
  for (const extra of visible.slice(0, Math.max(0, visible.length - MAX_VISIBLE_TOASTS))) dismissToast(extra);
  const entrance = prefersReducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(12px) scale(.98)' }, { opacity: 1, transform: 'none' }];
  element.animate(entrance, TOAST_ENTER);
  run();
  if (region.matches(':hover, :focus-within')) countdowns.get(element).pause();
  return element;
}
