import type { WalletLink } from '../../core/walletLink.ts';

export type StoredCopyNote = {
  copyId: string;
  walletId: string;
  /** The `contents` of the wallet inside the copy. */
  contents: string | null;
  madeAt: number;
  receivedAt: number;
  bytes: number;
};

/** What the phone remembers about sharing. It belongs to the link and is deleted with it. */
export type SavedShare = {
  sharing: boolean;
  copies: boolean;
  proposals: boolean;
  /** Of the last body, saved before it was sent. */
  revision: number;
  /** Names the content of that body, so that a repeat keeps its revision. */
  sentKey: string | null;
  /** The computer has answered that it holds that body. */
  confirmed: boolean;
  /** Hides the transaction ids in the ids of the movements. */
  movementKey: string | null;
  latestCopy: StoredCopyNote | null;
};

export const NOTHING_SHARED: SavedShare = {
  sharing: false, copies: false, proposals: false, revision: 0, sentKey: null, confirmed: false, movementKey: null, latestCopy: null,
};

export function createSavedShare(link: WalletLink, onChange: () => void) {
  let value = NOTHING_SHARED;
  let generation = 0;
  let isUnsaved = false;
  let attempts = 0;
  let retry: unknown = null;

  function set(next: SavedShare): void {
    value = next;
    onChange();
  }

  function setUnsaved(next: boolean): void {
    link.cancel(retry);
    retry = next ? link.later(() => void write(), link.retryDelay(null, attempts)) : null;
    attempts = next ? attempts + 1 : 0;
    if (next === isUnsaved) return;
    isUnsaved = next;
    onChange();
  }

  /** Kept values that were not written are tried again: an app that restarts would go back to the old ones. */
  async function write({ keep = true } = {}): Promise<boolean> {
    const expected = generation;
    const isWritten = await link.write(value);
    if (expected === generation && (isWritten || keep)) setUnsaved(!isWritten);
    return isWritten;
  }

  return {
    get: (): SavedShare => value,
    /** What `get` returns is newer than the file. */
    isUnsaved: (): boolean => isUnsaved,

    async load(): Promise<void> {
      const saved = await link.read<Partial<SavedShare>>();
      if (saved && link.isLinked()) set({ ...NOTHING_SHARED, ...saved });
    },

    /** False when it could not be written: the old values are back, unless `keep` asks for the new ones anyway. */
    async change(patch: Partial<SavedShare>, { keep = false } = {}): Promise<boolean> {
      const before = value;
      const expected = generation;
      set({ ...value, ...patch });
      if (await write({ keep })) return expected === generation;
      if (keep || expected !== generation) return false;
      const undone = Object.keys(patch).filter((key) => value[key as keyof SavedShare] === patch[key as keyof SavedShare]);
      set({ ...value, ...Object.fromEntries(undone.map((key) => [key, before[key as keyof SavedShare]])) });
      return false;
    },

    /** Tries now to write what is newer than the file. */
    retry: (): Promise<boolean> => (isUnsaved ? write() : Promise.resolve(true)),

    /** The file is deleted by whoever removes the link. */
    forget(): void {
      generation += 1;
      setUnsaved(false);
      set(NOTHING_SHARED);
    },
  };
}

export type SavedShareStore = ReturnType<typeof createSavedShare>;
