import { useIsFocused, useRouter } from 'expo-router';
import { useBitcode } from '../core/context';
import Chats from '../screens/Chats';
import Welcome from '../screens/Welcome';

export default function Index() {
  const { state } = useBitcode();
  const router = useRouter();
  const isFocused = useIsFocused();
  if (!state.linked) return <Welcome onScan={() => router.push('/scan')} />;
  return (
    <Chats
      isOnTop={isFocused}
      onOpenChat={(chatId) => router.push({ pathname: '/chat/[chatId]', params: { chatId } })}
      onNewChat={() => router.push('/new')}
      onSettings={() => router.push('/settings')}
    />
  );
}
