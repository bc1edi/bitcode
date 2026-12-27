import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRICE_URL, createPriceReader } from '../src/wallet/prices.ts';

const NOW = 1_800_000_000_000;
const body = { time: NOW / 1000, USD: 70000, EUR: 60123.45 };
const answer = (json, ok = true) => ({ ok, json: async () => json });

function reader(replies, extra = {}) {
  const requests = [];
  let on = true;
  let time = NOW;
  const prices = createPriceReader({
    fetch: async (url, init) => {
      requests.push({ url, init });
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return typeof reply === 'function' ? reply() : reply;
    },
    enabled: () => on,
    now: () => time,
    ...extra,
  });
  return { prices, requests, turn: (value) => { on = value; }, pass: (ms) => { time += ms; } };
}

test('the request carries nothing about the user', async () => {
  const { prices, requests } = reader([answer(body)]);
  assert.deepEqual(await prices.read(), { eurCentsPerBitcoin: '6012345', at: NOW, stale: false });
  assert.equal(requests[0].url, PRICE_URL);
  assert.deepEqual(Object.keys(requests[0].init).sort(), ['credentials', 'method', 'signal']);
  assert.equal(requests[0].init.credentials, 'omit');
});

test('a wrong shape is not a price', async () => {
  const wrong = [null, 'x', [], {}, { EUR: 1 }, { ...body, EUR: '60000' }, { ...body, EUR: -1 }, { ...body, EUR: 0 },
    { ...body, EUR: Infinity }, { ...body, EUR: 1e300 }, { ...body, time: -1 }, { ...body, time: 1.5 }];
  for (const json of wrong) assert.equal(await reader([answer(json)]).prices.read(), null, JSON.stringify(json));
  assert.equal(await reader([answer(body, false)]).prices.read(), null);
  assert.equal(await reader([new Error('offline')]).prices.read(), null);
});

test('an old price is marked, whether the source or the network is late', async () => {
  const { prices, pass } = reader([answer(body), new Error('offline'), answer(body)]);
  assert.equal((await prices.read()).stale, false);
  assert.equal((await prices.read()).stale, true);
  pass(600_001);
  assert.equal((await prices.read()).stale, true);
});

test('a source that never answers is abandoned', async () => {
  const { prices, requests } = reader([() => new Promise(() => {})], { timeoutMs: 5 });
  assert.equal(await prices.read(), null);
  assert.equal(requests[0].init.signal.aborted, true);
});

test('turned off means no request, even for an answer already on its way', async () => {
  let release;
  const { prices, requests, turn } = reader([() => new Promise((resolve) => { release = () => resolve(answer(body)); })]);
  const first = prices.read();
  const second = prices.read();
  turn(false);
  release();
  assert.deepEqual(await Promise.all([first, second]), [null, null]);
  assert.equal(await prices.read(), null);
  assert.equal(requests.length, 1);
});
