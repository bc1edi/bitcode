import { useMemo, useState, type ReactNode } from 'react';
import { walletEngine } from '../../../modules/bitcode-wallet';
import type { Result } from '../../core/types.ts';
import { createWalletController } from '../../wallet/controller.ts';
import { DEFAULT_PREFERENCES } from '../../wallet/preferences.ts';
import { FIRST_TOKEN, PUBLIC_SERVERS } from '../../wallet/setup.ts';
import { failed, success } from '../../core/core.ts';
import type { RemoteCopy } from '../../wallet/share/copies.ts';
import type { WalletShare, WalletShareState } from '../../wallet/share/share.ts';
import type { WalletEngine } from '../../wallet/types.ts';
import { WalletProvider } from '../wallet/WalletProvider';
import { WalletShareProvider } from '../wallet/WalletShareProvider';
import { NOW } from './data';
import { balances, movements, status } from './walletScenes.ts';

const give = <T,>(value: T) => Promise.resolve({ ok: true as const, value });
const done = (): Promise<Result> => new Promise((resolve) => setTimeout(() => resolve({ ok: true, value: undefined }), 600));

const engine: WalletEngine = {
  ...walletEngine,
  status: () => give(status),
  refresh: () => give(status),
  balances: () => give(balances),
  history: () => give(movements),
  tokens: () => give([FIRST_TOKEN]),
  verifiedTokens: () => give([]),
  discard: () => give(null),
};
const controller = createWalletController(engine);
const readPrice = async () => ({ eurCentsPerBitcoin: '8500000', at: NOW, stale: false });

/** The switches and the buttons answer; nothing reaches a computer. */
function fakeShare(initial: WalletShareState, remote: RemoteCopy[] | string): WalletShare {
  let state = initial;
  const listeners = new Set<() => void>();
  const change = (next: Partial<WalletShareState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const step = (next: Partial<NonNullable<WalletShareState['proposal']>>) => state.proposal && change({ proposal: { ...state.proposal, ...next } });
  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start: () => Promise.resolve(),
    actions: {
      setSharing: (on) => done().finally(() => change({ sharing: { ...state.sharing, on }, proposals: { on: on && state.proposals.on } })),
      setCopies: (on) => done().finally(() => change({ copies: { ...state.copies, on } })),
      setProposals: (on) => done().finally(() => change({ proposals: { on } })),
      saveAgain: () => done().finally(() => change({ unsaved: false })),
      saveCopy: () => change({ copies: { ...state.copies, sending: true, problem: null } }),
      loadCopies: async () => (typeof remote === 'string' ? failed(remote) : success(remote)),
      restoreCopy: done,
      prepareProposal: async () => undefined,
      confirmProposal: () => done().finally(() => step({ step: 'closed', outcome: { state: 'sent' } })).then(() => undefined),
      rejectProposal: async () => void step({ step: 'closed', outcome: { state: 'rejected' } }),
      dismissProposal: () => undefined,
      repeatsPayment: () => false,
    },
  };
}

type WalletPreviewProps = { share: WalletShareState; remote?: RemoteCopy[] | string; children: ReactNode };
const NO_COPIES: RemoteCopy[] = [];

export function WalletPreview({ share, remote = NO_COPIES, children }: WalletPreviewProps) {
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);
  const fake = useMemo(() => fakeShare(share, remote), [share, remote]);
  return (
    <WalletProvider
      engine={engine}
      controller={controller}
      publicServers={PUBLIC_SERVERS}
      testToken={FIRST_TOKEN}
      preferences={{ ...preferences, showEuro: true }}
      onPreferences={(change) => setPreferences((known) => ({ ...known, ...change }))}
      readPrice={readPrice}
    >
      <WalletShareProvider key={share.computer} share={fake}>{children}</WalletShareProvider>
    </WalletProvider>
  );
}
