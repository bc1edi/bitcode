import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ERROR_ACTIONS, WALLET_ERROR_ACTIONS, actionFor, backoffMs } from '../src/core/errors.ts';
import { parseEvent } from '../src/core/events.ts';
import { parseQr } from '../src/core/qr.ts';

const fixture = (name) => JSON.parse(readFileSync(new URL(`../../tests/fixtures/mobile/${name}`, import.meta.url)));
const qr = fixture('qr.json');
const variant = (change) => parseQr(JSON.stringify({ ...qr.parsed, ...change }));

test('the QR of the contract is read', () => {
  const { h: hosts, p: port, f: fingerprint, c: code } = qr.parsed;
  assert.deepEqual(parseQr(qr.text), { ok: true, link: { hosts, port, fingerprint, code } });
});

test('a QR that breaks a rule is refused', () => {
  const invalid = [
    'not json',
    '[]',
    'null',
    `${qr.text}${' '.repeat(513)}`,
    JSON.stringify({ ...qr.parsed, x: 'è'.repeat(300) }),
  ];
  for (const text of invalid) assert.deepEqual(parseQr(text), { ok: false, reason: 'invalid_qr' }, text.slice(0, 40));
  const changes = [
    { t: 'other' },
    { v: '1' },
    { h: [] },
    { h: ['8.8.8.8'] },
    { h: ['172.32.0.1'] },
    { h: ['192.168.1.01'] },
    { h: ['desktop.local'] },
    { h: Array(5).fill('10.0.0.1') },
    { p: 80 },
    { p: 65536 },
    { f: 'short' },
    { f: `${qr.parsed.f.slice(0, -1)}B` },
    { c: `${qr.parsed.c}=` },
  ];
  for (const change of changes) assert.equal(variant(change).ok, false, JSON.stringify(change));
});

test('an unknown version is told apart before the other keys are read', () => {
  assert.deepEqual(parseQr('{"t":"bitcode","v":2}'), { ok: false, reason: 'unknown_version' });
});

test('the error table is the one of the contract', () => {
  const contract = fixture('errors.json');
  assert.deepEqual(ERROR_ACTIONS, Object.fromEntries(contract.map(({ code, action }) => [code, action])));
  const wallet = [...fixture('wallet-read/errors.json'), ...fixture('wallet-propose/errors.json')];
  assert.deepEqual(WALLET_ERROR_ACTIONS, Object.fromEntries(wallet.map(({ code, action }) => [code, action])));
  assert.equal(actionFor('PROPOSAL_CLOSED', 409), 'reread');
  assert.equal(actionFor('SOMETHING_NEW', 502), 'retry_later');
  assert.equal(actionFor('SOMETHING_NEW', 418), 'stop');
  assert.equal(actionFor('UNREACHABLE', 0), 'offline');
});

test('the reconnection delays grow up to 30 seconds', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map((n) => backoffMs(n, 0)), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  assert.equal(backoffMs(0, 1), 1200);
});

test('every event of the example streams is understood', () => {
  for (const stream of fixture('streams.json')) {
    for (const { event, data } of stream.events) {
      const parsed = parseEvent({ id: null, event, data: JSON.stringify(data) });
      assert.equal(parsed === null, event === 'ping', event);
    }
  }
  for (const { event, data } of fixture('wallet-propose/events.json').map((entry) => entry.event)) {
    assert.equal(parseEvent({ id: null, event, data: JSON.stringify(data) })?.type, event);
  }
  assert.equal(parseEvent({ id: null, event: 'wallet.proposal', data: '{"proposalId":"x","state":"paid"}' }), null);
  assert.deepEqual(parseEvent({ id: null, event: 'hello', data: '{"desktopVersion":"1.3.0"}' }).features, []);
  assert.equal(parseEvent({ id: null, event: 'new.event', data: '{}' }), null);
  assert.equal(parseEvent({ id: null, event: 'hello', data: 'cut' }), null);
});
