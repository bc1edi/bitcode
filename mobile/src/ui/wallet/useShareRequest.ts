import { useRef, useState } from 'react';
import type { Result } from '../../core/types.ts';
import { shareFailure } from './shareFailures.ts';
import { useWalletText } from './useWalletText';

/** One request at a time, as `useRequest`, for what goes through the linked computer. */
export function useShareRequest() {
  const t = useWalletText();
  const isRunning = useRef(false);
  const [isBusy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async (call: () => Promise<Result>, onDone?: () => void) => {
    if (isRunning.current) return;
    isRunning.current = true;
    setBusy(true);
    setFailure(null);
    const result = await call();
    isRunning.current = false;
    setBusy(false);
    if (result.ok) onDone?.();
    else setFailure(result.failure.code);
  };
  return { isBusy, run, problem: failure && t(shareFailure(failure)) };
}
