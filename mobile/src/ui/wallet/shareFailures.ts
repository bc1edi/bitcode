import type { WalletTextKey } from '../../i18n/wallet.it.ts';
import type { FailureCode, ProposalOutcome } from '../../wallet/share/proposalRecords.ts';
import type { WalletErrorCode } from '../../wallet/types.ts';
import { FAILURE_TEXTS } from './failures.ts';

const isOfWallet = (code: string): code is WalletErrorCode => Object.hasOwn(FAILURE_TEXTS, code);

const SHARE_TEXTS = new Map<string, WalletTextKey>([
  ['NOT_LINKED', 'desk_offline'],
  ['DESKTOP_TOO_OLD', 'desk_updateBody'],
  ['SHARING_OFF', 'desk_proposalsNeed'],
]);

/** Why a switch did not move. */
export function shareFailure(code: string): WalletTextKey {
  if (isOfWallet(code)) return FAILURE_TEXTS[code];
  return SHARE_TEXTS.get(code) ?? 'desk_failOffline';
}

/** Why a proposal still open could not be prepared or signed. A code of the protocol means that the computer did not allow it. */
export const proposalFailure = (code: string): WalletTextKey => (isOfWallet(code) ? FAILURE_TEXTS[code] : 'prop_unanswered');

const OUTCOME_TEXTS: Partial<Record<FailureCode, WalletTextKey>> = {
  PROPOSAL_CHANGED: 'prop_changed',
  WALLET_UNAVAILABLE: 'prop_unavailable',
  INTERRUPTED: 'prop_interrupted',
  OTHER: 'prop_unusable',
};

/** Why a closed proposal was not paid. The wallet knows more than the code told to the computer. */
export function closedFailure({ code }: Extract<ProposalOutcome, { state: 'failed' }>, failure: string | null): WalletTextKey {
  if (failure !== null && failure !== 'INTERNAL' && isOfWallet(failure)) return FAILURE_TEXTS[failure];
  return OUTCOME_TEXTS[code] ?? (isOfWallet(code) ? FAILURE_TEXTS[code] : 'prop_unusable');
}
