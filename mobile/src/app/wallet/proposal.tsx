import { useRouter } from 'expo-router';
import { useBitcode } from '../../core/context';
import Proposal from '../../screens/wallet/Proposal';
import { chooseTab } from '../../ui/chosenTab';

export default function ProposalRoute() {
  const router = useRouter();
  const { state } = useBitcode();
  const toWallet = () => {
    chooseTab('wallet');
    router.dismissTo('/');
  };
  return (
    <Proposal
      onBack={() => (router.canGoBack() ? router.back() : toWallet())}
      onWallet={toWallet}
      onChat={
        state.linked
          ? (chatId) => {
              router.dismissTo('/');
              router.push({ pathname: '/chat/[chatId]', params: { chatId } });
            }
          : null
      }
      onMovement={(id) => router.replace({ pathname: '/wallet/movement/[id]', params: { id } })}
    />
  );
}
