import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeAfter, START } from '../src/screens/chat/place.ts';
import { chatRows, renumber, startIndex, startKey } from '../src/screens/chat/rows.ts';
import { asciiAddress, hostOf, isWebAddress } from '../src/ui/markdown/address.ts';
import { parseInline, parseMarkdown, plainText } from '../src/ui/markdown/parse.ts';

const text = (value) => ({ type: 'text', text: value });

test('HTML stays text and only web addresses become links', () => {
  assert.deepEqual(parseInline('<img src=x onerror=alert(1)>'), [text('<img src=x onerror=alert(1)>')]);
  for (const href of ['javascript:alert(1)', 'intent://x', 'file:///etc/passwd', 'https://bank.example@evil.example/']) {
    assert.equal(isWebAddress(href), false, href);
    assert.ok(parseInline(`[x](${href})`).every((node) => node.type !== 'link' || node.href !== href), href);
  }
  assert.deepEqual(parseInline('![logo](https://example.com/a.png)'), [{ type: 'link', href: 'https://example.com/a.png', children: [text('logo')], image: true }]);
});

test('addresses in a sentence lose the punctuation around them', () => {
  const links = parseInline('Vedi https://example.com/a_(b), poi (https://example.com/c).').filter((node) => node.type === 'link');
  assert.deepEqual(links.map((node) => node.href), ['https://example.com/a_(b)', 'https://example.com/c']);
});

test('inline marks nest, and stay as written when they do not close', () => {
  assert.deepEqual(parseInline('**a `b*` _c_**'), [{ type: 'strong', children: [text('a '), { type: 'code', text: 'b*' }, text(' '), { type: 'em', children: [text('c')] }] }]);
  for (const plain of ['2 * 3 * 4', 'snake_case_name', '**aperto', '`aperto', '[x](', 'a ~ b']) assert.equal(plainText(parseInline(plain)), plain);
  assert.equal(plainText(parseInline('\\*a\\*')), '*a*');
});

test('blocks', () => {
  const blocks = parseMarkdown('# Titolo #\n\nuno\ndue\n\n- a\n  - b\n3. c\n\n> d\n\n---\n\n| x | y |\n| --- | :-: |\n| 1 |\n\n~~~sh\nls\n~~~\n\n```ts\nconst a');
  assert.deepEqual(blocks.map((block) => block.type), ['heading', 'paragraph', 'item', 'item', 'item', 'quote', 'rule', 'table', 'code', 'code']);
  assert.equal(blocks[1].lines.length, 2);
  assert.deepEqual(blocks.slice(2, 5).map(({ item }) => [item.marker, item.level]), [['•', 0], ['•', 1], ['3.', 0]]);
  assert.equal(blocks[7].rows[0].length, 1, 'missing cells are not invented');
  assert.deepEqual(blocks.slice(8).map(({ language, text: code, isOpen }) => [language, code, isOpen]), [['sh', 'ls', false], ['ts', 'const a', true]]);
});

test('hostile text is read in a reasonable time', () => {
  const started = performance.now();
  for (const piece of ['**a ', '`a', '[a](', '> ', '# ', '_a ', '| ', '- ', '*', ' ', 'https://a', '```\n', '![', '~~a ']) {
    parseMarkdown(piece.repeat(Math.ceil(50_000 / piece.length)));
    parseMarkdown(`${piece.repeat(Math.ceil(7000 / piece.length))}\n`.repeat(7));
  }
  assert.ok(performance.now() - started < 5000);
});

const chat = { chatId: 'c', projectId: 'p', name: 'n', mode: 'manual', state: 'idle', runId: null, pending: [], canSend: true, updatedAt: 0, lastRun: null, sat: null };
const queued = (requestId, state = 'waiting') => ({ requestId, text: requestId, createdAt: 0, state, stop: state === 'needs_user' ? 'too_old' : null, canDelete: true });
const kinds = (rows) => rows.map((row) => row.kind);

test('rows go from the oldest to the newest, one for each block', () => {
  const messages = [{ role: 'user', text: 'ciao', truncated: false }, { role: 'assistant', text: 'uno\n\ndue', truncated: true }];
  const rows = chatRows({ chat: { ...chat, lastRun: { runId: 'r', outcome: 'error', endedAt: 0 } }, messages, hasOlder: true, queue: [] }, null, true);
  assert.deepEqual(kinds(rows), ['older', 'user', 'author', 'block', 'block', 'cut', 'outcome']);
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
});

test('the answer keeps its keys when it ends', () => {
  const user = { role: 'user', text: 'ciao', truncated: false };
  const partial = chatRows({ chat, messages: [user], hasOlder: false, queue: [] }, { runId: 'r', text: 'uno', truncated: false }, true);
  const final = chatRows({ chat, messages: [user, { role: 'assistant', text: 'uno', truncated: false }], hasOlder: false, queue: [] }, null, true);
  assert.deepEqual(partial.map((row) => row.key), final.map((row) => row.key));
});

test('a message keeps its number when older ones are added or dropped', () => {
  const chatOf = (from, to) => Array.from({ length: to - from }, (_, index) => ({ role: (from + index) % 2 ? 'assistant' : 'user', text: `${from + index}`, truncated: false }));
  const firsts = (...lists) => {
    let last = { messages: lists[0], first: 0 };
    return lists.slice(1).map((messages) => (last = renumber(last, messages)).first);
  };
  assert.deepEqual(firsts(chatOf(150, 200), chatOf(0, 200)), [-150], 'the saved copy, then the whole chat');
  assert.deepEqual(firsts(chatOf(0, 200), chatOf(2, 202), chatOf(4, 204)), [2, 4], 'the computer sends only the newest');
  assert.deepEqual(firsts(chatOf(0, 4), chatOf(0, 6)), [0], 'new messages');
  assert.deepEqual(firsts([], chatOf(0, 6)), [0], 'the first read');
  assert.deepEqual(firsts(chatOf(0, 4), chatOf(50, 60)), [0], 'nothing in common');
  const ok = { role: 'user', text: 'ok', truncated: false };
  assert.deepEqual(firsts([ok], [ok, ok]), [0], 'equal messages');
});

