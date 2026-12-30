import { openReserve } from '../wallet/controller.ts';
import type { ProposalView } from '../wallet/share/proposals.ts';
import type { AssetBalance, Movement, WalletStatus } from '../wallet/types.ts';

/** What the phone shows on its own, from data it already has: no model and no request to the network. */
export type PhoneAlert = 'proposal' | 'reserve';

export type PhoneAlertSettings = {
  paused: boolean;
  proposals: boolean;
  reserve: boolean;
  /** Closed by the user. It ends when the wallet has a reserve again. */
  isReserveDismissed: boolean;
};

const DEFAULT_SETTINGS: PhoneAlertSettings = { paused: false, proposals: true, reserve: true, isReserveDismissed: false };

/** Settings saved by an earlier version have no alerts. */
export const phoneAlertSettings = (saved?: Partial<PhoneAlertSettings>): PhoneAlertSettings => ({ ...DEFAULT_SETTINGS, ...saved });

export type WalletFacts = {
  status: Pick<WalletStatus, 'phase' | 'assetsMissing'> | null;
  balances: AssetBalance[];
  movements: Movement[];
};

/**
 * Whether no sats are set aside for assets. The engine gives their sum and not the number of outputs,
 * so one output left cannot be told from two. Null when the wallet does not say, or holds nothing to set aside.
 */
export function isReserveMissing({ status, balances, movements }: WalletFacts): boolean | null {
  const bitcoin = balances.find(({ asset }) => asset.id === 'btc');
  if (status?.phase !== 'ready' || status.assetsMissing || !bitcoin) return null;
  if (bitcoin.reserved !== '0' || openReserve({ movements })) return false;
  return balances.some(({ spendable, incoming }) => spendable !== '0' || incoming !== '0') ? true : null;
}

type PhoneFacts = { settings: PhoneAlertSettings; proposal: Pick<ProposalView, 'step'> | null; wallet: WalletFacts };

/** The alerts to show, the ones that expire first. */
export function phoneAlerts({ settings, proposal, wallet }: PhoneFacts): PhoneAlert[] {
  if (settings.paused) return [];
  const hasProposal = settings.proposals && proposal !== null && proposal.step !== 'closed';
  const needsReserve = settings.reserve && !settings.isReserveDismissed && isReserveMissing(wallet) === true;
  return [...(hasProposal ? (['proposal'] as const) : []), ...(needsReserve ? (['reserve'] as const) : [])];
}
