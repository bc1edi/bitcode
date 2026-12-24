import type { Message, OpenChat, QueuedMessage, RunOutcome } from '../../core/types.ts';
import { parseMarkdown, type Block } from '../../ui/markdown/parse.ts';

export type QueueNote = 'offline' | 'busy' | 'after' | 'blocked' | 'waiting';
export type ChatRow =
  | { key: string; kind: 'older' }
  | { key: string; kind: 'user'; text: string }
  | { key: string; kind: 'author'; copyText: string | null }
  | { key: string; kind: 'block'; block: Block }
  | { key: string; kind: 'cut' }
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

/**
 * One row for each block, so a very long answer is virtualized too.
 * The answer being written has the key of the message it will become: the list keeps its place when it ends.
 */
export function chatRows({ chat, messages, hasOlder, queue }: Omit<OpenChat, 'partial' | 'stale'>, partial: OpenChat['partial'], isConnected: boolean): ChatRow[] {
  const rows: ChatRow[] = hasOlder ? [{ key: 'older', kind: 'older' }] : [];
  messages.forEach((message, index) => isReadable(message) && rows.push(...messageRows(`m${index}`, message)));
  if (partial?.text) rows.push(...messageRows(`m${messages.length}`, { role: 'assistant', text: partial.text, truncated: partial.truncated }, true));
  const outcome = chat.state === 'idle' ? chat.lastRun?.outcome : undefined;
  if (isShown(outcome)) rows.push({ key: 'outcome', kind: 'outcome', outcome });
  queue.forEach((message, index) => rows.push({ key: message.requestId, kind: 'queued', message, note: queueNote({ chat, queue }, index, isConnected) }));
  return rows;
}
