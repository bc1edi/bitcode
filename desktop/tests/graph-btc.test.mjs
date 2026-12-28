import test from 'node:test';
import assert from 'node:assert/strict';
import { bigIntYShares, niceCeiling, pointPositions, smoothPath, stepPath } from '../ui/kit/graph-btc.js';
import { axisNumber } from '../ui/numbers.js';
import { everyUsageDay } from '../ui/usage-days.js';

const NOON = Date.parse('2026-12-28T12:00:00Z');
const day = (key, inputTokens, outputTokens, runs = 1) => ({ key, inputTokens, outputTokens, runs, errors: 0 });
const dates = days => days.map(({ time }) => new Date(time).toISOString().slice(0, 10));

test('days without a run count as zero, up to today', () => {
  const days = everyUsageDay({ since: 0, byDay: [day('2026-12-24', 10, 5), day('2026-12-26', 7, 1, 2)] }, NOON);
  assert.deepEqual(dates(days), ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28']);
  assert.deepEqual(days.map(({ totalTokens }) => totalTokens), [15, 0, 8, 0, 0]);
  assert.equal(days[2].runs, 2); assert.equal(days[2].outputTokens, 1);
});

test('a chosen period starts at its first day and a single day still makes a line', () => {
  const week = everyUsageDay({ since: NOON - 7 * 86_400_000, byDay: [day('2026-12-28', 1, 1)] }, NOON);
  assert.equal(week.length, 8); assert.equal(dates(week)[0], '2026-12-21');
  assert.deepEqual(dates(everyUsageDay({ since: 0, byDay: [day('2026-12-28', 1, 1)] }, NOON)), ['2026-12-27', '2026-12-28']);
});

test('the scale ends on a round number above the peak', () => {
  assert.deepEqual([862600, 1000000, 3, 0].map(niceCeiling), [1000000, 1000000, 4, 4]);
  assert.deepEqual([0, 500, 250000, 1000000].map(value => axisNumber(value, 'it-IT')), ['0', '500', '250K', '1M']);
});

test('the curve passes through the points and never goes past them', () => {
  const ys = [200, 200, 20, 200, 180];
  const path = smoothPath([0, 10, 20, 30, 40], ys);
  const heights = path.match(/-?[\d.]+,-?[\d.]+/g).map(pair => Number(pair.split(',')[1]));
  assert.ok(Math.min(...heights) >= Math.min(...ys)); assert.ok(Math.max(...heights) <= Math.max(...ys));
  assert.ok(path.startsWith('M0,200') && path.endsWith('40,180'));
});

test('the step line holds each value until the next point', () => {
  assert.equal(stepPath([], []), '');
  assert.equal(stepPath([10], [80]), 'M10,80');
  assert.equal(stepPath([10, 40, 110], [80, 30, 50]), 'M10,80H40V30H110V50');
});

test('points can be spaced by real timestamps or evenly by index', () => {
  const points = [{ time: 1000 }, { time: 2000 }, { time: 5000 }];
  assert.deepEqual(pointPositions(points, 10, 110, false), [10, 60, 110]);
  assert.deepEqual(pointPositions(points, 10, 110, true), [10, 35, 110]);
  assert.deepEqual(pointPositions([{ time: 1000 }, { time: 1000 }], 10, 110, true), [10, 110]);
  assert.deepEqual(pointPositions([{ time: 1000 }], 10, 110, true), [10]);
});

test('BigInt Y normalization preserves small differences beyond 2^53', () => {
  const high = bigIntYShares([9_007_199_254_740_993n, 9_007_199_254_740_994n, 9_007_199_254_740_995n]);
  assert.equal(high[0], 0);
  assert.ok(high[1] > high[0] && high[2] > high[1]);
  assert.deepEqual(bigIntYShares([0n, 0n]), [0, 0]);
  assert.deepEqual(bigIntYShares([500n, 500n]), [0.85, 0.85]);
  const wide = bigIntYShares([5_000n, 20_000n, 12_000n]);
  assert.ok(wide[0] > 0 && wide[1] > wide[2] && wide[2] > wide[0]);
});
