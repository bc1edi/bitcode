import type { WalletLink } from '../../core/walletLink.ts';
import type { SendEnd, WalletController } from '../controller.ts';
import type { AssetInfo, FeeRate, SendReview, WalletErrorCode, WalletStatus } from '../types.ts';
import { createPump } from './pump.ts';
import { FAILURE_CODES, isRecent, isSamePayment, parseProposal, sameDestination } from './proposalRecords.ts';
import type { FailureCode, ProposalOutcome, ProposalRecord, ProposedPayment, ReceivedProposal, WalletRecordStore } from './proposalRecords.ts';
import type { SavedShareStore } from './saved.ts';

/** After this long a refresh of the wallet would show a payment that had left. Measured by the clock that the user cannot move. */
const PROOF_MS = 5 * 60_000;
/** From then on the user can close a payment in doubt on the computer, which can propose another. */
const DOUBT_MS = 60 * 60_000;
/** These depend on the proposal alone, so trying again cannot help. */
const HOPELESS: WalletErrorCode[] = [
  'DESTINATION_INVALID', 'WRONG_NETWORK', 'ASSET_UNKNOWN', 'ASSET_MISMATCH', 'AMOUNT_INVALID', 'AMOUNT_TOO_SMALL', 'REQUEST_EXPIRED', 'REVIEW_MISMATCH',
];
/** The computer will never take this report. */
const REPORT_REFUSED = ['PROPOSAL_NOT_FOUND', 'PROPOSAL_CLOSED', 'PROPOSAL_EXPIRED', 'INVALID_REQUEST'];

export type ProposalStep =
  | 'open'
  | 'preparing'
  | 'review'
  /** Asking the computer whether the proposal can still be signed. */
  | 'asking'
  /** The wallet has it: the fingerprint, the signature and the network. */
  | 'signing'
  | 'closed';

export type ProposalView = Omit<ProposedPayment, 'reason'> & {
  proposalId: string;
  /** Written by the agent, and so is `reason`: show both as plain text that belongs to it. */
  chatName: string;
  reason: string;
  /** What this phone knows about the asset, or null when it does not have it. */
  asset: AssetInfo | null;
  /** No payment of this phone went there since it keeps the list. An RGB invoice is always new. */
  isNewRecipient: boolean;
  /** Same recipient, amount and asset as a payment sent, or in doubt, in the last 24 hours. */
  repeatsPayment: boolean;
  /** By the clock of the phone, for a countdown. The decision uses a clock that the user cannot move. */
  expiresAt: number;
  step: ProposalStep;
  review: SendReview | null;
  /** Of the last attempt to prepare, ask or confirm: a code of the wallet or of the protocol. */
  failure: string | null;
  /** Null with the step `closed` when the computer withdrew it. */
  outcome: ProposalOutcome | null;
  /** The computer has been told the outcome, or can no longer take it. */
  reported: boolean;
};

type Live = { proposalId: string; deadline: number; expiresAt: number; step: 'idle' | 'asking' | 'signing'; failure: string | null; wasRefusedByWallet: FailureCode | null };

function failureCodeOf(code: WalletErrorCode): FailureCode {
  if ((FAILURE_CODES as readonly string[]).includes(code)) return code as FailureCode;
  const isOfWallet = ['NO_WALLET', 'WALLET_BUSY', 'WALLET_DAMAGED', 'SCREEN_LOCK_REQUIRED', 'KEY_INVALIDATED', 'PHRASE_UNCONFIRMED', 'BACKUP_OUTDATED', 'STORAGE_FAILED'];
  return isOfWallet.includes(code) ? 'WALLET_UNAVAILABLE' : 'OTHER';
}

function outcomeOf(end: SendEnd): ProposalOutcome {
  if (end.state !== 'failed') return { state: end.state };
  return end.code === 'AUTH_CANCELLED' ? { state: 'rejected' } : { state: 'failed', code: failureCodeOf(end.code) };
}

