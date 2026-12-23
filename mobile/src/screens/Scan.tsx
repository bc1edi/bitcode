// Placeholder: the real screen replaces this file and keeps the exported props.
import Placeholder from './Placeholder';

export type ScanProps = { onBack(): void; onPairing(): void };

export default function Scan(props: ScanProps) {
  return <Placeholder title="Scan" actions={[['Back', props.onBack], ['Continue', props.onPairing]]} />;
}
