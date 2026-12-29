import { Stack, usePathname, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { Modal, View } from 'react-native';
import { BitcodeProvider } from '../core/BitcodeProvider';
import { useBitcode } from '../core/context';
import { nativeLink } from '../core/nativeLink';
import { useKeptRoute } from '../core/useKeptRoute';
import Lock from '../screens/Lock';
import { LinkRequest } from '../ui/LinkRequest';
import { useReducedMotion } from '../ui/motion';
import { useAnnouncements } from '../ui/useAnnouncements';
import { useLinkedMoment } from '../ui/useLinkedMoment';
import { AppWallet, hasWallet } from '../ui/wallet/AppWallet';
import { useWallet } from '../ui/wallet/WalletProvider';

export default function RootLayout() {
  return (
    <BitcodeProvider link={nativeLink} hasWallet={hasWallet}>
      <AppWallet>
        <Routes />
      </AppWallet>
    </BitcodeProvider>
  );
}

function Routes() {
  const { state } = useBitcode();
  const phase = useWallet().state.status?.phase;
  // Before the first answer they stay reachable, for the activity that replaces a recreated one.
  const isWalletOpen = phase === undefined || phase === 'ready' || phase === 'unconfirmed';
  const canPay = phase === undefined || phase === 'ready';
  const router = useRouter();
  const pathname = useRef('/');
  pathname.current = usePathname();
  const open = state.ready && state.linked;
  const isReduced = useReducedMotion();
  const isJustLinked = useLinkedMoment(state.pairing.step);
  const fade = { animation: isReduced ? 'none' : 'fade' } as const;
  useKeptRoute(state.ready, state.linked);
  useAnnouncements();

  useEffect(() => {
    if (!open) return;
    const subscription = nativeLink.addListener('onNotificationOpened', (opened) => {
      if ('chatId' in opened) router.push({ pathname: '/chat/[chatId]', params: { chatId: opened.chatId } });
      else if (pathname.current !== '/wallet/proposal') router.push('/wallet/proposal');
    });
    return () => subscription.remove();
  }, [open, router]);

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
          <Stack.Protected guard={canPay}>
            <Stack.Screen name="wallet/receive" />
            <Stack.Screen name="wallet/send" />
          </Stack.Protected>
          <Stack.Protected guard={phase === undefined || phase === 'none'}>
            <Stack.Screen name="wallet/restore" />
            <Stack.Screen name="wallet/restore-computer" />
          </Stack.Protected>
          <Stack.Protected guard={isWalletOpen}>
            <Stack.Screen name="wallet/asset/[id]" />
            <Stack.Screen name="wallet/reserve" />
            <Stack.Screen name="wallet/movements" />
            <Stack.Screen name="wallet/movement/[id]" />
            <Stack.Screen name="wallet/backup" />
            <Stack.Screen name="wallet/settings" />
            <Stack.Screen name="wallet/proposal" />
          </Stack.Protected>
          <Stack.Protected guard={isWalletOpen && state.linked}>
            <Stack.Screen name="wallet/desktop" />
            <Stack.Screen name="wallet/copy-password" />
          </Stack.Protected>
        </Stack>
      </View>
      <LinkRequest canReview={isWalletOpen} />
      {/* A window of its own also covers a dialog left open. */}
      <Modal visible={state.locked} animationType="none" onRequestClose={() => undefined}>
        <Lock />
      </Modal>
    </>
  );
}
