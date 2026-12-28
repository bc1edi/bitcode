import { useRouter } from 'expo-router';
import RestoreFromComputer from '../../screens/wallet/RestoreFromComputer';
import { chooseTab } from '../../ui/chosenTab';

export default function RestoreFromComputerRoute() {
  const router = useRouter();
  const showResult = (madeAt: number) => {
    router.dismissTo('/');
    router.push({ pathname: '/wallet/restored', params: { madeAt: String(madeAt) } });
  };
  /** A phone that has just been linked opens on the chats, unless a tab was chosen. */
  const linkComputer = () => {
    chooseTab('wallet');
    router.push('/scan');
  };
  return <RestoreFromComputer onBack={() => router.back()} onLink={linkComputer} onRestored={showResult} />;
}
