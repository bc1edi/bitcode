import type { Core } from './core.ts';
import type { Result } from './types.ts';

/** `hello`: a new connection. `proposal`: read the proposals again. `unlinked`: the sealed file is gone or about to go. */
export type WalletLinkSignal = 'hello' | 'proposal' | 'unlinked';

/** The part of the link with the computer that the wallet uses. It never holds back the chats. */
export type WalletLink = {
  isLinked(): boolean;
  isConnected(): boolean;
  hasFeature(name: 'wallet.read' | 'wallet.propose'): boolean;
  /** Called after any change of the app, also of parts that do not concern the wallet. */
  subscribe(listener: () => void): () => void;
  onSignal(listener: (signal: WalletLinkSignal) => void): () => void;
  /** Resolves once the saved data can be read. */
  ready: Promise<void>;
  call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<Result<T>>;
  /** One sealed file, deleted together with the link. */
  read<T>(): Promise<T | null>;
  write(value: unknown): Promise<boolean>;
  randomKey(): string;
  now(): number;
  elapsedMs(): number;
  later(run: () => void, ms: number): unknown;
  cancel(timer: unknown): void;
  retryDelay(retryAfterMs: number | null, attempt: number): number;
};

export function createWalletLink(core: Core, ready: Promise<void>) {
  const { link } = core.platform;
  const listeners = new Set<(signal: WalletLinkSignal) => void>();
  const isConnected = () => core.data.linked && !core.data.halted && core.data.link.phase === 'connected';
  const has = (name: string) => isConnected() && core.data.link.features.includes(name);

  const walletLink: WalletLink = {
    isLinked: () => core.data.linked,
    isConnected,
    hasFeature: (name) => has(name) && has('wallet.read'),
    subscribe: core.subscribe,
    onSignal(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    ready,
    call: (method, path, body = null) => core.call(method, path, body),
    read: () => core.store.read('wallet'),
    write: (value) => core.store.write('wallet', value),
    randomKey: () => link.randomKey(),
    now: () => core.platform.now(),
    elapsedMs: () => link.elapsedRealtimeMs(),
    later: (run, ms) => core.later(run, ms),
    cancel: (timer) => core.cancel(timer),
    retryDelay: (retryAfterMs, attempt) => core.retryDelay({ code: '', retryAfterMs }, attempt),
  };
  return {
    walletLink,
    signal(signal: WalletLinkSignal): void {
      for (const listener of listeners) listener(signal);
    },
  };
}
