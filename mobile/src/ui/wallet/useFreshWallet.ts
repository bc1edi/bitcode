import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useWallet } from './WalletProvider';

const REFRESH_EVERY_MS = 60_000;
const FRESH_FOR_MS = 15_000;

/** Reads the network while the wallet is open, except during a send, which needs the engine for itself. */
export function useFreshWallet(isOpen: boolean): void {
  const { state, refresh } = useWallet();
  const phase = state.status?.phase;
  const isReadable = phase === 'ready' || phase === 'unconfirmed' || phase === 'blocked';
  // A token that was sent leaves the phone only at a later refresh.
  const isSending = !['idle', 'sent', 'uncertain'].includes(state.send.step);
  const canRefresh = isOpen && isReadable && !isSending;
  const latest = useRef(refresh);
  latest.current = refresh;
  const startedAt = useRef(-Infinity);

  useEffect(() => {
    if (!canRefresh) return;
    const update = () => {
      if (AppState.currentState !== 'active' || Date.now() - startedAt.current < FRESH_FOR_MS) return;
      startedAt.current = Date.now();
      void latest.current();
    };
    update();
    const timer = setInterval(update, REFRESH_EVERY_MS);
    const subscription = AppState.addEventListener('change', update);
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [canRefresh]);
}
