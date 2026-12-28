/**
 * Pure SVG geometry for the compact balance history step chart.
 * Horizontal spacing always reflects real elapsed timestamps, and vertical scaling keeps BigInt precision.
 */
import type { HistoryPoint } from '../../wallet/balanceHistory.ts';

const HEADROOM_NUM = 100;
const HEADROOM_DEN = 112;
const RATIO_SCALE = 10_000n;
const DOT_SPACING = 5;

/** Horizontal positions spaced proportionally to real timestamps. */
export function timePositions(points: readonly Pick<HistoryPoint, 'time'>[], left: number, right: number): number[] {
  const last = points.length - 1;
  if (last <= 0) return points.map(() => left);
  const start = points[0]!.time;
  const duration = points[last]!.time - start;
  const span = right - left;
  if (!Number.isFinite(duration) || duration <= 0) return points.map((_, index) => left + (index / last) * span);
  return points.map(({ time }) => left + ((time - start) / duration) * span);
}

/** Vertical positions scaled in BigInt so amounts beyond Number.MAX_SAFE_INTEGER never lose precision. */
export function valuePositions(points: readonly Pick<HistoryPoint, 'value'>[], top: number, base: number): number[] {
  let peak = 0n;
  for (const { value } of points) if (value > peak) peak = value;
  if (peak === 0n) return points.map(() => base);
  const plot = base - top;
  return points.map(({ value }) => {
    const scaled = (value * RATIO_SCALE * BigInt(HEADROOM_NUM)) / (peak * BigInt(HEADROOM_DEN));
    return base - (Number(scaled) / Number(RATIO_SCALE)) * plot;
  });
}

/** A step line: each value holds flat until the next recorded timestamp. */
export function stepPath(xs: readonly number[], ys: readonly number[]): string {
  if (!xs.length || xs.length !== ys.length) return '';
  let path = `M${round(xs[0]!)},${round(ys[0]!)}`;
  for (let index = 1; index < xs.length; index += 1) {
    path += `H${round(xs[index]!)}V${round(ys[index]!)}`;
  }
  return path;
}

export function stepAreaPath(xs: readonly number[], ys: readonly number[], base: number): string {
  if (!xs.length || xs.length !== ys.length) return '';
  const last = xs.length - 1;
  return `${stepPath(xs, ys)}L${round(xs[last]!)},${round(base)}L${round(xs[0]!)},${round(base)}Z`;
}

/** Step value active at horizontal coordinate `x`, matching the drawn horizontal segment. */
function stepYAt(xs: readonly number[], ys: readonly number[], x: number): number {
  let current = ys[0]!;
  for (let index = 1; index < xs.length; index += 1) {
    if (x < xs[index]!) break;
    current = ys[index]!;
  }
  return current;
}

export type DottedGlow = {
  /** Dots right along the step line (strongest light). */
  bright: string;
  /** Dots glowing just below and around the line. */
  medium: string;
  /** Soft dotted fill tapering down toward the baseline. */
  faint: string;
};

function circleSubpath(cx: number, cy: number, radius: number): string {
  const r = round(radius);
  const d = round(radius * 2);
  return `M${round(cx - radius)},${round(cy)}a${r},${r} 0 1,0 ${d},0a${r},${r} 0 1,0 -${d},0`;
}

/** Distance from `(x, y)` to the nearest horizontal or vertical segment of the step line. */
function distanceToStep(xs: readonly number[], ys: readonly number[], x: number, y: number): number {
  let best = Infinity;
  for (let index = 0; index < xs.length - 1; index += 1) {
    const x0 = xs[index]!;
    const x1 = xs[index + 1]!;
    const y0 = ys[index]!;
    const y1 = ys[index + 1]!;
    // Horizontal segment (x0..x1, y0)
    const clampedX = Math.max(x0, Math.min(x1, x));
    const dh = Math.hypot(x - clampedX, y - y0);
    if (dh < best) best = dh;
    // Vertical segment (x1, y0..y1)
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);
    const clampedY = Math.max(minY, Math.min(maxY, y));
    const dv = Math.hypot(x - x1, y - clampedY);
    if (dv < best) best = dv;
  }
  return best;
}

/** Precomputes three SVG dot-layer paths with constant cost regardless of movement count. */
export function dottedGlowPaths(xs: readonly number[], ys: readonly number[], top: number, base: number, spacing = DOT_SPACING): DottedGlow {
  if (xs.length < 2 || xs.length !== ys.length || spacing <= 0) return { bright: '', medium: '', faint: '' };
  const startX = xs[0]!;
  const endX = xs[xs.length - 1]!;
  const span = Math.max(1, endX - startX);
  const stepX = Math.max(spacing, span / 72);
  let bright = '';
  let medium = '';
  let faint = '';

  for (let x = startX + stepX / 2; x <= endX - stepX / 4; x += stepX) {
    const lineY = stepYAt(xs, ys, x);
    for (let y = Math.max(top - 4, lineY - stepX * 2); y <= base - 2; y += spacing) {
      const dist = distanceToStep(xs, ys, x, y);
      const isUnder = y >= lineY;
      if (dist <= spacing * 0.75) {
        bright += circleSubpath(x, y, 1.45);
      } else if (dist <= spacing * 2.1 || (isUnder && y - lineY <= spacing * 2.5)) {
        medium += circleSubpath(x, y, 1.15);
      } else if (isUnder) {
        const depth = (y - lineY) / Math.max(1, base - lineY);
        if (depth < 0.78) faint += circleSubpath(x, y, 0.85);
      }
    }
  }
  return { bright, medium, faint };
}

/** Picks the nearest point in screen space when the user taps or scrubs horizontally. */
export function nearestPointIndex(xs: readonly number[], touchX: number): number {
  if (!xs.length) return 0;
  let best = 0;
  let bestDist = Math.abs(xs[0]! - touchX);
  for (let index = 1; index < xs.length; index += 1) {
    const dist = Math.abs(xs[index]! - touchX);
    if (dist <= bestDist) {
      best = index;
      bestDist = dist;
    }
  }
  return best;
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}
