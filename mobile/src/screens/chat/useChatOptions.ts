import { useRef, useState } from 'react';
import { useBitcode } from '../../core/context';
import type { Chat, ChatOptions } from '../../core/types';
import { failureText, useText } from '../../i18n';

/** Held by the chat, so that a change goes on and its failure is seen after the sheet is closed. */
export function useChatOptions(chat: Chat) {
  const t = useText();
  const { actions } = useBitcode();
  /** What the user asked for and the computer has not confirmed yet. */
  const [asked, setAsked] = useState<ChatOptions | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const latest = useRef<ChatOptions | null>(null);
  const { sat, model } = asked ?? chat;

  const change = async (next: Partial<ChatOptions>) => {
    const isSaving = latest.current !== null;
    const wanted = { sat: chat.sat, model: chat.model, ...latest.current, ...next };
    if (!isSaving && wanted.sat === chat.sat && wanted.model === chat.model) return;
    latest.current = wanted;
    setAsked(wanted);
    setProblem(null);
    if (isSaving) return;
    let sent: ChatOptions;
    let result;
    do {
      sent = latest.current;
      result = await actions.setChatOptions(chat.chatId, sent);
    } while (latest.current !== sent);
    latest.current = null;
    setAsked(null);
    if (!result.ok) setProblem(failureText(t, result.failure));
  };

  return { options: { sat, model }, isSaving: asked !== null, problem, change, forget: () => setProblem(null) };
}
