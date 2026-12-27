import { settle } from '../controller.ts';
import { parseDestination } from '../destination.ts';
import type { WalletEngine } from '../types.ts';
import { isTokenId } from './sharedState.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const KEPT_MS = 30 * DAY_MS;
const MAX_LIFE_MS = 600_000;
const MAX_PAYMENTS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const AMOUNT = /^[1-9][0-9]{0,19}$/;
const MAX_AMOUNT = { btc: 2_100_000_000_000_000n, token: 18_446_744_073_709_551_615n };
/** Control, zero-width and direction characters can make a text of the agent read as something else. */
const UNSAFE = /[\x00-\x1f\x7f-\x9f\u{61c}\u{200b}-\u{200f}\u{2028}-\u{202e}\u{2060}-\u{2069}\u{feff}]/gu;

/** The codes of OutcomeRequest in tests/fixtures/mobile/wallet-propose/schema.json. */
export const FAILURE_CODES = [
  'PROPOSAL_CHANGED', 'DESTINATION_INVALID', 'WRONG_NETWORK', 'ASSET_UNKNOWN', 'ASSET_MISMATCH', 'AMOUNT_INVALID', 'AMOUNT_TOO_SMALL',
  'INSUFFICIENT_FUNDS', 'INSUFFICIENT_SATS', 'FEE_TOO_HIGH', 'REQUEST_EXPIRED', 'SERVER_UNREACHABLE', 'WALLET_UNAVAILABLE', 'INTERRUPTED', 'OTHER',
] as const;

export type FailureCode = (typeof FAILURE_CODES)[number];

export type ProposalOutcome = { state: 'sent' | 'rejected' | 'expired' | 'uncertain' } | { state: 'failed'; code: FailureCode };

/** What the user approves, and what may never change under the same id. */
export type ProposedPayment = { chatId: string; assetId: string; amount: string; destination: string; reason: string };

/**
 * `open`: nothing done. `signing`: the user pressed Confirm. `handed`: the wallet has it, so this id is never signed
 * again. `closed`: it has an outcome, or the computer withdrew it.
 */
export type ProposalPhase = 'open' | 'signing' | 'handed' | 'closed';

export type ProposalRecord = {
  proposalId: string;
  chatName: string;
  payment: ProposedPayment;
  phase: ProposalPhase;
  outcome: ProposalOutcome | null;
  /** The computer has the outcome, or can no longer take it. */
  reported: boolean;
  /** Its computer was removed: nobody can be told how it ended. */
  isOrphan: boolean;
  txid: string | null;
  handedAt: number | null;
  /** Of the last change, by the clock of the phone. */
  at: number;
};

export type PaymentRecord = { txid: string; assetId: string; amount: string; destination: string; at: number };

export type WalletRecords = { proposals: ProposalRecord[]; payments: PaymentRecord[] };

export type ReceivedProposal = { proposalId: string; chatName: string; payment: ProposedPayment; state: 'open' | 'signing'; expiresInMs: number };

export type ParsedProposal = { ok: true; proposal: ReceivedProposal } | { ok: false; proposalId: string | null; code: FailureCode };

const clean = (text: string, length: number): string => text.replace(UNSAFE, '').slice(0, length);

function paymentProblem(assetId: unknown, amount: unknown, destination: unknown): FailureCode | null {
  if (assetId !== 'btc' && (typeof assetId !== 'string' || !isTokenId(assetId))) return 'ASSET_UNKNOWN';
  if (typeof amount !== 'string' || !AMOUNT.test(amount) || BigInt(amount) > MAX_AMOUNT[assetId === 'btc' ? 'btc' : 'token']) return 'AMOUNT_INVALID';
  if (typeof destination !== 'string' || !/^[!-~]{14,2048}$/.test(destination)) return 'DESTINATION_INVALID';
  // A BIP21 link can carry a second amount.
  if (/^bitcoin:/i.test(destination)) return 'DESTINATION_INVALID';
  const parsed = parseDestination(destination);
  if (!parsed.ok) return parsed.code;
  return (parsed.kind === 'bitcoin') === (assetId === 'btc') ? null : 'DESTINATION_INVALID';
}

