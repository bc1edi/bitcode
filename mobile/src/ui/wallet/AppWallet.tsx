import { useEffect, useState, type ReactNode } from 'react';
import { walletEngine } from '../../../modules/bitcode-wallet';
import { useBitcode } from '../../core/context';
import { createWalletController } from '../../wallet/controller.ts';
import { createPriceReader } from '../../wallet/prices.ts';
import { FIRST_TOKEN, PUBLIC_SERVERS } from '../../wallet/setup.ts';
import { useWallet, WalletProvider } from './WalletProvider';

const controller = createWalletController(walletEngine);
let isPriceWanted = false;
const prices = createPriceReader({ fetch: (url, init) => fetch(url, init), enabled: () => isPriceWanted });

/** Joins the wallet with the settings and the lock of the app, once the settings have been read. */
export function AppWallet({ children }: { children: ReactNode }) {
  const { state, actions } = useBitcode();
  const { language, theme, wallet } = state.settings;
  const [engine] = useState(() => walletEngine);
  isPriceWanted = wallet.showEuro;

  useEffect(() => {
    engine.setStyle(language === 'system' ? null : language, theme === 'system' ? null : theme === 'dark');
  }, [engine, language, theme]);

  if (!state.ready) return null;
  return (
    <WalletProvider
      engine={engine}
      controller={controller}
      publicServers={PUBLIC_SERVERS}
      testToken={FIRST_TOKEN}
      preferences={wallet}
      onPreferences={(change) => void actions.updateSettings({ wallet: { ...wallet, ...change } })}
      readPrice={prices.read}
    >
      <LockedWithApp />
      {children}
    </WalletProvider>
  );
}

function LockedWithApp() {
  const { setHasWallet } = useBitcode().actions;
  const phase = useWallet().state.status?.phase;
  useEffect(() => {
    if (phase) setHasWallet(phase !== 'none');
  }, [phase, setHasWallet]);
  return null;
}

export async function hasWallet(): Promise<boolean> {
  const status = await walletEngine.status();
  return !status.ok || status.value.phase !== 'none';
}
