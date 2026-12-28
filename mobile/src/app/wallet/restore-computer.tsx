import { useRouter } from 'expo-router';
import RestoreFromComputer from '../../screens/wallet/RestoreFromComputer';
import { chooseTab } from '../../ui/chosenTab';

export default function RestoreFromComputerRoute() {
  const router = useRouter();
  const showResult = () => {
    router.dismissTo('/');
    router.push('/wallet/restored');
  };
  /** A phone that has just been linked opens on the chats, unless a tab was chosen. */
  const linkComputer = () => {
    chooseTab('wallet');
    router.push('/scan');
  };
  return <RestoreFromComputer onBack={() => router.back()} onLink={linkComputer} onRestored={showResult} />;
}