/** Unknown fields are ignored: the phone decides fee, ticker and verification by itself. */
export function parseProposal(value: unknown): ParsedProposal {
  const { proposalId, chatId, chatName, assetId, amount, destination, reason, state, expiresInMs } = (value ?? {}) as Record<string, unknown>;
  if (typeof proposalId !== 'string' || !UUID.test(proposalId)) return { ok: false, proposalId: null, code: 'OTHER' };
  const problem = paymentProblem(assetId, amount, destination);
  if (problem) return { ok: false, proposalId, code: problem };
  const isReadable = typeof chatId === 'string' && typeof chatName === 'string' && typeof reason === 'string' && clean(reason, 280).trim() !== ''
    && (state === 'open' || state === 'signing')
    && typeof expiresInMs === 'number' && Number.isInteger(expiresInMs) && expiresInMs >= 0 && expiresInMs <= MAX_LIFE_MS;
  if (!isReadable) return { ok: false, proposalId, code: 'OTHER' };
  const payment = { chatId, assetId, amount, destination, reason: clean(reason, 280) } as ProposedPayment;
  return { ok: true, proposal: { proposalId, chatName: clean(chatName, 80), payment, state, expiresInMs } };
}

/** The name of a chat can change. The payment cannot. */
export function isSamePayment(a: ProposedPayment, b: ProposedPayment): boolean {
  return a.chatId === b.chatId && a.assetId === b.assetId && a.amount === b.amount && a.destination === b.destination && a.reason === b.reason;
}

export function sameDestination(a: string, b: string): boolean {
  const normal = (text: string) => {
    const parsed = parseDestination(text);
    return parsed.ok ? (parsed.kind === 'bitcoin' ? parsed.address : parsed.invoice) : text.trim();
  };
  return normal(a) === normal(b);
}

/** A payment dated in the future comes from a moved clock, and still counts. */
export const isRecent = ({ at }: PaymentRecord, now: number): boolean => now - at < DAY_MS;

function kept({ proposals, payments }: WalletRecords, now: number): WalletRecords {
  return {
    proposals: proposals.filter(({ phase, outcome, reported, at }) => phase !== 'closed' || !reported || outcome?.state === 'uncertain' || now - at < KEPT_MS),
    payments: payments.slice(-MAX_PAYMENTS),
  };
}

const EMPTY: WalletRecords = { proposals: [], payments: [] };

/** The notes about proposals and payments. They live beside the wallet, so removing the computer leaves them. */
export function createRecords(engine: WalletEngine, now: () => number) {
  let value: WalletRecords | null = null;
  let tail: Promise<unknown> = Promise.resolve();
  let generation = 0;

  return {
    /** Null until they have been read: without them nothing may be signed. */
    get: (): WalletRecords | null => value,

    async load(): Promise<boolean> {
      const expected = ++generation;
      value = null;
      const read = await settle(() => engine.readRecords());
      if (!read.ok || expected !== generation) return false;
      try {
        const saved = read.value === null ? EMPTY : (JSON.parse(read.value) as WalletRecords);
        value = { proposals: [...saved.proposals], payments: [...saved.payments] };
      } catch {
        // The computer does not let a proposal that was once in signing start again, so nothing can be paid twice.
        value = { proposals: [], payments: [] };
      }
      return true;
    },

    forget(): void {
      generation += 1;
      value = null;
    },

    /** False when the notes on the phone are still the old ones. */
    save(): Promise<boolean> {
      if (!value) return Promise.resolve(false);
      value = kept(value, now());
      const text = JSON.stringify(value);
      const result = tail.then(() => settle(() => engine.writeRecords(text)));
      tail = result;
      return result.then(({ ok }) => ok);
    },
  };
}

export type WalletRecordStore = ReturnType<typeof createRecords>;
