import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import NewChat from '../screens/NewChat';

export default function NewChatRoute() {
  const router = useRouter();
  const navigation = useNavigation();
  const { sat } = useLocalSearchParams<{ sat?: string }>();
  const initialSat = sat === 'hash' ? 'hash' : undefined;
  return (
    <NewChat
      initialSat={initialSat}
      onBack={() => router.back()}
      onCreated={(chatId) => {
        // The user can go elsewhere while the chat is being created.
        if (navigation.isFocused()) router.replace({ pathname: '/chat/[chatId]', params: { chatId } });
      }}
    />
  );
}
