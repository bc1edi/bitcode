import { useRouter } from 'expo-router';
import NewChat from '../screens/NewChat';

export default function NewChatRoute() {
  const router = useRouter();
  return (
    <NewChat
      onBack={() => router.back()}
      onCreated={(chatId) => router.replace({ pathname: '/chat/[chatId]', params: { chatId } })}
    />
  );
}
