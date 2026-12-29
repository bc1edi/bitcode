import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PREVIEW_LIMIT, streamPreview } from '../src/core/streamPreview.ts';
import { chatRows } from '../src/screens/chat/rows.ts';

const chat = { chatId: 'c', projectId: 'p', name: 'n', mode: 'manual', state: 'running', runId: 'r', pending: [], canSend: true, updatedAt: 0, lastRun: null, sat: null };
const question = { role: 'user', text: 'ciao', truncated: false };
const earlier = { role: 'assistant', text: 'uno\n\ndue', truncated: false };
const messages = [question, earlier];
const long = `${'word '.repeat(600)}\n\n${'tail '.repeat(600)}`;
const written = (text, expandedRunId = null, truncated = false) =>
  chatRows({ chat, messages, hasOlder: false, queue: [] }, { runId: 'r', text, truncated }, true, 0, expandedRunId);
const moreRow = (rows) => rows.find((row) => row.kind === 'more');

test('a short or expanded answer is shown whole', () => {
  assert.deepEqual(streamPreview('a'.repeat(PREVIEW_LIMIT), false), { text: 'a'.repeat(PREVIEW_LIMIT), hidden: 0 });
  assert.deepEqual(streamPreview(long, true), { text: long, hidden: 0 });
});

test('the cut is at a paragraph, else inside the line without splitting a surrogate pair', () => {
  const preview = streamPreview(long, false);
  assert.equal(preview.text, 'word '.repeat(600));
  assert.equal(preview.text.length + preview.hidden, long.length);
  assert.equal(streamPreview(`${'a'.repeat(PREVIEW_LIMIT - 1)}${'😀'.repeat(20)}`, false).text, 'a'.repeat(PREVIEW_LIMIT - 1));
});

test('rows of finished messages and of the written head stay the same objects while the answer grows', () => {
  const before = written(long), after = written(`${long}more`);
  const same = after.filter((row) => before.includes(row)).map((row) => row.kind);
  assert.deepEqual(same, ['user', 'author', 'block', 'block', 'author', 'block']);
  assert.equal(moreRow(after).hidden, moreRow(before).hidden + 4);
});

test('expanding lasts for the rest of the run', () => {
  const rows = written(`${long}more`, 'r');
  assert.equal(moreRow(rows), undefined);
  assert.ok(rows.some((row) => row.block?.lines?.flat().some((node) => node.text?.includes('more'))));
  assert.ok(moreRow(written(long, 'another run')));
});

test('the toggle comes before the note about text left on the computer, after an open code block', () => {
  const rows = written(`\`\`\`sh\n${'ls\n'.repeat(3000)}`, null, true);
  assert.deepEqual(rows.slice(-3).map((row) => row.kind), ['block', 'more', 'cut']);
  assert.equal(rows.at(-3).block.isOpen, true);
});

test('the complete answer is shown and can be copied when the turn ends', () => {
  const answer = { role: 'assistant', text: long, truncated: false };
  const rows = chatRows({ chat: { ...chat, state: 'idle' }, messages: [...messages, answer], hasOlder: false, queue: [] }, null, true);
  assert.equal(moreRow(rows), undefined);
  assert.equal(rows.findLast((row) => row.kind === 'author').copyText, long);
});
