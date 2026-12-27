import type {
  AssetBalance, FeeRate, Movement, ReserveReview, SendRequest, SendReview, WalletEngine, WalletErrorCode, WalletResult, WalletStatus,
  WalletSubscription,
} from './types.ts';

export type SendState =
  | { step: 'idle' }
  | { step: 'preparing' }
  | { step: 'review'; review: SendReview }
  | { step: 'confirming'; review: SendReview }
  /** The sats an asset needs before it can be sent. */
  | { step: 'reserve'; review: ReserveReview; isConfirming: boolean }
  | { step: 'sent'; review: SendReview; txid: string }
  /** It may have left the phone. Only the user can leave this state. */
  | { step: 'uncertain'; review: SendReview; txid: string | null };

export type WalletViewState = {
  status: WalletStatus | null;
  balances: AssetBalance[];
  movements: Movement[];
  send: SendState;
  refreshing: boolean;
  error: WalletErrorCode | null;
  sendError: WalletErrorCode | null;
  /** The proposal that is using the send, or null for a payment typed by the user. */
  sendOwner: string | null;
  /** Balances and movements have both been read since the wallet opened. */
  loaded: boolean;
};

export type SendEnd = { state: 'sent' | 'uncertain'; txid: string | null } | { state: 'failed'; code: WalletErrorCode };

/** Hears of the payments the user typed, so that a proposal can be compared with them. */
export type PaymentWatcher = {
  /** Just before the signature. It is awaited, and it cannot stop the payment. */
  sending(review: SendReview): Promise<unknown>;
  ended(review: SendReview, end: SendEnd): void;
};

const INITIAL: WalletViewState = {
  status: null, balances: [], movements: [], send: { step: 'idle' }, refreshing: false, error: null, sendError: null, sendOwner: null, loaded: false,
};

/** After these the transaction was not sent and the same review can be approved again. */
const KEEPS_REVIEW: WalletErrorCode[] = ['AUTH_CANCELLED', 'WALLET_BUSY'];

/** A send in doubt survives a restart only in the history. */
export function hasUncertainSend({ send, movements }: WalletViewState): boolean {
  if (movements.some((m) => m.direction === 'out' && m.state === 'uncertain')) return true;
  return send.step === 'uncertain' && !movements.some((m) => m.txid !== null && m.txid === send.txid);
}

/** The reserve the network has not settled yet. Another one would only lock more sats. */
export function openReserve({ movements }: Pick<WalletViewState, 'movements'>): Movement | null {
  return movements.find((m) => m.kind === 'reserve' && (m.state === 'pending' || m.state === 'uncertain')) ?? null;
}

export async function settle<T>(call: () => Promise<WalletResult<T>>): Promise<WalletResult<T>> {
  try {
    return await call();
  } catch {
    return { ok: false, code: 'INTERNAL', detail: null };
  }
}

const hasData = (status: WalletStatus | null): boolean => status?.phase === 'ready' || status?.phase === 'unconfirmed';

/** Nothing has been signed yet, so it can be dropped. */
const isOpenDraft = (send: SendState): boolean =>
  send.step === 'preparing' || send.step === 'review' || (send.step === 'reserve' && !send.isConfirming);

