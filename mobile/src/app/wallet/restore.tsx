import { useRouter } from 'expo-router';
import Restore from '../../screens/wallet/Restore';

export default function RestoreRoute() {
  const router = useRouter();
  return <Restore onBack={() => router.back()} onRestored={() => router.dismissTo('/')} />;
}
