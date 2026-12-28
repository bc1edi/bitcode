import { Redirect, useRouter } from 'expo-router';
import Restored from '../../screens/wallet/Restored';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';

export default function RestoredRoute() {
  const router = useRouter();
  const { restored } = useWalletShare().state;
  if (!restored) return <Redirect href="/" />;
  return <Restored madeAt={restored.madeAt} onWallet={() => router.dismissTo('/')} onDesktop={() => router.replace('/wallet/desktop')} />;
}
