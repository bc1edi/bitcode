// Placeholder: the real screen replaces this file and keeps the exported props.
import { useBitcode } from '../core/context';
import Placeholder from './Placeholder';

export type ChatProps = { onBack(): void };

export default function Chat(props: ChatProps) {
  const { state } = useBitcode();
  return <Placeholder title={state.openChat?.chat.name ?? 'Chat'} actions={[['Back', props.onBack]]} />;
}
