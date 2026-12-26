import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Modal, View } from 'react-native';
import { BitcodeProvider } from '../core/BitcodeProvider';
import { useBitcode } from '../core/context';
import { nativeLink } from '../core/nativeLink';
import { useKeptRoute } from '../core/useKeptRoute';
import Lock from '../screens/Lock';
import { useReducedMotion } from '../ui/motion';
import { useAnnouncements } from '../ui/useAnnouncements';
import { useLinkedMoment } from '../ui/useLinkedMoment';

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
  const isReduced = useReducedMotion();
  const isJustLinked = useLinkedMoment(state.pairing.step);
  const fade = { animation: isReduced ? 'none' : 'fade' } as const;
  useKeptRoute(state.ready, state.linked);
  useAnnouncements();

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
      {/* Hidden, not unmounted, so the user finds the same screen after unlocking. */}
      <View style={{ flex: 1, display: state.locked ? 'none' : 'flex' }}>
        <Stack screenOptions={{ headerShown: false, animation: isReduced ? 'none' : 'default' }}>
          <Stack.Screen name="index" />
          <Stack.Protected guard={!state.linked || isJustLinked}>
            <Stack.Screen name="scan" options={fade} />
            <Stack.Screen name="pairing" options={fade} />
          </Stack.Protected>
          <Stack.Protected guard={state.linked}>
            <Stack.Screen name="chat/[chatId]" />
            <Stack.Screen name="new" />
            <Stack.Screen name="settings" />
          </Stack.Protected>
        </Stack>
      </View>
      {/* A window of its own also covers a dialog left open. */}
      <Modal visible={state.locked} animationType="none" onRequestClose={() => undefined}>
        <Lock />
      </Modal>
    </>
  );
}
