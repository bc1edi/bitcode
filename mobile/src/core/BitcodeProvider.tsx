import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { AppState } from 'react-native';
import { BitcodeContext, SettingsContext, WalletLinkContext } from './context.ts';
import { createEngine } from './engine.ts';
import type { Engine } from './engine.ts';
import type { LinkPort } from './link.ts';
import { devicePlatform } from './platform.ts';

// Android recreates the activity when the text or display size changes: the screens are mounted again, while
// the state, the unlocked app and the pending timers belong to the one engine of the process.
const engines = new WeakMap<LinkPort, Engine>();

function engineFor(link: LinkPort, hasWallet: () => Promise<boolean>): Engine {
  const engine = engines.get(link) ?? createEngine(devicePlatform(link, hasWallet));
  engines.set(link, engine);
  return engine;
}

type BitcodeProviderProps = { link: LinkPort; hasWallet(): Promise<boolean>; children: ReactNode };

export function BitcodeProvider({ link, hasWallet, children }: BitcodeProviderProps) {
  const [engine] = useState(() => engineFor(link, hasWallet));
  const state = useSyncExternalStore(engine.subscribe, engine.getState);

  // Before the first paint: a new activity must not show what the engine is about to lock.
  useLayoutEffect(() => {
    void engine.start();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active' || next === 'background') void engine.appState(next === 'active');
    });
    return () => {
      subscription.remove();
      engine.stop();
    };
  }, [engine]);

  const value = useMemo(() => ({ state, actions: engine.actions }), [state, engine]);
  return (
    <WalletLinkContext.Provider value={engine.walletLink}>
      <SettingsContext.Provider value={state.settings}>
        <BitcodeContext.Provider value={value}>{children}</BitcodeContext.Provider>
      </SettingsContext.Provider>
    </WalletLinkContext.Provider>
  );
}