test('a long chat starts from its last rows and grows upwards', () => {
  const messages = Array.from({ length: 40 }, (_, index) => ({ role: 'user', text: `${index}`, truncated: false }));
  const rows = (list, hasOlder = true) => chatRows({ chat, messages: list, hasOlder, queue: [] }, null, true);
  const long = rows(messages);
  assert.equal(startIndex(long, startKey(long)), 25);
  assert.equal(startIndex(long, startKey(long, 25)), 9);
  assert.equal(startIndex(long, startKey(long, 9)), 0, 'with the note about older messages');
  assert.equal(startIndex(rows(messages, false), 'gone'), -1);
  assert.equal(startKey([]), null);
});

test('queued messages say why they wait', () => {
  const notes = (queue, isConnected, state = 'idle') =>
    chatRows({ chat: { ...chat, state }, messages: [], hasOlder: false, queue }, null, isConnected).map((row) => row.note);
  assert.deepEqual(notes([queued('a'), queued('b')], false), ['offline', 'after']);
  assert.deepEqual(notes([queued('a')], true, 'running'), ['busy']);
  assert.deepEqual(notes([queued('a', 'needs_user'), queued('b')], true), ['waiting', 'blocked']);
});

const count = (blocks) => blocks.reduce((sum, block) => sum + (block.type === 'table' ? block.head.length + block.rows.flat().length : block.type === 'quote' ? 1 + count(block.blocks) : 1), 0);

test('a hostile table or quote stays small', () => {
  const table = (columns, rows) => `${'|a'.repeat(columns)}|\n${'|-'.repeat(columns)}|\n${'|\n'.repeat(rows)}`;
  for (const source of [table(500, 24_000), table(20, 24_000), table(20, 40).repeat(300), `> ${table(20, 40).repeat(300).replaceAll('\n', '\n> ')}`, '> - a\n'.repeat(8000)]) {
    const blocks = parseMarkdown(source);
    assert.ok(count(blocks) < 4000, String(count(blocks)));
  }
  const [wide] = parseMarkdown(table(500, 1));
  assert.equal(wide.type, 'code');
  assert.match(wide.text, /^\|a\|a/);
});

test('an address cannot hide its host', () => {
  for (const href of ['https://bank.example\u{202E}.evil.example/', 'https://ba\u{200B}nk.example/', 'https://bank.example/\u{2066}x', 'https://bank.example%2eevil.example/', 'https://bank.example\u{FF0F}evil.example/', 'https://a\u{AD}b.example/']) {
    assert.equal(isWebAddress(href), false, JSON.stringify(href));
    assert.ok(parseInline(`[x](${href}) ${href}`).every((node) => node.type !== 'link'), JSON.stringify(href));
  }
  assert.equal(hostOf('https://b\u{FC}cher.example:8080/a'), 'xn--bcher-kva.example:8080');
  assert.equal(hostOf('https://\u{430}pple.com/'), 'xn--pple-43d.com');
  assert.equal(asciiAddress('HTTPS://\u{430}pple.com/\u{E8}?q=1'), 'https://xn--pple-43d.com/\u{E8}?q=1');
  assert.equal(asciiAddress('https://example.com'), 'https://example.com');
  assert.equal(hostOf('https://\u{4F8B}\u{3048}.\u{30C6}\u{30B9}\u{30C8}/'), new URL('https://\u{4F8B}\u{3048}.\u{30C6}\u{30B9}\u{30C8}/').host);
  assert.equal(hostOf('https://\u{1F600}a\u{43F}\u{440}\u{438}.example/'), 'https://\u{1F600}a\u{43F}\u{440}\u{438}.example/');
});

test('messages and outcomes of a newer Desktop do not break the list', () => {
  const messages = [null, { role: 'system', text: 7 }, { role: 'assistant', text: 'uno', truncated: false }];
  const rows = chatRows({ chat: { ...chat, lastRun: { runId: 'r', outcome: 'paused', endedAt: 0 } }, messages, hasOlder: false, queue: [] }, null, true);
  assert.deepEqual(kinds(rows), ['author', 'block']);
});

test('the list follows the newest row until the user scrolls up', () => {
  const scroll = (...views) => views.reduce((place, [offset, content, viewport = 600]) => placeAfter(place, { offset, content, viewport }), START);
  const atEnd = [1400, 2000];
  assert.equal(scroll(atEnd).isFollowing, true);
  assert.equal(scroll(atEnd, [1400, 2600]).isFollowing, true, 'new rows');
  assert.equal(scroll(atEnd, [1400, 2000, 300]).isFollowing, true, 'keyboard');
  assert.equal(scroll(atEnd, [900, 1700]).isFollowing, true, 'rows above measured again');
  const above = scroll(atEnd, [1200, 2000]);
  assert.deepEqual([above.isFollowing, above.isFar], [false, false]);
  assert.equal(scroll(atEnd, [1200, 2000], [1200, 5000]).isFollowing, false, 'the answer grows while the user reads above');
  assert.equal(scroll(atEnd, [500, 2000]).isFar, true);
  assert.equal(scroll(atEnd, [500, 2000], [1380, 2000]).isFollowing, true, 'back at the end');
});
