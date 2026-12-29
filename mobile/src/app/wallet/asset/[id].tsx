import { useLocalSearchParams, useRouter } from 'expo-router';
import AssetDetail from '../../../screens/wallet/AssetDetail';

export default function AssetDetailRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <AssetDetail
      assetId={typeof id === 'string' ? id : ''}
      onBack={() => router.back()}
      onMovement={(movementId) => router.push({ pathname: '/wallet/movement/[id]', params: { id: movementId } })}
    />
  );
}
