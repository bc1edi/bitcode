import { useEffect, useState } from 'react';
import type { BitcodeState } from '../core/types';

const MOMENT_MS = 900;

/** True for a moment after the computer confirms, so the user sees that the phone is linked before the list opens. */
export function useLinkedMoment(step: BitcodeState['pairing']['step']) {
  const [isOver, setOver] = useState(false);
  const isDone = step === 'done';
  useEffect(() => {
    if (!isDone) return;
    const timer = setTimeout(() => setOver(true), MOMENT_MS);
    return () => {
      clearTimeout(timer);
      setOver(false);
    };
  }, [isDone]);
  return isDone && !isOver;
}
