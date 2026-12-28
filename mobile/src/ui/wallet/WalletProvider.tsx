import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { WalletController, WalletViewState } from '../../wallet/controller.ts';
import type { WalletPreferences } from '../../wallet/preferences.ts';
import type { PriceQuote } from '../../wallet/prices.ts';
import type { AssetInfo, TokenVerification, WalletEngine, WalletServers } from '../../wallet/types.ts';
import { createWalletActions, type WalletActions } from './walletActions.ts';

export type WalletSetup = {
  publicServers: WalletServers;
  /** The token to receive before owning any, until the engine names the current one. */
  testToken: AssetInfo;
};

type Wallet = WalletSetup & {
  state: WalletViewState;
  controller: WalletController;
  actions: WalletActions;
  /** The tokens whose ID the user has compared on this phone. */
  verifiedTokens: TokenVerification[];
  setVerifiedTokens(tokens: TokenVerification[]): void;
  price: PriceQuote | null;
  preferences: WalletPreferences;
  changePreferences(change: Partial<WalletPreferences>): void;
  /** Reads wallet and price again. */
  refresh(): Promise<void>;
  /** Asks for the status from the start, when it could not be read. */
  reopen(): void;
  /** Chosen before restoring, when no wallet can hold them yet. */
  chosenServers: WalletServers;
  chooseServers(servers: WalletServers): void;
};

const WalletContext = createContext<Wallet | null>(null);
const PRICE_EVERY_MS = 5 * 60_000;

export function useWallet(): Wallet {
  const value = useContext(WalletContext);
  if (!value) throw new Error('WalletProvider is missing');
  return value;
}

export type WalletProviderProps = WalletSetup & {
  /** The same objects for the whole life of the app: a send goes on while Android replaces the activity. */
  engine: WalletEngine;
  controller: WalletController;
  preferences: WalletPreferences;
  onPreferences(change: Partial<WalletPreferences>): void;
  /** `createPriceReader(...).read`. It is not called while `showEuro` is off. */
  readPrice(): Promise<PriceQuote | null>;
  children: ReactNode;
};

export function WalletProvider({ engine, controller, publicServers, testToken: firstToken, preferences, onPreferences, readPrice, children }: WalletProviderProps) {
  const [actions] = useState(() => createWalletActions(engine, controller));
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const [price, setPrice] = useState<PriceQuote | null>(null);
  const [testToken, setTestToken] = useState(firstToken);
  const [verifiedTokens, setVerifiedTokens] = useState<TokenVerification[]>([]);
  const [chosenServers, chooseServers] = useState(publicServers);
  const { showEuro } = preferences;
  const hasWallet = state.status?.phase === 'ready' || state.status?.phase === 'unconfirmed';
  const latest = useRef({ readPrice, onPreferences, wantsPrice: false });
  latest.current = { readPrice, onPreferences, wantsPrice: showEuro && hasWallet };

  useEffect(() => {
    void controller.open();
    return () => controller.close();
  }, [controller]);

  useEffect(() => {
    // Deleting the wallet has deleted them too.
    if (!hasWallet) return setVerifiedTokens([]);
    void actions.verifiedTokens().then((verified) => {
      if (verified.ok) setVerifiedTokens(verified.value);
    });
    void actions.tokens().then((tokens) => {
      const recognised = tokens.ok && tokens.value.find(({ source }) => source === 'kaleidoswap-test');
      if (recognised) setTestToken(recognised);
    });
  }, [actions, hasWallet]);

  const updatePrice = useCallback(async () => {
    if (!latest.current.wantsPrice) return;
    const quote = await latest.current.readPrice().catch(() => null);
    // A failed read keeps the last price, marked as old.
    setPrice((known) => (latest.current.wantsPrice ? (quote ?? (known && { ...known, stale: true })) : null));
  }, []);

  useEffect(() => {
    if (!showEuro || !hasWallet) {
      setPrice(null);
      return;
    }
    void updatePrice();
    const timer = setInterval(() => void updatePrice(), PRICE_EVERY_MS);
    return () => clearInterval(timer);
  }, [showEuro, hasWallet, updatePrice]);

  const value = useMemo<Wallet>(
    () => ({
      state,
      controller,
      actions,
      verifiedTokens,
      setVerifiedTokens,
      price,
      preferences,
      publicServers,
      testToken,
      chosenServers,
      chooseServers,
      changePreferences: (change) => latest.current.onPreferences(change),
      refresh: async () => {
        await Promise.all([controller.refresh(), updatePrice()]);
      },
      reopen: () => void controller.reopen(),
    }),
    [state, controller, actions, verifiedTokens, price, preferences, publicServers, testToken, chosenServers, updatePrice],
  );
  return <WalletContext value={value}>{children}</WalletContext>;
}
