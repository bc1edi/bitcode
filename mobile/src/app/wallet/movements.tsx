import { useRouter } from 'expo-router';
import Movements from '../../screens/wallet/Movements';

export default function MovementsRoute() {
  const router = useRouter();
  return <Movements onBack={() => router.back()} onMovement={(id) => router.push({ pathname: '/wallet/movement/[id]', params: { id } })} />;
}
