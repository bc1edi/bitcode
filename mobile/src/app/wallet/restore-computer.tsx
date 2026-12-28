import { useRouter } from 'expo-router';
import RestoreFromComputer from '../../screens/wallet/RestoreFromComputer';

export default function RestoreFromComputerRoute() {
  const router = useRouter();
  const showResult = (madeAt: number) => {
    router.dismissTo('/');
    router.push({ pathname: '/wallet/restored', params: { madeAt: String(madeAt) } });
  };
  return <RestoreFromComputer onBack={() => router.back()} onLink={() => router.push('/scan')} onRestored={showResult} />;
}