export function createWalletController(engine: WalletEngine, { now = Date.now }: { now?: () => number } = {}) {
  let state = INITIAL;
  let subscriptions: WalletSubscription[] = [];
  // While Android replaces the activity, the new screen may open before the old one closes.
  let openings = 0;
  let refreshing: Promise<void> | null = null;
  // One counter per slice: an answer is applied only if nothing newer touched its slice since it was asked.
  const versions = { status: 0, balances: 0, movements: 0, send: 0 };
  const listeners = new Set<() => void>();
  let watcher: PaymentWatcher | null = null;

  function update(change: Partial<WalletViewState>): void {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }

  function setSend(send: SendState, sendError: WalletErrorCode | null = null): number {
    versions.send += 1;
    update({ send, sendError });
    return versions.send;
  }

  const drop = (review: { id: string }) => settle(() => engine.discard(review.id));

  function applyStatus(status: WalletStatus): void {
    versions.status += 1;
    const opened = hasData(status) && !hasData(state.status);
    update({ status });
    if (!hasData(status)) {
      versions.balances += 1;
      versions.movements += 1;
      update({ balances: [], movements: [], loaded: false });
    }
    if (status.phase !== 'ready') discard();
    // The outcome belongs to a wallet that is no longer on the phone.
    if (status.phase === 'none' && state.send.step !== 'idle') setSend({ step: 'idle' });
    if (opened) void load();
  }

  async function read<T>(slice: 'status' | 'balances' | 'movements', call: () => Promise<WalletResult<T>>, apply: (value: T) => void) {
    const version = ++versions[slice];
    const result = await settle(call);
    if (version !== versions[slice]) return result.ok;
    if (result.ok) apply(result.value);
    // Whatever keeps the engine busy sends its own news at the end.
    else if (result.code !== 'WALLET_BUSY') update({ error: result.code });
    return result.ok;
  }

  const loadHistory = () => read('movements', () => engine.history(), (movements) => update({ movements }));

  async function load(): Promise<void> {
    const [hasBalances, hasMovements] = await Promise.all([
      read('balances', () => engine.balances(), (balances) => update({ balances })),
      loadHistory(),
    ]);
    if (hasBalances && hasMovements && !state.loaded && hasData(state.status)) update({ loaded: true });
  }

  function discard(): void {
    const { send } = state;
    if (!isOpenDraft(send)) return;
    setSend({ step: 'idle' });
    if ('review' in send) void drop(send.review);
  }

  /** Replaces the draft in progress with a new one. Null when something newer took its place or it failed. */
  async function draft<T extends { id: string }>(owner: string | null, call: () => Promise<WalletResult<T>>): Promise<T | null> {
    const { send } = state;
    if (send.step === 'confirming' || send.step === 'uncertain' || (send.step === 'reserve' && send.isConfirming)) return null;
    const version = setSend({ step: 'preparing' });
    update({ sendOwner: owner });
    if (send.step === 'review' || send.step === 'reserve') await drop(send.review);
    if (version !== versions.send) return null;
    const result = await settle(call);
    if (version !== versions.send) {
      if (result.ok) await drop(result.value);
      return null;
    }
    if (result.ok) return result.value;
    setSend({ step: 'idle' }, result.code);
    return null;
  }

  async function expire(review: { id: string }): Promise<void> {
    setSend({ step: 'idle' }, 'REQUEST_EXPIRED');
    await drop(review);
  }

  /** Everything is rebuilt from the engine, so it also serves after a restart of the app. */
  async function reopen(): Promise<void> {
    update({ error: null });
    const known = hasData(state.status);
    await read('status', () => engine.status(), applyStatus);
    // applyStatus loads the data when the wallet appears; a reopened controller already had it.
    if (known && hasData(state.status)) await load();
  }

  return {
    watchPayments(next: PaymentWatcher): void {
      watcher = next;
    },
    getState: (): WalletViewState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async open(): Promise<void> {
      openings += 1;
      if (openings > 1) return;
      subscriptions = [
        engine.addListener('onStatus', applyStatus),
        engine.addListener('onBalances', (balances) => {
          versions.balances += 1;
          update({ balances });
        }),
        engine.addListener('onMovements', () => void loadHistory()),
      ];
      await reopen();
    },

    reopen,

    close(): void {
      openings = Math.max(0, openings - 1);
      if (openings > 0) return;
      for (const subscription of subscriptions) subscription.remove();
      subscriptions = [];
      discard();
    },

    refresh(): Promise<void> {
      refreshing ??= (async () => {
        update({ refreshing: true });
        // The last problem stays on screen until an answer replaces it.
        if (await read('status', () => engine.refresh(), applyStatus)) update({ error: null });
        if (hasData(state.status)) await load();
      })().finally(() => {
        refreshing = null;
        update({ refreshing: false });
      });
      return refreshing;
    },

    /** A newer request replaces the one in progress. Nothing replaces a send being signed or left in doubt. */
    async prepare(request: SendRequest, owner: string | null = null): Promise<void> {
      const review = await draft(owner, () => engine.prepareSend(request));
      if (!review) return;
      if (review.asset.id !== request.assetId || review.amount !== request.amount) {
        setSend({ step: 'idle' }, 'REVIEW_MISMATCH');
        await drop(review);
        return;
      }
      setSend({ step: 'review', review });
    },

    /** Only whoever prepared the review can confirm it. Null when there was nothing to confirm. */
    async confirm(owner: string | null = null): Promise<SendEnd | null> {
      const { send } = state;
      if (send.step !== 'review' || state.sendOwner !== owner) return null;
      const { review } = send;
      if (now() >= review.expiresAt) {
        await expire(review);
        return { state: 'failed', code: 'REQUEST_EXPIRED' };
      }
      // Set before the first await: a second tap finds no review to confirm.
      setSend({ step: 'confirming', review });
      if (owner === null) await watcher?.sending(review).catch(() => undefined);
      const result = await settle(() => engine.confirmSend(review.id));
      const end: SendEnd = result.ok ? result.value
        : result.code === 'INTERNAL' ? { state: 'uncertain', txid: null } : { state: 'failed', code: result.code };
      if (owner === null) watcher?.ended(review, end);
      if (result.ok) {
        setSend(result.value.state === 'sent'
          ? { step: 'sent', review, txid: result.value.txid }
          : { step: 'uncertain', review, txid: result.value.txid });
      } else if (result.code === 'INTERNAL') {
        // An unexpected failure does not say whether the transaction left.
        setSend({ step: 'uncertain', review, txid: null }, result.code);
      } else {
        setSend(KEEPS_REVIEW.includes(result.code) ? { step: 'review', review } : { step: 'idle' }, result.code);
      }
      if (hasData(state.status)) await load();
      return end;
    },

    async prepareReserve(feeRate: FeeRate): Promise<void> {
      const review = await draft(null, () => engine.prepareReserve(feeRate));
      if (review) setSend({ step: 'reserve', review, isConfirming: false });
    },

    async confirmReserve(): Promise<void> {
      const { send } = state;
      if (send.step !== 'reserve' || send.isConfirming) return;
      const { review } = send;
      if (now() >= review.expiresAt) {
        await expire(review);
        return;
      }
      setSend({ step: 'reserve', review, isConfirming: true });
      const result = await settle(() => engine.confirmSend(review.id));
      // The history says whether the reserve left, so it comes before the form that reads it.
      if (hasData(state.status)) await load();
      const canRetry = !result.ok && KEEPS_REVIEW.includes(result.code);
      setSend(canRetry ? { step: 'reserve', review, isConfirming: false } : { step: 'idle' }, result.ok ? null : result.code);
    },

    /** The screen of a typed payment cannot drop the review of a proposal, and the other way round. */
    discard(owner: string | null = null): void {
      if (state.sendOwner === owner) discard();
    },

    /** Leaves the result of a send. It never sends anything. */
    dismiss(owner: string | null = null): void {
      if (state.sendOwner !== owner) return;
      if (state.send.step === 'sent' || state.send.step === 'uncertain' || state.send.step === 'idle') setSend({ step: 'idle' });
    },
  };
}

export type WalletController = ReturnType<typeof createWalletController>;
