import type { SatId } from './types';

/** The same rules as Desktop, which decides the turn: src/sats/channels.mjs. A test compares the two. */
const MENTION = /(?<=^|\s)@(node|script|hash|merkle)(?![\p{L}\p{N}_@/\\-]|[.:][\p{L}\p{N}])/giu;
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/;
const INDENTED_CODE = /^(?: {4}|\t)/;
const ATTACHMENT = /^📎 /u;
const INLINE_CODE = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;

export type TextPart = { text: string; sat: SatId | null };

const hidden = (text: string) => '\0'.repeat(text.length);

function withHiddenCode(text: string) {
  let fence: string | null = null;
  const lines = text.split('\n').map((line) => {
    if (fence) {
      const mark = line.trim();
      if (mark.length >= fence.length && mark === fence[0]!.repeat(mark.length)) fence = null;
      return hidden(line);
    }
    fence = FENCE.exec(line)?.[1] ?? null;
    return fence || INDENTED_CODE.test(line) || ATTACHMENT.test(line) ? hidden(line) : line;
  });
  return lines.join('\n').replace(INLINE_CODE, hidden);
}

/** The text in order, with each @tag of a Sat outside code as a part of its own. */
export function satParts(text: string): TextPart[] {
  if (!text.includes('@')) return [{ text, sat: null }];
  const parts: TextPart[] = [];
  let at = 0;
  for (const match of withHiddenCode(text).matchAll(MENTION)) {
    const end = match.index + match[0].length;
    if (match.index > at) parts.push({ text: text.slice(at, match.index), sat: null });
    parts.push({ text: text.slice(match.index, end), sat: match[1]!.toLowerCase() as SatId });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), sat: null });
  return parts;
}
