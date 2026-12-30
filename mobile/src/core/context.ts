import { createContext, useContext } from 'react';
import type { Bitcode, Settings } from './types';
import type { WalletLink } from './walletLink';

export const BitcodeContext = createContext<Bitcode | null>(null);

/** Apart from the state, so theme and texts do not draw again for every piece of an answer. */
export const SettingsContext = createContext<Settings | null>(null);

export function useSettings(): Settings {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('SettingsContext is missing');
  return value;
}

/** Never changes, so what the wallet does with the computer does not draw the chats again. */
export const WalletLinkContext = createContext<WalletLink | null>(null);

export function useWalletLink(): WalletLink {
  const value = useContext(WalletLinkContext);
  if (!value) throw new Error('WalletLinkContext is missing');
  return value;
}

export function useBitcode(): Bitcode {
  const value = useContext(BitcodeContext);
  if (!value) throw new Error('BitcodeContext is missing');
  return value;
}
