import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Modal } from 'react-native';
import { BitcodeProvider } from '../core/BitcodeProvider';
import { useBitcode } from '../core/context';
import { nativeLink } from '../core/nativeLink';
import Lock from '../screens/Lock';

export default function RootLayout() {
  return (
    <BitcodeProvider link={nativeLink}>
      <Routes />
    </BitcodeProvider>
  );
}

function Routes() {
  const { state } = useBitcode();
  const router = useRouter();
  const open = state.ready && state.linked;

  useEffect(() => {
    if (!open) return;
    const subscription = nativeLink.addListener('onNotificationOpened', ({ chatId }) => {
      router.push({ pathname: '/chat/[chatId]', params: { chatId } });
    });
    return () => subscription.remove();
  }, [open, router]);

  if (!state.ready) return null;
  return (
    <>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Protected guard={!state.linked}>
          <Stack.Screen name="scan" />
          <Stack.Screen name="pairing" />
        </Stack.Protected>
        <Stack.Protected guard={state.linked}>
          <Stack.Screen name="chat/[chatId]" />
          <Stack.Screen name="new" />
          <Stack.Screen name="settings" />
        </Stack.Protected>
      </Stack>
      {/* A modal keeps the screens below mounted and out of reach of touch and TalkBack. */}
      <Modal visible={state.locked} animationType="none" onRequestClose={() => undefined}>
        <Lock />
      </Modal>
    </>
  );
}
