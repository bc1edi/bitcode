import type { WalletLink } from '../../core/walletLink.ts';
import { failed, success } from '../../core/core.ts';
import type { Result } from '../../core/types.ts';
import { fromBase64Url, toHex } from '../bytes.ts';
import { settle } from '../controller.ts';
import type { StoredCopy, WalletEngine, WalletServers, WalletStatus } from '../types.ts';
import { createPump } from './pump.ts';
import type { SavedShareStore, StoredCopyNote } from './saved.ts';

const BUSY_RETRY_MS = 5_000;
const MAKE_RETRY_MS = 60_000;
/** Below the 6 per minute of the computer. */
export const COPY_GAP_MS = 15_000;
const COPY_ID = /^c_[0-9a-f]{32}$/;

/**
 * `too_large`: over the limit, the copy as a file still works. `wallet_limit`: the copies of one wallet have to be
 * deleted on the computer. `key_missing`: the password has to be typed again. `not_made`, `not_stored`: tried again
 * on its own.
 */
export type CopyProblem = 'too_large' | 'wallet_limit' | 'key_missing' | 'not_made' | 'not_stored' | 'refused' | null;

export type CopyReport = { sending: boolean; problem: CopyProblem };

export type RemoteCopy = {
  copyId: string;
  walletId: string;
  origin: 'this_phone' | 'other_phone';
  madeAt: number;
  receivedAt: number;
  bytes: number;
  sha256: string;
  /** Null when the computer does not know. The user has to be warned unless it is false. */
  outdated: boolean | null;
};

export function copyIdOf(sha256: string): string | null {
  const hash = fromBase64Url(sha256);
  return hash?.length === 32 ? `c_${toHex(hash).slice(0, 32)}` : null;
}

function parseCopy(value: unknown): RemoteCopy | null {
  const { copyId, walletId, origin, madeAt, receivedAt, bytes, sha256, outdated } = (value ?? {}) as Record<string, unknown>;
  if (typeof copyId !== 'string' || !COPY_ID.test(copyId) || typeof walletId !== 'string' || typeof sha256 !== 'string') return null;
  if (copyIdOf(sha256) !== copyId || (origin !== 'this_phone' && origin !== 'other_phone')) return null;
  if (typeof madeAt !== 'number' || typeof receivedAt !== 'number' || typeof bytes !== 'number') return null;
  return { copyId, walletId, origin, madeAt, receivedAt, bytes, sha256, outdated: typeof outdated === 'boolean' ? outdated : null };
}

