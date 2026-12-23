// Placeholder: the real screen replaces this file and keeps the exported props.
import Placeholder from './Placeholder';

export type SettingsProps = { onBack(): void };

export default function Settings(props: SettingsProps) {
  return <Placeholder title="Settings" actions={[['Back', props.onBack]]} />;
}
