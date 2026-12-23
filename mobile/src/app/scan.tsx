import { useRouter } from 'expo-router';
import Scan from '../screens/Scan';

export default function ScanRoute() {
  const router = useRouter();
  return <Scan onBack={() => router.back()} onPairing={() => router.replace('/pairing')} />;
}
