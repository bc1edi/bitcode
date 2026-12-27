import { useRef, useState } from 'react';
import type { WalletErrorCode, WalletResult } from '../../wallet/types.ts';
import { FAILURE_TEXTS } from './failures.ts';
import { useWalletText } from './useWalletText';

/** One request at a time: a second tap before the button turns busy does nothing. */
export function useRequest() {
  const t = useWalletText();
  const isRunning = useRef(false);
  const [isBusy, setBusy] = useState(false);
  const [failure, setFailure] = useState<WalletErrorCode | null>(null);
  const run = async <T>(call: () => Promise<WalletResult<T>>, onDone?: (value: T) => void) => {
    if (isRunning.current) return;
    isRunning.current = true;
    setBusy(true);
    setFailure(null);
    const result = await call();
    isRunning.current = false;
    setBusy(false);
    if (result.ok) onDone?.(result.value);
    else setFailure(result.code);
  };
  return { isBusy, run, problem: failure && t(FAILURE_TEXTS[failure]), clear: () => setFailure(null) };
}
