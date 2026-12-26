import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseDestination } from '../src/wallet/destination.ts';
import { sha256 } from '../src/wallet/sha256.ts';

const { valid, invalid } = JSON.parse(readFileSync(new URL('./fixtures/wallet/destinations.json', import.meta.url), 'utf8'));
const address = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const digest = (bytes) => createHash('sha256').update(bytes).digest();

function base58check(version) {
  const body = Buffer.concat([Buffer.from([version]), Buffer.alloc(20, 7)]);
  let number = BigInt('0x' + Buffer.concat([body, digest(digest(body)).subarray(0, 4)]).toString('hex'));
  let text = '';
  for (; number > 0n; number /= 58n) text = BASE58[Number(number % 58n)] + text;
  return version === 0 ? '1' + text : text;
}

test('every valid example is recognised', () => {
  for (const example of valid) {
    const result = parseDestination(example.text);
    assert.equal(result.kind, example.kind, example.name);
    assert.equal(result.address.startsWith('tb1'), true, example.name);
    assert.equal(result.amount, example.amount ?? null, example.name);
  }
});

test('every invalid example is refused with its code', () => {
  for (const example of invalid) assert.deepEqual(parseDestination(example.text), { ok: false, code: example.code }, example.name);
});

test('BIP350 vectors', () => {
  const good = ['tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7',
    'tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c'];
  for (const text of good) assert.equal(parseDestination(text).ok, true, text);
  const otherNetwork = ['BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4',
    'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'];
  for (const text of otherNetwork) assert.equal(parseDestination(text).code, 'WRONG_NETWORK', text);
  const bad = [
    'tb1q0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq24jc47',
    'tb1z0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqglt7rf',
    'tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sL5k7',
    'tb1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vpggkg4j',
    'tb1pw508d6qejxtdg4y5r3zarqfsj6c3', 'tb1', 'tb1qqqqqqq', 'tc1qw508d6qejxtdg4y5r3zarvary0c5xw7kg3g4ty',
  ];
  for (const text of bad) assert.equal(parseDestination(text).code, 'DESTINATION_INVALID', text);
});

test('legacy test addresses pass base58check, mainnet ones are the wrong network', () => {
  for (const version of [0x6f, 0xc4]) {
    const text = base58check(version);
    assert.equal(parseDestination(text).address, text);
    const changed = text.slice(0, -1) + (text.endsWith('2') ? '3' : '2');
    assert.equal(parseDestination(changed).code, 'DESTINATION_INVALID');
    assert.equal(parseDestination('1' + text).code, 'DESTINATION_INVALID');
  }
  for (const version of [0x00, 0x05]) assert.equal(parseDestination(base58check(version)).code, 'WRONG_NETWORK');
  assert.equal(parseDestination(base58check(0x42)).code, 'DESTINATION_INVALID');
});

test('the hash matches the platform one across block boundaries', () => {
  for (let length = 0; length < 200; length += 1) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 31 + length) & 255);
    assert.equal(Buffer.from(sha256(bytes)).toString('hex'), digest(bytes).toString('hex'));
  }
});

test('hostile URIs', () => {
  const uri = (query) => parseDestination('bitcoin:' + address + '?' + query);
  for (const query of ['amount=1&amount=2', 'amount=1&AMOUNT=2', 'label=a&label=a', 'REQ-pay=1', 'r%65q-x=1', 'req-x', 'label=%E0%A4%A']) {
    assert.equal(uri(query).code, 'DESTINATION_INVALID', query);
  }
  for (const query of ['amount=', 'amount', 'amount=0', 'amount=-1', 'amount=1e-3', 'amount=1,5', 'amount=%201', 'amount=21000001']) {
    assert.equal(uri(query).code, 'AMOUNT_INVALID', query);
  }
  assert.equal(uri('label=%E2%80%AEevil%0A&lightning=x').label, 'evil');
  assert.equal(uri('message=two%20words').message, 'two words');
  assert.equal(uri('label=' + 'a'.repeat(500)).label.length, 120);
  assert.equal(parseDestination('BITCOIN:' + address.toUpperCase() + '?AMOUNT=1').amount, '100000000');
  for (const text of ['bitcoin:', 'bitcoin:?amount=1', 'bitcoin://' + address, address + ' ' + address, 'a'.repeat(5000), 'rgb:']) {
    assert.equal(parseDestination(text).code, 'DESTINATION_INVALID', text.slice(0, 40));
  }
});

test('an RGB invoice is only recognised by its prefix', () => {
  assert.deepEqual(parseDestination(' rgb:~/~/bcrt:utxob:example '), { ok: true, kind: 'rgb', invoice: 'rgb:~/~/bcrt:utxob:example' });
});
