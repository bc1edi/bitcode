import { createContext, useContext } from 'react';
import type { Bitcode } from './types';

export const BitcodeContext = createContext<Bitcode | null>(null);

export function useBitcode(): Bitcode {
  const value = useContext(BitcodeContext);
  if (!value) throw new Error('BitcodeContext is missing');
  return value;
}
