import test from 'node:test';
import assert from 'node:assert/strict';
import { compactDuration, compactNumber } from '../ui/numbers.js';

test('numbers under a million stay whole', () => {
  assert.equal(compactNumber(69, 'it-IT'), '69');
  assert.equal(compactNumber(999999, 'it-IT'), '999.999');
  assert.equal(compactNumber(undefined, 'it-IT'), '0');
});

test('millions and billions are shortened in both languages', () => {
  assert.equal(compactNumber(1000000, 'it-IT'), '1M');
  assert.equal(compactNumber(1783726, 'it-IT'), '1,78M');
  assert.equal(compactNumber(1783726, 'en-US'), '1.78M');
  assert.equal(compactNumber(999994999, 'it-IT'), '999,99M');
  assert.equal(compactNumber(999996000, 'it-IT'), '1 Mrd');
  assert.equal(compactNumber(2340000000, 'en-US'), '2.3B');
});

test('long durations are read in hours', () => {
  assert.equal(compactDuration(116 * 60000, 'it-IT'), '116 min');
  assert.equal(compactDuration(1166 * 60000, 'it-IT'), '19 h');
});