/** The payments that the agent proposes: read, saved, checked by the wallet and signed at most once. */
export function createProposals(
  link: WalletLink, controller: WalletController, saved: SavedShareStore, records: WalletRecordStore,
  readStatus: () => WalletStatus | null, onChange: () => void,
) {
  let live: Live | null = null;
  let expiry: unknown = null;
  let isReadDue = false;
  let attempts = 0;
  /** Of each payment in doubt: when this run of the app first looked for it, and the last refresh too early to prove anything. */
  const searches = new Map<string, { since: number; earlyRefresh: number | null }>();
  const reader = createPump(link, read);
  const reporter = createPump(link, deliver);

  const find = (proposalId: string): ProposalRecord | null => records.get()?.proposals.find((record) => record.proposalId === proposalId) ?? null;
  const isBusy = (record: ProposalRecord): boolean => live?.proposalId === record.proposalId && live.step !== 'idle';

  function setLive({ proposalId }: ProposalRecord, change: Partial<Live>): void {
    if (live?.proposalId === proposalId) live = { ...live, ...change };
    onChange();
  }

  /** The payment that has to end before another one can be shown. */
  function unfinished(): ProposalRecord | null {
    const isInDoubt = ({ phase, outcome, isOrphan, at }: ProposalRecord): boolean =>
      !isOrphan && (phase === 'handed' || outcome?.state === 'uncertain') && link.now() - at < DOUBT_MS;
    return records.get()?.proposals.find((record) => isBusy(record) || isInDoubt(record)) ?? null;
  }

  function readPostponed(): void {
    if (isReadDue) void reader.run();
  }

  function close(record: ProposalRecord, outcome: ProposalOutcome | null): Promise<boolean> {
    controller.discard(record.proposalId);
    Object.assign(record, { phase: 'closed', outcome, reported: outcome === null || record.isOrphan, at: link.now() });
    setLive(record, { step: 'idle' });
    return records.save().finally(() => {
      void reporter.run();
      readPostponed();
    });
  }

  function add(received: Pick<ReceivedProposal, 'proposalId' | 'chatName' | 'payment'>): ProposalRecord {
    const { proposalId, chatName, payment } = received;
    const record: ProposalRecord = { proposalId, chatName, payment, phase: 'open', outcome: null, reported: false, isOrphan: false, txid: null, at: link.now() };
    records.get()?.proposals.push(record);
    return record;
  }

  function show(proposalId: string, expiresInMs: number): void {
    const deadline = link.elapsedMs() + expiresInMs;
    const isKnown = live?.proposalId === proposalId;
    // A later answer cannot give more time.
    if (!isKnown || (live && deadline < live.deadline)) {
      const kept = isKnown && live ? live : { step: 'idle' as const, failure: null, wasRefusedByWallet: null };
      live = { ...kept, proposalId, deadline, expiresAt: link.now() + expiresInMs };
    }
    link.cancel(expiry);
    expiry = link.later(expire, Math.max(0, (live?.deadline ?? deadline) - link.elapsedMs()));
    onChange();
  }

  const isLate = (): boolean => !live || link.elapsedMs() >= live.deadline;

  function expire(): void {
    const record = live && find(live.proposalId);
    if (record && !isBusy(record) && (record.phase === 'open' || record.phase === 'signing')) void close(record, { state: 'expired' });
  }

  async function read(): Promise<void> {
    if (!isReadDue || !records.get() || !saved.get().proposals || !link.hasFeature('wallet.propose')) return;
    isReadDue = false;
    const result = await link.call<{ proposals: unknown }>('GET', '/wallet/proposals');
    if (!records.get()) return;
    if (!result.ok || !Array.isArray(result.value.proposals) || result.value.proposals.length > 1) {
      isReadDue = true;
      if (link.hasFeature('wallet.propose')) reader.runIn(link.retryDelay(result.ok ? null : result.failure.retryAfterMs, attempts++));
      return;
    }
    attempts = 0;
    const [listed] = result.value.proposals;
    const parsed = listed === undefined ? null : parseProposal(listed);
    const listedId = parsed ? (parsed.ok ? parsed.proposal.proposalId : parsed.proposalId) : null;
    const current = unfinished();
    if (current && listedId !== null && listedId !== current.proposalId) {
      isReadDue = true;
      if (!isBusy(current)) reader.runIn(Math.max(0, current.at + DOUBT_MS - link.now()));
      return;
    }
    // What the computer no longer lists cannot be signed any more.
    for (const record of records.get()?.proposals ?? []) {
      if (record.proposalId !== listedId && (record.phase === 'open' || record.phase === 'signing') && !isBusy(record)) await close(record, null);
    }
    if (parsed?.ok) await receive(parsed.proposal);
    else if (parsed?.proposalId) await refuse(parsed.proposalId, parsed.code);
  }

  /** The app cannot show it, and the agent has to know. */
  async function refuse(proposalId: string, code: FailureCode): Promise<void> {
    const known = find(proposalId);
    if (known) {
      if (known.phase === 'open' || (known.phase === 'signing' && !isBusy(known))) await close(known, { state: 'failed', code: 'PROPOSAL_CHANGED' });
      else reportAgain(known);
      return;
    }
    await close(add({ proposalId, chatName: '', payment: { chatId: '', assetId: '', amount: '', destination: '', reason: '' } }), { state: 'failed', code });
  }

  function reportAgain(record: ProposalRecord): void {
    if (record.phase !== 'closed' || !record.outcome || record.isOrphan) return;
    record.reported = false;
    void reporter.run();
  }

  async function receive(received: ReceivedProposal): Promise<void> {
    const known = find(received.proposalId);
    if (!known) {
      const record = add(received);
      // Confirmed by a phone that has lost its notes: it may have been paid.
      if (received.state === 'signing') await close(record, { state: 'uncertain' });
      else if (await records.save()) show(received.proposalId, received.expiresInMs);
      else {
        // Not shown without a note. Reading it again finds it new.
        const all = records.get();
        if (all) all.proposals = all.proposals.filter((other) => other !== record);
        isReadDue = true;
        reader.runIn(link.retryDelay(null, attempts++));
      }
      return;
    }
    if (known.phase === 'handed') return;
    if (known.phase === 'closed') return reportAgain(known);
    if (!isSamePayment(known.payment, received.payment)) {
      await close(known, { state: 'failed', code: 'PROPOSAL_CHANGED' });
      return;
    }
    known.chatName = received.chatName;
    show(received.proposalId, received.expiresInMs);
  }

  async function deliver(): Promise<void> {
    for (;;) {
      const record = records.get()?.proposals.find(({ outcome, reported }) => outcome !== null && !reported);
      if (!record?.outcome || !link.hasFeature('wallet.propose')) return;
      const { outcome } = record;
      const result = await report(record.proposalId, outcome);
      if (!result.ok && !REPORT_REFUSED.includes(result.code)) {
        if (link.hasFeature('wallet.propose')) reporter.runIn(link.retryDelay(result.retryAfterMs, attempts++));
        return;
      }
      // A newer outcome found meanwhile has to be told too.
      if (record.outcome === outcome) {
        record.reported = true;
        onChange();
        await records.save();
      }
    }
  }

  async function report(proposalId: string, body: ProposalOutcome | { state: 'signing' }) {
    const result = await link.call('POST', `/wallet/proposals/${proposalId}/outcome`, body);
    return result.ok ? { ok: true as const } : { ok: false as const, code: result.failure.code, retryAfterMs: result.failure.retryAfterMs };
  }

  /** The proposal on screen, if the user can still act on it. */
  function actionable(): ProposalRecord | null {
    const record = live && find(live.proposalId);
    if (!record || !live || live.step !== 'idle' || (record.phase !== 'open' && record.phase !== 'signing')) return null;
    if (!isLate()) return record;
    expire();
    return null;
  }

  async function prepare(feeRate: FeeRate): Promise<void> {
    const record = actionable();
    if (!record) return;
    const { assetId, amount, destination } = record.payment;
    setLive(record, { failure: null, wasRefusedByWallet: null });
    await controller.prepare({ assetId: assetId as AssetInfo['id'], amount, destination, feeRate }, record.proposalId);
    const { send, sendOwner, sendError } = controller.getState();
    if (sendOwner !== record.proposalId || record.phase === 'closed') return;
    if (send.step === 'review' && !sameDestination(send.review.destination, destination)) {
      await close(record, { state: 'failed', code: 'OTHER' });
      return;
    }
    if (send.step !== 'idle' || !sendError) return;
    setLive(record, { failure: sendError, wasRefusedByWallet: failureCodeOf(sendError) });
    if (HOPELESS.includes(sendError)) await close(record, { state: 'failed', code: failureCodeOf(sendError) });
  }

  /**
   * Saved as signing, allowed by the computer, saved as handed, and only then given to the wallet, which asks for
   * the fingerprint or the PIN. Each step that fails leaves the payment unsigned.
   */
  async function confirm(): Promise<void> {
    const record = actionable();
    const { send, sendOwner } = controller.getState();
    if (!record || send.step !== 'review' || sendOwner !== record.proposalId) return;
    await sign(record, send.review);
    readPostponed();
  }

  async function sign(record: ProposalRecord, review: SendReview): Promise<void> {
    setLive(record, { step: 'asking', failure: null });
    const stopWith = (failure: string) => setLive(record, { step: 'idle', failure });

    record.phase = 'signing';
    record.at = link.now();
    if (!(await records.save())) return stopWith('STORAGE_FAILED');
    const allowed = await report(record.proposalId, { state: 'signing' });
    if (!find(record.proposalId)) return;
    if (!allowed.ok) {
      stopWith(allowed.code);
      if (REPORT_REFUSED.includes(allowed.code)) await close(record, null);
      else if (isLate()) expire();
      return;
    }
    if (record.phase !== 'signing') return setLive(record, { step: 'idle' });
    // Turned off while the computer was answering: that is a no, and it comes before the signature.
    if (!saved.get().proposals) {
      await close(record, { state: 'rejected' });
      return;
    }
    // The user may have gone elsewhere, or waited too long, while the computer was answering.
    const current = controller.getState();
    if (current.sendOwner !== record.proposalId || current.send.step !== 'review' || current.send.review.id !== review.id) return stopWith('REVIEW_NOT_FOUND');

    const { assetId, amount, destination } = record.payment;
    const payment = { txid: review.txid, assetId, amount, destination, at: link.now() };
    Object.assign(record, { phase: 'handed', txid: review.txid, at: payment.at });
    records.get()?.payments.push(payment);
    setLive(record, { step: 'signing' });
    if (!(await records.save())) {
      // The old note may be the one on the phone, so this one goes back to it.
      Object.assign(record, { phase: 'signing', txid: null });
      dropPayment(review.txid);
      return stopWith('STORAGE_FAILED');
    }
    const end = (await controller.confirm(record.proposalId)) ?? { state: 'failed' as const, code: 'REVIEW_NOT_FOUND' as const };
    if (end.state === 'failed') dropPayment(review.txid);
    await close(record, outcomeOf(end));
    if (end.state === 'failed') setLive(record, { failure: end.code });
    controller.discard(record.proposalId);
    controller.dismiss(record.proposalId);
  }

  function dropPayment(txid: string): void {
    const all = records.get();
    if (all) all.payments = all.payments.filter((payment) => payment.txid !== txid);
  }

  /** Which refresh came last is told by a change of its date, whatever the date says. */
  function isProvenAbsent(txid: string, { phase, refreshedAt }: WalletStatus): boolean {
    const search = searches.get(txid) ?? { since: link.elapsedMs(), earlyRefresh: refreshedAt };
    searches.set(txid, search);
    if (link.elapsedMs() - search.since > PROOF_MS) return phase === 'ready' && refreshedAt !== null && refreshedAt !== search.earlyRefresh;
    search.earlyRefresh = refreshedAt;
    return false;
  }

  /** A proposal the wallet had when the app closed, or left in doubt, takes its result from the history. */
  function settleFromHistory(): void {
    const { movements, loaded } = controller.getState();
    const status = readStatus();
    if (!loaded || !status) return;
    for (const record of records.get()?.proposals ?? []) {
      const { phase, outcome, txid } = record;
      const isOpen = phase === 'handed' ? !isBusy(record) : phase === 'closed' && outcome?.state === 'uncertain';
      if (!isOpen || txid === null) continue;
      const movement = movements.find((known) => known.txid === txid);
      const found: ProposalOutcome = movement
        ? movement.state === 'failed' ? { state: 'failed', code: 'OTHER' } : { state: movement.state === 'uncertain' ? 'uncertain' : 'sent' }
        // Before the network the wallet writes the send, which the history shows: without it nothing has left.
        : isProvenAbsent(txid, status) ? { state: 'failed', code: 'INTERRUPTED' } : { state: 'uncertain' };
      if (found.state !== outcome?.state) void close(record, found);
    }
  }

  function matchesRecent({ assetId, amount, destination }: Pick<ProposedPayment, 'assetId' | 'amount' | 'destination'>, except: string | null): boolean {
    const { movements } = controller.getState();
    return (records.get()?.payments ?? []).some((payment) =>
      payment.txid !== except && isRecent(payment, link.now()) && payment.assetId === assetId && payment.amount === amount
      && sameDestination(payment.destination, destination)
      && !movements.some(({ txid, state }) => txid === payment.txid && state === 'failed'));
  }

  function view(): ProposalView | null {
    const record = live && find(live.proposalId);
    if (!record || !live) return null;
    const { send, sendOwner, balances } = controller.getState();
    const isOurs = sendOwner === record.proposalId;
    const step = record.phase === 'closed' ? 'closed' : live.step !== 'idle' ? live.step
      : isOurs && (send.step === 'preparing' || send.step === 'review') ? send.step : 'open';
    return {
      ...record.payment,
      proposalId: record.proposalId,
      chatName: record.chatName,
      asset: balances.find(({ asset }) => asset.id === record.payment.assetId)?.asset ?? null,
      isNewRecipient: !(records.get()?.payments ?? []).some(({ txid, destination }) => txid !== record.txid && sameDestination(destination, record.payment.destination)),
      repeatsPayment: matchesRecent(record.payment, record.txid),
      expiresAt: live.expiresAt,
      step,
      review: isOurs && 'review' in send && send.step !== 'reserve' ? send.review : null,
      failure: live.failure,
      outcome: record.outcome,
      reported: record.reported,
    };
  }

  return {
    view,
    prepare,
    confirm,

    /** After the wallet has refused to prepare it, the agent learns why. */
    async reject(): Promise<void> {
      const record = actionable();
      if (!record) return;
      const code = live?.wasRefusedByWallet;
      await close(record, code ? { state: 'failed', code } : { state: 'rejected' });
    },

    /** Removes a closed proposal from the screen. */
    dismiss(): void {
      const record = live && find(live.proposalId);
      if (record && record.phase !== 'closed') return;
      live = null;
      onChange();
    },

    repeatsPayment: (payment: Pick<ProposedPayment, 'assetId' | 'amount' | 'destination'>): boolean => matchesRecent(payment, null),

    /** Called once the notes have been read, which happens when the app starts. */
    opened(): void {
      for (const record of records.get()?.proposals ?? []) {
        // Nothing was signed: the wallet gets a proposal only after the note says so.
        if (record.phase === 'signing') void close(record, { state: 'failed', code: 'INTERRUPTED' });
      }
      settleFromHistory();
      void reader.run();
      void reporter.run();
    },

    walletChanged: settleFromHistory,

    readAgain(): void {
      isReadDue = true;
      void reader.run();
    },

    connected(): void {
      attempts = 0;
      isReadDue = true;
      void reader.run();
      void reporter.run();
    },

    /** The computer withdraws an open proposal by itself. One that it let the phone sign needs an answer. */
    turnedOff(): void {
      isReadDue = false;
      for (const record of records.get()?.proposals ?? []) {
        if (isBusy(record)) continue;
        if (record.phase === 'open') void close(record, null);
        else if (record.phase === 'signing') void close(record, { state: 'rejected' });
      }
    },

    /** Proposals never confirmed go. The others stay with the wallet, and no computer will ask about them. */
    unlinked(): void {
      isReadDue = false;
      const all = records.get();
      if (!all) return;
      if (live && find(live.proposalId)?.phase !== 'handed') {
        controller.discard(live.proposalId);
        live = null;
      }
      all.proposals = all.proposals.filter(({ phase }) => phase === 'handed' || phase === 'closed');
      for (const record of all.proposals) Object.assign(record, { reported: true, isOrphan: true });
      void records.save();
      onChange();
    },
  };
}
