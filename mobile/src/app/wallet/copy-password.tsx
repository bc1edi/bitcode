import { useRouter } from 'expo-router';
import CopyPassword from '../../screens/wallet/CopyPassword';

export default function CopyPasswordRoute() {
  const router = useRouter();
  return <CopyPassword onBack={() => router.back()} onDone={() => router.back()} />;
}
