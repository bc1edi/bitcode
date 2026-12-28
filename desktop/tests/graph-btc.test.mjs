import test from 'node:test';
import assert from 'node:assert/strict';
import { niceCeiling, smoothPath } from '../ui/kit/graph-btc.js';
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
