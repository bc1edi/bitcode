// Next steps offered under a finished turn, from what the phone already knows about the chat: no model call, no network.
// Returns ids and values only; the screen supplies the words.
import type { Chat, Message } from './types.ts';

export type PromptSuggestion =
  | { id: 'review_proposal' | 'resume_run' }
  | { id: 'check_contract'; values: { id: string } };

export type PromptFacts = {
  isEnabled: boolean;
  chat: Pick<Chat, 'canSend' | 'state' | 'pending' | 'lastRun'>;
  messages: Message[];
  queuedCount: number;
  draft: string;
  hasOpenProposal: boolean;
  /** The messages shown are the saved copy: the computer has not answered yet. */
  isStale: boolean;
};

const RECENT_MESSAGES = 6;
// A contract ID, not an RGB invoice: invoices go on with a slash after "rgb:".
const RGB_CONTRACT_ID = /rgb:[A-Za-z0-9_~]{8}(?:-[A-Za-z0-9_~]{7}){5}(?![A-Za-z0-9_~/-])/g;

/** Changes when a run ends or a message arrives, so what was offered before a send stays hidden after it. */
export const turnKey = (chat: Pick<Chat, 'lastRun'>, messages: Message[]): string =>
  [chat.lastRun?.runId, messages.length, messages.at(-1)?.role, messages.at(-1)?.text.length].join(':');

export function promptSuggestions({ isEnabled, chat, messages, queuedCount, draft, hasOpenProposal, isStale }: PromptFacts): PromptSuggestion[] {
  const isIdle = chat.canSend && chat.state === 'idle' && chat.pending.length === 0 && !queuedCount && !draft && !isStale;
  const outcome = chat.lastRun?.outcome;
  const hasRunFailed = outcome === 'error' || outcome === 'interrupted';
  // A run the user stopped offers nothing; a question without an answer only after a failure.
  if (!isEnabled || !isIdle || outcome === 'cancelled' || !messages.some((m) => m.role === 'user')) return [];
  if (!hasRunFailed && messages.at(-1)?.role !== 'assistant') return [];
  const suggestions: PromptSuggestion[] = [];
  if (hasOpenProposal) suggestions.push({ id: 'review_proposal' });
  if (hasRunFailed) suggestions.push({ id: 'resume_run' });
  const text = messages.slice(-RECENT_MESSAGES).map((m) => m.text).join('\n');
  const contractId = text.match(RGB_CONTRACT_ID)?.at(-1);
  if (contractId) suggestions.push({ id: 'check_contract', values: { id: contractId } });
  return suggestions;
}
