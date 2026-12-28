import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { useBitcode } from '../../core/context';
import Chat from '../../screens/Chat';

export default function ChatRoute() {
  const { chatId } = useLocalSearchParams<{ chatId: string }>();
  const { actions } = useBitcode();
  const router = useRouter();

  useEffect(() => {
    void actions.openChat(chatId);
    return () => actions.closeChat();
  }, [actions, chatId]);

  return <Chat onBack={() => router.back()} onProposal={() => router.push('/wallet/proposal')} />;
}
