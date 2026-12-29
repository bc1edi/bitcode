import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PREVIEW_LIMIT, streamPreview, syncChildren } from '../ui/stream.js';
import { parseMarkdown } from '../ui/markdown.js';

test('a short or expanded answer is shown whole', () => {
  const long = 'a'.repeat(PREVIEW_LIMIT + 1);
  assert.deepEqual(streamPreview('a'.repeat(PREVIEW_LIMIT)), { text: 'a'.repeat(PREVIEW_LIMIT), hidden: 0 });
  assert.deepEqual(streamPreview(long, { isExpanded: true }), { text: long, hidden: 0 });
});

test('a long answer keeps a stable head while the hidden count grows', () => {
  const head = `${'x'.repeat(3000)}\n\n`, text = head + 'y'.repeat(2000);
  const before = streamPreview(text), after = streamPreview(`${text}more`);
  assert.equal(before.text, 'x'.repeat(3000));
  assert.equal(after.text, before.text);
  assert.equal(after.hidden, before.hidden + 4);
  assert.equal(before.text.length + before.hidden, text.length);
});

test('the cut never splits a surrogate pair', () => {
  const { text } = streamPreview(`${'a'.repeat(PREVIEW_LIMIT - 1)}${'😀'.repeat(20)}`);
  assert.equal(text, 'a'.repeat(PREVIEW_LIMIT - 1));
});

test('a cut code block stays an open block, not runnable', () => {
  const { text } = streamPreview(`\`\`\`sh\n${'ls\n'.repeat(3000)}\`\`\``);
  const [block] = parseMarkdown(text);
  assert.equal(block.open, true);
});

function fakeParent() {
  const children = [], detached = [];
  const node = name => ({ name, remove() { detached.push(name); children.splice(children.indexOf(this), 1); } });
  const insertBefore = (child, before) => {
    if (children.includes(child)) child.remove();
    children.splice(before ? children.indexOf(before) : children.length, 0, child);
  };
  return { parent: { children, insertBefore }, node, detached };
}

test('unchanged children are never detached while others are replaced', () => {
  const { parent, node, detached } = fakeParent();
  const [first, tools, second, live, newTools, card] = ['first', 'tools', 'second', 'live', 'newTools', 'card'].map(node);
  syncChildren(parent, [first, tools, second, live]);
  syncChildren(parent, [first, newTools, second, live, card]);
  assert.deepEqual(parent.children.map(child => child.name), ['first', 'newTools', 'second', 'live', 'card']);
  assert.deepEqual(detached, ['tools']);
});
