import { useRouter } from 'expo-router';
import Send from '../../screens/wallet/Send';

export default function SendRoute() {
  const router = useRouter();
  return <Send onBack={() => router.back()} onMovement={(id) => router.replace({ pathname: '/wallet/movement/[id]', params: { id } })} />;
}
