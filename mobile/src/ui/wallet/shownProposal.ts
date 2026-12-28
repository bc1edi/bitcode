import type { ProposalView } from '../../wallet/share/proposals.ts';

/**
 * What a screen already open shows. A proposal that takes the place of another never appears under the finger of the
 * user: the old one is shown as withdrawn, or with its outcome, until the user asks for the new one.
 */
export function nextShown(shown: ProposalView | null, live: ProposalView | null): ProposalView | null {
  if (!shown || shown.proposalId === live?.proposalId) return live;
  return shown.step === 'closed' ? shown : { ...shown, step: 'closed', review: null, failure: null, outcome: null, reported: true };
}

const MINUTE_MS = 60_000;

/** Whole minutes left, never more than there are. */
export const minutesLeft = (expiresAt: number, now: number): number => Math.max(0, Math.floor((expiresAt - now) / MINUTE_MS));
