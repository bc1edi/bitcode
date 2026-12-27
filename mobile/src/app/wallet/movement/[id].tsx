import { useLocalSearchParams, useRouter } from 'expo-router';
import MovementDetail from '../../../screens/wallet/MovementDetail';

export default function MovementDetailRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MovementDetail id={id} onBack={() => router.back()} />;
}
