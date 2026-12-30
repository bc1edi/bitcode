import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSatTurn, isSharedChannel, mentionedSat, previousOwner, satMentions } from '../src/sats/channels.mjs';
import { runSat } from '../src/sat-runtime.mjs';
import { skillBlock } from '../src/skill-block.mjs';

test('a Sat named at the start or after a space gets the turn', () => {
  for (const [text, sat] of [
    ['@hash check this', 'hash'], ['please @Node look', 'node'], ['done.\n@merkle, plan it', 'merkle'], ['ask @script.', 'script'],
    ['@hash: now', 'hash'], ['@hash then @node', 'hash'], ['read `a.js` @hash', 'hash'], ['```js\n@node\n```\n@hash go', 'hash'],
  ]) assert.equal(mentionedSat(text), sat, text);
});

test('files, addresses, code and text added by the composer name nobody', () => {
  for (const text of [
    'plain text', 'open @script.js', 'open @node/index.js', '@node_modules', '@hash-table', '@hashes', '@node:18', 'me@hash.com', 'me@hash', '(@hash)', '@satoshi',
    '`@hash`', '`x`@hash', '``a ` @hash b``', '```\n@hash go\n```', '~~~py\n@hash\ndef f(): pass\n~~~', '```\nnot closed\n@hash', '    @hash decorator',
    '📎 .bitcode/my @hash notes.md · file · 2 KB', `do it\n\n${skillBlock({ name: 'review', text: 'Then @hash checks.' })}`,
  ]) assert.equal(mentionedSat(text), null, text);
});

test('every tag outside code is found where it is written', () => {
  const text = '```\n@node\n```\n@Hash and `@script` then @merkle.';
  assert.deepEqual(satMentions(text).map(({ satId, start, end }) => [satId, text.slice(start, end)]), [['hash', '@Hash'], ['merkle', '@merkle']]);
});

test('a project file with the exact name of a Sat is a file', () => {
  const isFile = name => name === 'node';
  assert.equal(mentionedSat('explain @node', { isFile }), null);
  assert.equal(mentionedSat('explain @node to @hash', { isFile }), 'hash');
});

test('a long hostile message is read quickly', () => {
  const started = performance.now();
  for (const piece of ['`', '`a', '`` ', '@hash_', '~~~\n', '```\n', ' @']) mentionedSat(piece.repeat(Math.ceil(100_000 / piece.length)));
  assert.ok(performance.now() - started < 3000);
});

test('a chat is shared only while it has a Sat', () => {
  assert.equal(isSharedChannel({ satId: 'hash', shared: true }), true);
  for (const chat of [{ satId: 'hash' }, { satId: '', shared: true }, { shared: true }]) assert.equal(isSharedChannel(chat), false);
});

test('the third delegation of a turn is refused, also after a failed one', () => {
  const turn = createSatTurn('merkle');
  turn.end({ delegationId: turn.begin('script').delegationId });
  turn.end({ delegationId: turn.begin('hash').delegationId, reply: 'fine' });
  assert.throws(() => turn.begin('node'), { code: 'DELEGATION_CAP_REACHED' });
});

test('one Sat speaks at a time, and only one delegation is open', () => {
  const turn = createSatTurn('merkle');
  assert.throws(() => turn.begin('merkle'), { code: 'INVALID_PARAMS' });
  assert.throws(() => turn.begin('satoshi'), { code: 'INVALID_PARAMS' });
  const { delegationId } = turn.begin('hash');
  assert.deepEqual(['merkle', 'hash', 'script'].map(turn.isSpeaking), [false, true, false]);
  assert.throws(() => turn.begin('script'), { code: 'BUSY' });
  assert.throws(() => turn.end({ delegationId: 9, reply: 'x' }), { code: 'INVALID_PARAMS' });
  turn.end({ delegationId, reply: 'ok' });
  assert.equal(turn.isSpeaking('merkle'), true);
  turn.close();
  assert.equal(turn.isSpeaking('merkle'), false);
  assert.throws(() => turn.begin('script'), { code: 'CANCELLED' });
});

test('an empty or repeated reply is replaced by a note, a different one is kept', () => {
  const noteFor = (first, second) => {
    const turn = createSatTurn('merkle');
    turn.end({ delegationId: turn.begin('hash').delegationId, reply: first });
    return turn.end({ delegationId: turn.begin('hash').delegationId, reply: second }).note;
  };
  assert.equal(noteFor('All good.', ' All  good.\n'), 'Hash returned the same reply as before.');
  assert.equal(noteFor('All good.', ' \n'), 'Hash returned an empty reply.');
  assert.equal(noteFor('Balance: 5', 'Balance: -5'), null);
  assert.equal(noteFor('tb1qAb', 'tb1qaB'), null);
});

test('a hand-off is the change of owner between two user messages', () => {
  const messages = [{ role: 'user', sat: 'merkle' }, { role: 'assistant' }, { role: 'user', sat: 'merkle' }, { role: 'user', sat: 'hash' }, { role: 'user' }];
  assert.deepEqual(messages.map((_, i) => previousOwner(messages, i)), [null, null, null, 'merkle', null]);
});

test('runSat passes each delegation of Merkle through the given gate, and gives it to no other Sat', async () => {
  const seen = [], results = [];
  const target = { model: 'test', spec: 'test', provider: {} };
  const options = {
    persistence: false, target, messages: [], tools: [],
    delegate: async (agent, work) => { seen.push(agent); if (seen.length > 1) throw new Error('refused'); return `${await work()} (checked)`; },
  };
  let step = 0;
  await runSat({ ...options, satId: 'merkle', callModelImpl: async ({ system, messages, tools }) => {
    if (system.includes('Sat Identity: Hash')) { assert.deepEqual(tools, []); return { text: 'fine' }; }
    results.push(...messages.filter(m => m.role === 'tool').slice(results.length).map(m => m.content));
    return ++step < 3 ? { toolCalls: [{ id: `d${step}`, name: 'sat_delegate', args: { agent: 'hash', prompt: 'check' } }] } : { text: 'end' };
  } });
  assert.deepEqual(seen, ['hash', 'hash']);
  assert.equal(results[0], 'fine (checked)');
  assert.match(results[1], /refused/);
  await runSat({ ...options, satId: 'hash', callModelImpl: async ({ tools }) => { assert.deepEqual(tools, []); return { text: 'ok' }; } });
});