export function createCopies(
  link: WalletLink, engine: WalletEngine, saved: SavedShareStore, readStatus: () => WalletStatus | null, onChange: () => void,
) {
  let report: CopyReport = { sending: false, problem: null };
  /** Kept until the computer answers: the same bytes sent twice are stored once. */
  let held: { copy: StoredCopy; for: string } | null = null;
  /** The wallet whose copy cannot be stored until something else changes. */
  let stoppedFor: string | null = null;
  let notBefore = 0;
  let attempts = 0;
  /** The user asked for a new copy, also when the computer has a good one. */
  let isAsked = false;
  /** The user can delete a copy on the computer while this phone is away. */
  let isCheckDue = false;
  const pump = createPump(link, step);

  function tell(change: Partial<CopyReport>): void {
    report = { ...report, ...change };
    onChange();
  }

  function wait(problem: CopyProblem, ms: number): void {
    notBefore = link.elapsedMs() + ms;
    tell({ sending: false, problem });
    pump.runIn(ms);
  }

  function stop(problem: CopyProblem, name: string): void {
    stoppedFor = name;
    held = null;
    isAsked = false;
    tell({ sending: false, problem });
  }

  function isStored({ walletId, contents }: WalletStatus): boolean {
    const { latestCopy } = saved.get();
    return latestCopy?.walletId === walletId && (contents === null || latestCopy.contents === contents);
  }

  /** Forgets the last copy when a list that reads well no longer has it. */
  async function checkStored(): Promise<void> {
    const { copies, latestCopy } = saved.get();
    if (!isCheckDue || !copies || !latestCopy || !link.hasFeature('wallet.read')) return;
    const result = await link.call<{ copies: unknown }>('GET', '/wallet/backup');
    if (!result.ok || !Array.isArray(result.value.copies)) return;
    const listed: unknown[] = result.value.copies.map((copy) => copy?.copyId);
    if (!listed.every((copyId) => typeof copyId === 'string' && COPY_ID.test(copyId))) return;
    isCheckDue = false;
    if (listed.includes(latestCopy.copyId) || saved.get().latestCopy?.copyId !== latestCopy.copyId) return;
    await saved.change({ latestCopy: null }, { keep: true });
  }

  async function step(): Promise<void> {
    await checkStored();
    const status = readStatus();
    if (!saved.get().copies || !link.hasFeature('wallet.read') || !status?.walletId || (isStored(status) && !isAsked)) return;
    const name = `${status.walletId} ${status.contents}`;
    if (stoppedFor === name) return;
    const early = notBefore - link.elapsedMs();
    if (early > 0) {
      pump.runIn(early);
      return;
    }
    if (held?.for !== name) {
      held = null;
      tell({ sending: true });
      const made = await settle(() => engine.makeStoredCopy());
      if (!made.ok) {
        if (made.code === 'COPY_KEY_MISSING') stop('key_missing', name);
        else wait(made.code === 'WALLET_BUSY' ? report.problem : 'not_made', made.code === 'WALLET_BUSY' ? BUSY_RETRY_MS : MAKE_RETRY_MS);
        return;
      }
      held = { copy: made.value, for: name };
    }
    // Turned off, or unlinked, while the copy was being made.
    if (!saved.get().copies) {
      held = null;
      tell({ sending: false });
      return;
    }
    await send(held.copy, name);
  }

  async function send(copy: StoredCopy, name: string): Promise<void> {
    const { walletId, madeAt, sha256, data, contents, bytes } = copy;
    if (data === null) return stop('too_large', name);
    if (!walletId) return wait('not_made', MAKE_RETRY_MS);
    tell({ sending: true });
    notBefore = link.elapsedMs() + COPY_GAP_MS;
    const result = await link.call<{ copyId: string; receivedAt: number }>('PUT', '/wallet/backup', { walletId, madeAt, sha256, data });
    if (!saved.get().copies) {
      held = null;
      tell({ sending: false });
      return;
    }
    if (!result.ok) {
      const { code, retryAfterMs } = result.failure;
      if (code === 'COPY_WALLET_LIMIT') return stop('wallet_limit', name);
      if (code === 'TOO_LARGE') return stop('too_large', name);
      if (code === 'INVALID_REQUEST') return stop('refused', name);
      return wait('not_stored', Math.max(link.retryDelay(retryAfterMs, attempts++), COPY_GAP_MS));
    }
    const { copyId, receivedAt } = result.value;
    if (copyId !== copyIdOf(sha256) || (await isChanged(copyId, data))) {
      held = null;
      return wait('not_stored', MAKE_RETRY_MS);
    }
    const latestCopy: StoredCopyNote = { copyId, walletId, contents, madeAt, receivedAt, bytes };
    if (!saved.get().copies) return;
    held = null;
    isAsked = false;
    attempts = 0;
    await saved.change({ latestCopy }, { keep: true });
    tell({ sending: false, problem: null });
  }

  /** Reads the copy back. The computer has already answered for it, so only different bytes count against it. */
  async function isChanged(copyId: string, data: string): Promise<boolean> {
    const read = await link.call<{ data: unknown }>('GET', `/wallet/backup?copy=${copyId}`);
    return read.ok && read.value.data !== data;
  }

  return {
    report: (): CopyReport => report,
    changed: () => void pump.run(),
    connected(): void {
      // The user may have made room on the computer. A copy too large, or without a key, stays as it is.
      if (report.problem === 'wallet_limit' || report.problem === 'refused') stoppedFor = null;
      attempts = 0;
      isCheckDue = true;
      void pump.run();
    },
    /** Makes a copy now, or as soon as the computer answers. */
    retry(): void {
      isAsked = true;
      stoppedFor = null;
      attempts = 0;
      notBefore = 0;
      if (report.problem) tell({ problem: null });
      void pump.run();
    },
    forget(): void {
      held = null;
      isAsked = false;
      stoppedFor = null;
      attempts = 0;
      tell({ sending: false, problem: null });
    },

    async list(): Promise<Result<RemoteCopy[]>> {
      if (!link.hasFeature('wallet.read')) return failed(link.isConnected() ? 'ROUTE_NOT_FOUND' : 'UNREACHABLE');
      const result = await link.call<{ copies: unknown }>('GET', '/wallet/backup');
      if (!result.ok) return result;
      if (!Array.isArray(result.value.copies)) return failed('ROUTE_NOT_FOUND');
      return success(result.value.copies.map(parseCopy).filter((copy) => copy !== null));
    },

    /** Asks for the password and the 12 words on native screens. The native side checks the hash first. */
    async restore(copyId: string, servers: WalletServers): Promise<Result<WalletStatus>> {
      if (!COPY_ID.test(copyId)) return failed('COPY_NOT_FOUND');
      const result = await link.call<{ copy: unknown; data: unknown }>('GET', `/wallet/backup?copy=${copyId}`);
      if (!result.ok) return result;
      const copy = parseCopy(result.value.copy);
      const { data } = result.value;
      if (copy?.copyId !== copyId || typeof data !== 'string') return failed('BACKUP_INVALID');
      const restored = await settle(() => engine.restoreStoredCopy(servers, data, copy.sha256));
      return restored.ok ? success(restored.value) : failed(restored.code);
    },
  };
}
