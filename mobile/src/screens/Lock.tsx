// Placeholder: the real screen replaces this file and keeps the exported props.
import { useBitcode } from '../core/context';
import Placeholder from './Placeholder';

export default function Lock() {
  const { actions } = useBitcode();
  return <Placeholder title="bitcode" actions={[['Unlock', () => void actions.unlock()]]} />;
}
