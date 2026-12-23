// Placeholder: the real screen replaces this file and keeps the exported props.
import Placeholder from './Placeholder';

export type WelcomeProps = { onScan(): void };

export default function Welcome(props: WelcomeProps) {
  return <Placeholder title="bitcode" actions={[['Scan', props.onScan]]} />;
}
