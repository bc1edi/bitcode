import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmedBalanceHistory } from '../ui/finance.js';

const tx = (height, deltaSats, confirmed = true) => ({ txid: `t${height}${deltaSats}`, deltaSats, confirmed, height: confirmed ? height : null, time: height * 1000 });

test('the confirmed balance after each block, oldest first, with same-block transactions merged', () => {
  const history = confirmedBalanceHistory([tx(30, -4000), tx(10, 50000), tx(20, 20000), tx(20, -1000)], 65000);
  assert.deepEqual(history.map(point => [point.height, point.sats]), [[10, 50000], [20, 69000], [30, 65000]]);
});

test('mempool transactions are left out of the confirmed line', () => {
  const history = confirmedBalanceHistory([tx(10, 50000), tx(20, 20000), tx(0, 9000, false)], 70000);
  assert.deepEqual(history.map(point => point.sats), [50000, 70000]);
});

test('no line when the listed transactions do not add up to the balance', () => {
  assert.equal(confirmedBalanceHistory([tx(10, 50000), tx(20, 20000)], 90000), null);
});

test('no line from a single block', () => {
  assert.equal(confirmedBalanceHistory([tx(10, 50000)], 50000), null);
  assert.equal(confirmedBalanceHistory(undefined, 0), null);
});
