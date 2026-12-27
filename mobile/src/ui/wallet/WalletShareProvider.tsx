import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { WalletShare, WalletShareState } from '../../wallet/share/share.ts';

type Share = { state: WalletShareState; actions: WalletShare['actions'] };

const WalletShareContext = createContext<Share | null>(null);

/** What the wallet shares with the computer: the three switches, the copies and the proposal of the agent. */
export function useWalletShare(): Share {
  const value = useContext(WalletShareContext);
  if (!value) throw new Error('WalletShareProvider is missing');
  return value;
}

export function WalletShareProvider({ share, children }: { share: WalletShare; children: ReactNode }) {
  const state = useSyncExternalStore(share.subscribe, share.getState);
  useEffect(() => void share.start(), [share]);
  const value = useMemo(() => ({ state, actions: share.actions }), [state, share]);
  return <WalletShareContext value={value}>{children}</WalletShareContext>;
}
