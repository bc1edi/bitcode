import { useRouter } from 'expo-router';
import Pairing from '../screens/Pairing';

export default function PairingRoute() {
  const router = useRouter();
  return <Pairing onBack={() => router.back()} onScanAgain={() => router.replace('/scan')} />;
}
