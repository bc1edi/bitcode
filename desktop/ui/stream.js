// What the thread does while an answer is being written: a shortened view of long text, and updates in place.
export const PREVIEW_LIMIT = 3600;
const MIN_CUT = PREVIEW_LIMIT * 0.6;

const isHighSurrogate = code => code >= 0xd800 && code <= 0xdbff;

function cutPoint(text) {
  for (const breakAt of ['\n\n', '\n']) {
    const index = text.lastIndexOf(breakAt, PREVIEW_LIMIT);
    if (index >= MIN_CUT) return index;
  }
  return isHighSurrogate(text.charCodeAt(PREVIEW_LIMIT - 1)) ? PREVIEW_LIMIT - 1 : PREVIEW_LIMIT;
}

/** The head of a long answer, and how many characters after it are not shown. */
export function streamPreview(text, { isExpanded = false } = {}) {
  if (isExpanded || text.length <= PREVIEW_LIMIT) return { text, hidden: 0 };
  const cut = cutPoint(text);
  return { text: text.slice(0, cut), hidden: text.length - cut };
}

/** Children that stay are not detached, so a button keeps its click while its neighbours change. */
export function syncChildren(parent, nodes) {
  const wanted = new Set(nodes);
  for (const child of [...parent.children]) if (!wanted.has(child)) child.remove();
  nodes.forEach((node, index) => { if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] ?? null); });
}
