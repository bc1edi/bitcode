// Placeholder: the real screen replaces this file and keeps the exported props.
import Placeholder from './Placeholder';

export type NewChatProps = { onBack(): void; onCreated(chatId: string): void };

export default function NewChat(props: NewChatProps) {
  return <Placeholder title="New chat" actions={[['Back', props.onBack]]} />;
}
