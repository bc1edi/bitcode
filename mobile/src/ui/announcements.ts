import type { BitcodeState, OpenChat } from '../core/types.ts';
import type { TextKey } from '../i18n/it.ts';
import { it } from '../i18n/it.ts';
import { pairingFailureText, pendingText, stoppedText, type Translate } from '../i18n/text.ts';
import { queueNote } from '../screens/chat/rows.ts';
import { linkProblem } from './linkProblem.ts';

/** What the user has already been told. */
export type Heard = { problem: TextKey | null; state: BitcodeState };

const outcomeText = (t: Translate, outcome: string) => (`outcome_${outcome}` in it ? t(`outcome_${outcome}` as TextKey) : null);

function chatNews(t: Translate, last: OpenChat, next: OpenChat, isConnected: boolean) {
  const { chat, queue } = next;
  const news: (string | null)[] = [];
  if (chat.lastRun && chat.lastRun.runId !== last.chat.lastRun?.runId) news.push(outcomeText(t, chat.lastRun.outcome));
  if (chat.state === 'awaiting_approval') {
    const pending = pendingText(t, chat.pending);
    const isNew = last.chat.state !== chat.state || pendingText(t, last.chat.pending) !== pending;
    if (isNew) news.push(`${t('state_awaiting')}.`, pending ? t('run_awaitingBody', { list: pending }) : null);
  } else if (chat.state === 'running' && last.chat.state !== 'running') {
    news.push(`${t('run_running')}.`);
  }
  queue.forEach((message, index) => {
    const before = last.queue.find(({ requestId }) => requestId === message.requestId);
    if (message.state === 'needs_user') {
      if (before?.state !== 'needs_user') news.push(stoppedText(t, message, chat.mode));
    } else if (!before) {
      const note = queueNote(next, index, isConnected);
      if (note !== 'waiting') news.push(t(`queue_${note}`));
    }
  });
  return news;
}

function pairingNews(t: Translate, pairing: BitcodeState['pairing']) {
  switch (pairing.step) {
    case 'idle':
      return [];
    case 'requesting':
      return [t('pair_requesting')];
    case 'confirm':
      return [`${t('pair_confirm')}.`, t('pair_number', { digits: [...pairing.verificationNumber].join(' ') })];
    case 'done':
      return [`${t('pair_done')}.`];
    case 'failed': {
      const { title, body } = pairingFailureText(t, pairing);
      return [`${title}.`, body];
    }
  }
}

/** A saved chat stays on show without the computer: only a missing one is an error for the user. */
const shownError = ({ openChat, openChatError }: BitcodeState) => (openChat ? null : openChatError);

/**
 * The sentence for a screen reader after a change of state, or null. The text of an answer never counts: only its start
 * and its end do. While the phone tries again to reach the computer, the problem already told stays the last word.
 */
export function announcement(t: Translate, heard: Heard | null, state: BitcodeState): { heard: Heard; text: string | null } {
  const { phase } = state.link;
  const problem = phase === 'connecting' || phase === 'stopped' ? (heard?.problem ?? null) : (linkProblem(state.link)?.title ?? null);
  const next = { problem, state };
  const last = heard?.state;
  if (last === state) return { heard: next, text: null };
  const news: (string | null)[] = [];
  if (state.eraseIncomplete && !last?.eraseIncomplete) news.push(`${t('leftover_title')}.`);
  else if (state.removedByComputer && !last?.removedByComputer) news.push(`${t('removed_title')}.`);
  if (state.linked && problem !== (heard?.problem ?? null)) news.push(problem ? `${t(problem)}.` : t('link_back'));
  if (last && state.pairing.step !== last.pairing.step) news.push(...pairingNews(t, state.pairing));
  const error = shownError(state);
  if (error && !(last && shownError(last))) news.push(`${t(error.code === 'CHAT_NOT_FOUND' ? 'chat_unavailable' : 'chat_failed')}.`);
  if (state.openChat && last?.openChat?.chat.chatId === state.openChat.chat.chatId) news.push(...chatNews(t, last.openChat, state.openChat, phase === 'connected'));
  return { heard: next, text: news.filter(Boolean).join(' ') || null };
}
