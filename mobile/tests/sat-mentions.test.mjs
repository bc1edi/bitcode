import assert from 'node:assert/strict';
import { test } from 'node:test';
import { satMentions } from '../../src/sats/channels.mjs';
import { satParts } from '../src/core/satMentions.ts';

const TEXTS = [
  'plain text', '@hash', '@hash check this', 'please @Node look', 'done.\n@merkle, plan it', '@hash then @node', '(@hash)', 'me@hash.com', '@hash-table', '@script.js',
  '`@hash` @node', '`x`@hash', '```\n@hash\n```\n@script go', '~~~\nnot closed\n@hash', '    @hash decorator', '📎 my @hash notes.md\n@merkle',
];

test('the phone finds the same tags as Desktop and loses no text', () => {
  for (const text of TEXTS) {
    const parts = satParts(text);
    assert.equal(parts.map((part) => part.text).join(''), text);
    assert.deepEqual(parts.filter((part) => part.sat).map((part) => [part.sat, part.text]), satMentions(text).map(({ satId, start, end }) => [satId, text.slice(start, end)]), text);
  }
});
