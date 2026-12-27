import type { WalletLink } from '../../core/walletLink.ts';
import type { SavedShareStore } from './saved.ts';
import { stateBody } from './sharedState.ts';
import type { SharedState } from './sharedState.ts';
import { createPump } from './pump.ts';

export const STATE_GAP_MS = 10_000;
const OFF_KEY = 'off';
/** Sending the same body again cannot help. */
const FINAL = ['INVALID_REQUEST', 'INVALID_JSON', 'TOO_LARGE'];

type StateAnswer = { sharing: boolean; revision: number; receivedAt: number };

export type StateReport = { sentAt: number | null; failure: string | null };

/** Keeps the computer up to date with the wallet, or tells it to delete what it has. */
export function createStateSender(link: WalletLink, saved: SavedShareStore, read: () => SharedState | null, onChange: () => void) {
  let report: StateReport = { sentAt: null, failure: null };
  let isNewConnection = false;
  let refusedKey: string | null = null;
  let notBefore = 0;
  let attempts = 0;
  const pump = createPump(link, step);

  function tell(change: Partial<StateReport>): void {
    report = { ...report, ...change };
    onChange();
  }

  function retry(retryAfterMs: number | null): void {
    const delay = link.retryDelay(retryAfterMs, attempts);
    attempts += 1;
    notBefore = link.elapsedMs() + delay;
    pump.runIn(delay);
  }

  /** The data to share, the order to delete it, or null when the computer already knows. */
  function wanted(): SharedState | null {
    const { sharing, revision, sentKey, confirmed } = saved.get();
    // A computer that never got anything has nothing to delete.
    const state = sharing ? read() : revision > 0 ? { key: OFF_KEY, refreshedAt: null, fields: {} } : null;
    if (!state || state.key === refusedKey) return null;
    const isKnown = confirmed && state.key === sentKey;
    return isKnown && !(isNewConnection && sharing) ? null : state;
  }

  async function step(): Promise<void> {
    if (!link.hasFeature('wallet.read')) return;
    const state = wanted();
    if (!state) return;
    const { sharing } = saved.get();
    const wait = notBefore - link.elapsedMs();
    if (wait > 0 && (sharing || attempts > 0)) {
      pump.runIn(wait);
      return;
    }
    if (state.key !== saved.get().sentKey) {
      const revision = saved.get().revision + 1;
      if (!(await saved.change({ revision, sentKey: state.key, confirmed: false }))) {
        tell({ failure: 'STORAGE_FAILED' });
        if (link.isLinked()) retry(null);
        return;
      }
    }
    // The user may have turned sharing off while the revision was being written.
    if (saved.get().sharing !== sharing) return step();
    const { revision } = saved.get();
    isNewConnection = false;
    notBefore = link.elapsedMs() + STATE_GAP_MS;
    const body = sharing ? stateBody(state, revision, link.now()) : { sharing, revision };
    const result = await link.call<StateAnswer>('PUT', '/wallet/state', body);
    const current = saved.get();
    const isCurrent = current.revision === revision && current.sharing === sharing;
    if (!result.ok) {
      const { code, retryAfterMs } = result.failure;
      tell({ failure: code });
      if (FINAL.includes(code)) refusedKey = state.key;
      else if (link.hasFeature('wallet.read')) retry(retryAfterMs);
      return;
    }
    attempts = 0;
    const answer = result.value;
    if (answer.revision > revision || answer.sharing !== sharing) {
      // The computer holds something newer, as after an old copy of this phone was restored: go past it.
      await saved.change({ revision: Math.max(current.revision, answer.revision), sentKey: null, confirmed: false });
      retry(sharing ? STATE_GAP_MS : null);
      return;
    }
    if (isCurrent) await saved.change({ confirmed: true }, { keep: true });
    tell({ sentAt: sharing ? answer.receivedAt : null, failure: null });
    if (wanted()) await step();
  }

  return {
    report: (): StateReport => report,
    changed: () => void pump.run(),
    connected(): void {
      isNewConnection = true;
      refusedKey = null;
      attempts = 0;
      void pump.run();
    },
    forget(): void {
      isNewConnection = false;
      refusedKey = null;
      attempts = 0;
      tell({ sentAt: null, failure: null });
    },
  };
}
