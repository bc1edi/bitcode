import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import Servers, { type ServersProps } from '../../screens/wallet/Servers';
import { useWallet } from '../../ui/wallet/WalletProvider';

/** Without a purpose, as after the activity was recreated, the wallet says what can be done. */
function readPurpose(purpose: string | undefined, hasWallet: boolean): ServersProps['purpose'] {
  if (hasWallet) return 'change';
  return purpose === 'restore' ? 'restore' : 'create';
}

export default function ServersRoute() {
  const router = useRouter();
  const { purpose } = useLocalSearchParams<{ purpose?: string }>();
  const phase = useWallet().state.status?.phase;
  // Decided once: the wallet appears while the last step of its creation is still open.
  const [known] = useState(() => readPurpose(purpose, phase === 'ready' || phase === 'unconfirmed' || phase === 'blocked'));
  const done = { create: () => router.dismissTo('/'), restore: () => router.push('/wallet/restore'), change: () => router.back() };
  return <Servers purpose={known} onBack={() => router.back()} onDone={done[known]} />;
}
