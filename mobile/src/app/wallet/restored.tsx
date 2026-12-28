import { useLocalSearchParams, useRouter } from 'expo-router';
import Restored from '../../screens/wallet/Restored';

export default function RestoredRoute() {
  const router = useRouter();
  const { madeAt } = useLocalSearchParams<{ madeAt: string }>();
  return <Restored madeAt={Number(madeAt)} onWallet={() => router.dismissTo('/')} onDesktop={() => router.replace('/wallet/desktop')} />;
}
