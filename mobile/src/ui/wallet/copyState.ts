import type { CopyProblem } from '../../wallet/share/copies.ts';
import type { WalletShareState } from '../../wallet/share/share.ts';

export type CopyState = 'sending' | 'current' | 'outdated' | 'never' | 'unreachable' | Exclude<CopyProblem, 'not_stored' | null>;

/** `isAsked`: the user has just asked for a copy, so a computer that is away has to be said. */
export function copyState({ copies, computer }: Pick<WalletShareState, 'copies' | 'computer'>, isAsked: boolean): CopyState {
  const { problem, stored, sending } = copies;
  if (sending) return 'sending';
  if (problem === 'not_stored') return 'unreachable';
  if (problem) return problem;
  if (isAsked && computer !== 'ready') return 'unreachable';
  if (!stored) return 'never';
  return stored.outdated ? 'outdated' : 'current';
}
