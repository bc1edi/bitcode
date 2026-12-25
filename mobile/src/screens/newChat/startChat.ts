import type { Bitcode, NewChatMode, Result } from '../../core/types.ts';

/** Where the first message is kept until its chat exists. */
export const NEW_CHAT = 'new';

type Actions = Pick<Bitcode['actions'], 'createChat' | 'send' | 'setDraft'>;

/**
 * Creates the chat and sends its first message. Once the chat exists the answer is its id, whatever happens to the
 * message: one that cannot be sent becomes the draft of the chat, so trying again never creates a second chat.
 */
export async function startChat(actions: Actions, input: { projectId: string; mode: NewChatMode }, text: string): Promise<Result<string>> {
  const created = await actions.createChat(input);
  if (!created.ok) return created;
  const { chatId } = created.value;
  const sent = await actions.send(chatId, text);
  actions.setDraft(NEW_CHAT, '');
  if (!sent.ok) actions.setDraft(chatId, text);
  return { ok: true, value: chatId };
}
