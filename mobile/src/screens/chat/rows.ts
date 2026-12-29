import { streamPreview } from '../../core/streamPreview.ts';
import type { Message, OpenChat, QueuedMessage, RunOutcome } from '../../core/types.ts';
import { parseMarkdown, type Block } from '../../ui/markdown/parse.ts';

export type QueueNote = 'offline' | 'busy' | 'after' | 'blocked' | 'waiting';
export type ChatRow =
  | { key: string; kind: 'older' }
  | { key: string; kind: 'user'; text: string }
  | { key: string; kind: 'author'; copyText: string | null }
  | { key: string; kind: 'block'; block: Block }
  | { key: string; kind: 'cut' }
  | { key: string; kind: 'more'; runId: string; hidden: number }
  | { key: string; kind: 'outcome'; outcome: Exclude<RunOutcome, 'success'> }
  | { key: string; kind: 'queued'; message: QueuedMessage; note: QueueNote };

const OUTCOMES: readonly string[] = ['error', 'cancelled', 'interrupted'] satisfies RunOutcome[];
const isShown = (outcome: RunOutcome | undefined): outcome is Exclude<RunOutcome, 'success'> => outcome !== undefined && OUTCOMES.includes(outcome);
const isReadable = (message: Message | null) => typeof message?.text === 'string';

/** Why a message in the queue waits. */
export function queueNote({ chat, queue }: Pick<OpenChat, 'chat' | 'queue'>, index: number, isConnected: boolean): QueueNote {
  const stoppedAt = queue.findIndex((message) => message.state === 'needs_user');
  if (stoppedAt !== -1 && index > stoppedAt) return 'blocked';
  if (index > 0) return 'after';
  if (!isConnected) return 'offline';
  return chat.state === 'idle' ? 'waiting' : 'busy';
}

const CACHE_SIZE = 300;
const parsed = new Map<string, Block[]>();

/** Finished messages keep their tree, so an update of the chat parses only what changed. */
function blocksOf(text: string) {
  const known = parsed.get(text);
  if (known) return known;
  const blocks = parseMarkdown(text);
  parsed.set(text, blocks);
  if (parsed.size > CACHE_SIZE) parsed.delete(parsed.keys().next().value!);
  return blocks;
}

function messageRows(key: string, { role, text, truncated }: Message, isPartial = false): ChatRow[] {
  const cut: ChatRow[] = truncated ? [{ key: `${key}-cut`, kind: 'cut' }] : [];
  if (role === 'user') return [{ key, kind: 'user', text }, ...cut];
  const blocks = isPartial ? parseMarkdown(text) : blocksOf(text);
  return [
    { key, kind: 'author', copyText: isPartial ? null : text },
    ...blocks.map((block, index): ChatRow => ({ key: `${key}-${index}`, kind: 'block', block })),
    ...cut,
  ];
}

type Built = { key: string; rows: ChatRow[] };
const finished = new WeakMap<Message, Built>();

/** The same row objects for a message that did not change, so the list does not draw it again. */
function finishedRows(key: string, message: Message) {
  const known = finished.get(message);
  if (known?.key === key) return known.rows;
  const rows = messageRows(key, message);
  finished.set(message, { key, rows });
  return rows;
}

let writtenHead: (Built & { text: string }) | null = null;

/** A long answer keeps the rows of its head while the text after it grows. */
function partialRows(key: string, partial: NonNullable<OpenChat['partial']>, expandedRunId: string | null): ChatRow[] {
  const { text, hidden } = streamPreview(partial.text, partial.runId === expandedRunId);
  if (writtenHead?.key !== key || writtenHead.text !== text) writtenHead = { key, text, rows: messageRows(key, { role: 'assistant', text, truncated: false }, true) };
  const more: ChatRow[] = hidden ? [{ key: `${key}-more`, kind: 'more', runId: partial.runId, hidden }] : [];
  const cut: ChatRow[] = partial.truncated ? [{ key: `${key}-cut`, kind: 'cut' }] : [];
  return [...writtenHead.rows, ...more, ...cut];
}

/** The messages on show and the number of the first one, from which the keys of the rows come. */
export type Numbering = { messages: Message[]; first: number };
const CONTEXT = 3;

/**
 * Messages have no id, and the saved copy of a chat has only its last ones. The last message known is looked for in the
 * new list, so that it keeps its number, and its rows their place on the screen, when older messages come or go.
 */
export function renumber(last: Numbering, messages: Message[]): Numbering {
  if (messages === last.messages) return last;
  const known = last.messages.length - 1;
  const isKnownAt = (at: number) =>
    [...Array(Math.min(CONTEXT, at + 1, known + 1)).keys()].every((back) => {
      const [before, now] = [last.messages[known - back], messages[at - back]];
      return before?.role === now?.role && before?.text === now?.text;
    });
  let at = known;
  if (known >= 0 && !isKnownAt(known)) {
    at = messages.length - 1;
    while (at >= 0 && !isKnownAt(at)) at -= 1;
  }
  return { messages, first: at < 0 ? last.first : last.first + known - at };
}

/** How many rows the list gets at a time. */
export const PAGE = 16;

/** The key of the row where the list starts when it shows `count` rows before `end`. */
export function startKey(rows: ChatRow[], end = rows.length, count = PAGE): string | null {
  const row = rows[Math.max(0, end - count)];
  return (row?.kind === 'older' ? rows[1] : row)?.key ?? null;
}

/** Where the list starts, or -1 when that row is gone. */
export function startIndex(rows: ChatRow[], key: string | null): number {
  const index = rows.findIndex((row) => row.key === key);
  return index === 1 && rows[0]?.kind === 'older' ? 0 : index;
}

/**
 * One row for each block, so a very long answer is virtualized too.
 * The answer being written has the key of the message it will become: the list keeps its place when it ends.
 */
export function chatRows(
  { chat, messages, hasOlder, queue }: Omit<OpenChat, 'partial' | 'stale'>,
  partial: OpenChat['partial'],
  isConnected: boolean,
  first = 0,
  expandedRunId: string | null = null,
): ChatRow[] {
  const rows: ChatRow[] = hasOlder ? [{ key: 'older', kind: 'older' }] : [];
  messages.forEach((message, index) => isReadable(message) && rows.push(...finishedRows(`m${first + index}`, message)));
  if (partial?.text) rows.push(...partialRows(`m${first + messages.length}`, partial, expandedRunId));
  const outcome = chat.state === 'idle' && messages.length > 0 ? chat.lastRun?.outcome : undefined;
  if (isShown(outcome)) rows.push({ key: 'outcome', kind: 'outcome', outcome });
  queue.forEach((message, index) => rows.push({ key: message.requestId, kind: 'queued', message, note: queueNote({ chat, queue }, index, isConnected) }));
  return rows;
}
