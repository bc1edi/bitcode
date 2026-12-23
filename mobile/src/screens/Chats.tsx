// Placeholder: the real screen replaces this file and keeps the exported props.
import { useBitcode } from '../core/context';
import Placeholder from './Placeholder';

export type ChatsProps = { onOpenChat(chatId: string): void; onNewChat(): void; onSettings(): void };

export default function Chats(props: ChatsProps) {
  const { state } = useBitcode();
  const chats = state.chats.map((chat): [string, () => void] => [chat.name, () => props.onOpenChat(chat.chatId)]);
  return <Placeholder title="Chats" actions={[...chats, ['New chat', props.onNewChat], ['Settings', props.onSettings]]} />;
}
