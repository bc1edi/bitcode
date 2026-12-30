export const PREVIEW_LIMIT = 3600;
const MIN_CUT = PREVIEW_LIMIT * 0.6;

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

function cutPoint(text: string) {
  for (const breakAt of ['\n\n', '\n']) {
    const index = text.lastIndexOf(breakAt, PREVIEW_LIMIT);
    if (index >= MIN_CUT) return index;
  }
  return isHighSurrogate(text.charCodeAt(PREVIEW_LIMIT - 1)) ? PREVIEW_LIMIT - 1 : PREVIEW_LIMIT;
}

/** The head of a long answer still being written, and how many characters after it are not shown. */
export function streamPreview(text: string, isExpanded: boolean) {
  if (isExpanded || text.length <= PREVIEW_LIMIT) return { text, hidden: 0 };
  const cut = cutPoint(text);
  return { text: text.slice(0, cut), hidden: text.length - cut };
}
