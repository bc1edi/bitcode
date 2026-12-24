/**
 * A small, safe Markdown reader for chat answers. The result is a tree of known nodes: HTML stays plain text,
 * images become links and only http(s) addresses are kept.
 */
export type Inline =
  | { type: 'text' | 'code'; text: string }
  | { type: 'strong' | 'em' | 'del'; children: Inline[] }
  | { type: 'link'; href: string; children: Inline[]; image?: true };

export type ListItem = { marker: string; level: number; inline: Inline[] };
export type Block =
  | { type: 'heading'; level: number; inline: Inline[] }
  | { type: 'paragraph'; lines: Inline[][] }
  | { type: 'item'; item: ListItem }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'code'; language: string; text: string; isOpen: boolean }
  | { type: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { type: 'rule' };

const MAX_INLINE = 8000;
const MAX_COLUMNS = 24;
/** For a whole message: these blocks are drawn all at once, while the rest of the list is virtualized. */
const newBudget = () => ({ cells: 2000, quoted: 400 });
const MAX_DEPTH = 5;
const FENCE = /^\s*(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const RULE = /^ {0,3}(?:(?:- *){3,}|(?:\* *){3,}|(?:_ *){3,})$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(?:\s+(.*))?$/;
const QUOTE = /^ {0,3}>\s?/;
const HEADING = /^ {0,3}(#{1,6}) +(\S.*)$/;
const TABLE_CELL = /^:?-+:?$/;
const ADDRESS = /https?:\/\/[^\s<>"'`\[\]]+/y;
const PUNCTUATION = /[!-/:-@[-`{-~]/;

const cells = (line: string) => {
  const trimmed = line.trim();
  return trimmed.slice(trimmed.startsWith('|') ? 1 : 0, trimmed.endsWith('|') ? -1 : undefined).split('|').map((cell) => cell.trim());
};
const isTableRule = (line: string | undefined) => line !== undefined && line.includes('|') && cells(line).every((cell) => TABLE_CELL.test(cell));
const startsBlock = (line: string) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line);

export function parseMarkdown(source: string, depth = 0, budget = newBudget()): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.trim()) {
      index++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1]!;
      const indent = line.length - line.trimStart().length;
      const body: string[] = [];
      let isOpen = true;
      for (index++; index < lines.length; index++) {
        const text = lines[index]!;
        const closing = text.trim();
        if (closing.length >= mark.length && closing === mark[0]!.repeat(closing.length)) {
          isOpen = false;
          index++;
          break;
        }
        body.push(text.slice(Math.min(indent, text.length - text.trimStart().length)));
      }
      blocks.push({ type: 'code', language: fence[2]!, text: body.join('\n'), isOpen });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1]!.length, inline: parseInline(heading[2]!.trimEnd().replace(/ #+$/, '')) });
      index++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
      index++;
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      for (; index < lines.length && QUOTE.test(lines[index]!); index++) body.push(lines[index]!.replace(QUOTE, ''));
      const text = body.join('\n');
      const quoted = depth < MAX_DEPTH ? parseMarkdown(text, depth + 1, budget) : [plain(text)];
      budget.quoted -= quoted.length;
      blocks.push({ type: 'quote', blocks: budget.quoted < 0 ? [plain(text)] : quoted });
      continue;
    }
    if (line.includes('|') && isTableRule(lines[index + 1])) {
      const start = index;
      for (index += 2; index < lines.length && lines[index]!.includes('|'); ) index++;
      const head = cells(line);
      const size = head.length * (index - start - 1);
      if (head.length > MAX_COLUMNS || size > budget.cells) {
        blocks.push({ type: 'code', language: '', text: lines.slice(start, index).join('\n'), isOpen: false });
        continue;
      }
      budget.cells -= size;
      const rows = lines.slice(start + 2, index).map((row) => cells(row).slice(0, head.length).map((cell) => parseInline(cell)));
      blocks.push({ type: 'table', head: head.map((cell) => parseInline(cell)), rows });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const text = [item[3] ?? ''];
      for (index++; index < lines.length && /^\s+\S/.test(lines[index]!) && !startsBlock(lines[index]!); index++) text.push(lines[index]!.trim());
      const level = Math.min(MAX_DEPTH, Math.floor(item[1]!.replace(/\t/g, '  ').length / 2));
      blocks.push({ type: 'item', item: { marker: /\d/.test(item[2]!) ? item[2]! : '•', level, inline: parseInline(text.join(' ')) } });
      continue;
    }
    const paragraph = [line];
    for (index++; index < lines.length && lines[index]!.trim() && !startsBlock(lines[index]!); index++) paragraph.push(lines[index]!);
    blocks.push({ type: 'paragraph', lines: paragraph.map((text) => parseInline(text.trim())) });
  }
  return blocks;
}

const plain = (text: string): Block => ({ type: 'paragraph', lines: [[{ type: 'text', text }]] });
const isWord = (character: string | undefined) => character !== undefined && /[\p{L}\p{N}]/u.test(character);
const isBlank = (character: string | undefined) => character === undefined || /\s/.test(character);

export function parseInline(source: string, depth = 0): Inline[] {
  if (source.length > MAX_INLINE || depth > MAX_DEPTH) return [{ type: 'text', text: source }];
  const nodes: Inline[] = [];
  const unmatched = new Set<string>();
  let text = '';
  let index = 0;
  const push = (node: Inline, next: number) => {
    if (text) nodes.push({ type: 'text', text });
    text = '';
    nodes.push(node);
    index = next;
  };
  const closing = (mark: string, from: number) => {
    if (unmatched.has(mark)) return -1;
    const needsWordEnd = mark[0] === '_';
    for (let at = source.indexOf(mark, from + 1); at !== -1; at = source.indexOf(mark, at + 1)) {
      if (mark.length === 1 && source[at + 1] === mark) {
        at++;
        continue;
      }
      if (!isBlank(source[at - 1]) && !(needsWordEnd && isWord(source[at + mark.length]))) return at;
    }
    unmatched.add(mark);
    return -1;
  };

  while (index < source.length) {
    const character = source[index]!;
    if (character === '\\' && PUNCTUATION.test(source[index + 1] ?? '')) {
      text += source[index + 1];
      index += 2;
      continue;
    }
    if (character === '`') {
      let end = index;
      while (source[end] === '`') end++;
      const mark = source.slice(index, end);
      const at = unmatched.has(mark) ? -1 : source.indexOf(mark, end);
      if (at !== -1) {
        push({ type: 'code', text: source.slice(end, at) }, at + mark.length);
      } else {
        unmatched.add(mark);
        text += mark;
        index = end;
      }
      continue;
    }
    if (character === '*' || character === '_' || character === '~') {
      const isDouble = source[index + 1] === character;
      const mark = isDouble ? character + character : character;
      const start = index + mark.length;
      const canOpen = !isBlank(source[start]) && !(character === '_' && isWord(source[index - 1])) && (isDouble || character !== '~');
      const at = canOpen ? closing(mark, start) : -1;
      if (at !== -1) {
        push({ type: character === '~' ? 'del' : isDouble ? 'strong' : 'em', children: parseInline(source.slice(start, at), depth + 1) }, at + mark.length);
      } else {
        text += mark;
        index = start;
      }
      continue;
    }
    if (character === '[' || (character === '!' && source[index + 1] === '[')) {
      const link = readLink(source, index + (character === '!' ? 2 : 1));
      if (link) {
        const children: Inline[] = character === '!' ? [{ type: 'text', text: link.label }] : parseInline(link.label, depth + 1);
        push({ type: 'link', href: link.href, children, ...(character === '!' ? { image: true as const } : null) }, link.end);
        continue;
      }
    }
    if (character === 'h' && !isWord(source[index - 1])) {
      ADDRESS.lastIndex = index;
      const match = ADDRESS.exec(source);
      if (match) {
        const href = trimAddress(match[0]);
        if (isWebAddress(href)) {
          push({ type: 'link', href, children: [{ type: 'text', text: href }] }, index + href.length);
          continue;
        }
      }
    }
    text += character;
    index++;
  }
  if (text) nodes.push({ type: 'text', text });
  return nodes;
}

const MAX_LABEL = 500;

function readLink(source: string, start: number) {
  const middle = source.indexOf('](', start);
  if (middle === -1 || middle - start > MAX_LABEL || source.slice(start, middle).includes('[')) return null;
  let end = middle + 2;
  for (let open = 1; end < source.length; end++) {
    if (/\s/.test(source[end]!)) break;
    if (source[end] === '(') open++;
    if (source[end] === ')' && --open === 0) break;
  }
  const href = source.slice(middle + 2, end);
  const close = source.indexOf(')', end);
  return close !== -1 && isWebAddress(href) ? { label: source.slice(start, middle), href, end: close + 1 } : null;
}

function trimAddress(address: string) {
  const trimmed = address.replace(/[.,;:!?*_~]+$/, '');
  return trimmed.endsWith(')') && !trimmed.includes('(') ? trimmed.replace(/\)+$/, '') : trimmed;
}

/** Refuses other schemes, and addresses whose user part hides the real host. */
export function isWebAddress(address: string) {
  return /^https?:\/\/[^\s/?#@\\]+(?:[/?#]\S*)?$/i.test(address);
}

export const hostOf = (address: string) => /^https?:\/\/([^/?#]+)/i.exec(address)?.[1] ?? address;

export const plainText = (nodes: Inline[]): string =>
  nodes.map((node) => ('text' in node ? node.text : plainText(node.children))).join('');
