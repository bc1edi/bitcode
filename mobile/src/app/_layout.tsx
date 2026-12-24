import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Fragment, useEffect } from 'react';
import { Modal, useWindowDimensions, View } from 'react-native';
import { BitcodeProvider } from '../core/BitcodeProvider';
import { useBitcode } from '../core/context';
import { nativeLink } from '../core/nativeLink';
import { useKeptRoute } from '../core/useKeptRoute';
import Lock from '../screens/Lock';
import { useReducedMotion } from '../ui/motion';
import { useAnnouncements } from '../ui/useAnnouncements';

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
  const { fontScale, scale } = useWindowDimensions();
  const open = state.ready && state.linked;
  const isReduced = useReducedMotion();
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
        {/* React Native keeps the old size of text already on screen, so a new size draws the screens again. */}
        <Stack
          screenOptions={{ headerShown: false, animation: isReduced ? 'none' : 'default' }}
          screenLayout={({ children }) => <Fragment key={`${fontScale}:${scale}`}>{children}</Fragment>}
        >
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
      </View>
      {/* A window of its own also covers a dialog left open. */}
      <Modal visible={state.locked} animationType="none" onRequestClose={() => undefined}>
        <Lock />
      </Modal>
    </>
  );
}
