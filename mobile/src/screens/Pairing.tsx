// Placeholder: the real screen replaces this file and keeps the exported props.
import { useBitcode } from '../core/context';
import Placeholder from './Placeholder';

export type PairingProps = { onBack(): void; onScanAgain(): void };

export default function Pairing(props: PairingProps) {
  const { state, actions } = useBitcode();
  const title = state.pairing.step === 'confirm' ? state.pairing.verificationNumber : state.pairing.step;
  const back = () => void actions.cancelPairing().then(props.onBack);
  return <Placeholder title={title} actions={[['Cancel', back], ['Scan again', props.onScanAgain]]} />;
}
