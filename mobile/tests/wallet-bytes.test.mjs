import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import test from 'node:test';
import { fromBase64Url, hmacSha256, toBase64Url, toHex, utf8 } from '../src/wallet/bytes.ts';

test('HMAC-SHA256 gives the results of Node, also with keys longer than a block', () => {
  for (const keyLength of [0, 1, 20, 32, 63, 64, 65, 131]) {
    for (const length of [0, 1, 55, 56, 64, 200]) {
      const key = randomBytes(keyLength);
      const message = randomBytes(length);
      assert.equal(toHex(hmacSha256(key, message)), createHmac('sha256', key).update(message).digest('hex'), `${keyLength} ${length}`);
    }
  }
});

test('base64url comes back the same and only the canonical form is read', () => {
  for (let length = 0; length < 70; length += 1) {
    const bytes = randomBytes(length);
    assert.equal(toBase64Url(bytes), bytes.toString('base64url'));
    assert.deepEqual(Buffer.from(fromBase64Url(toBase64Url(bytes))), bytes);
  }
  for (const text of ['AA==', 'AB', 'A', 'A+/A', 'AA AA', '\n']) assert.equal(fromBase64Url(text), null, text);
});

test('text becomes UTF-8', () => {
  for (const text of ['abc', 'è €', '100% 😀']) assert.deepEqual(Buffer.from(utf8(text)), Buffer.from(text));
});
