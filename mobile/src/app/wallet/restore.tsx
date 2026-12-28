import { useRouter } from 'expo-router';
import Restore from '../../screens/wallet/Restore';

export default function RestoreRoute() {
  const router = useRouter();
  return <Restore onBack={() => router.back()} onComputer={() => router.push('/wallet/restore-computer')} onRestored={() => router.dismissTo('/')} />;
}
