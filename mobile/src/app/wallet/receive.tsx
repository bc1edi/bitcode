import { useRouter } from 'expo-router';
import Receive from '../../screens/wallet/Receive';

export default function ReceiveRoute() {
  const router = useRouter();
  return <Receive onBack={() => router.back()} onReserve={() => router.push('/wallet/reserve')} />;
}
