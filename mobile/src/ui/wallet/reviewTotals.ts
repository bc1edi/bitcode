import type { Amount, AssetBalance, SendReview } from '../../wallet/types.ts';

export type ReviewTotals = {
  /** Every sat that leaves the wallet, fee included. */
  satsOut: Amount;
  /** What stays of the asset that is sent. Null when the balance is unknown or no longer matches the review. */
  assetLeft: Amount | null;
};

/** The costs of a token are not taken from the free bitcoin: they come out of the reserve. */
export function reviewTotals({ asset, amount, feeSats, carrierSats }: SendReview, balances: AssetBalance[]): ReviewTotals {
  const isBitcoin = asset.id === 'btc';
  const satsOut = BigInt(feeSats) + BigInt(carrierSats) + (isBitcoin ? BigInt(amount) : 0n);
  const balance = balances.find((known) => known.asset.id === asset.id);
  const left = balance ? BigInt(balance.spendable) - (isBitcoin ? satsOut : BigInt(amount)) : -1n;
  return { satsOut: String(satsOut), assetLeft: left < 0n ? null : String(left) };
}
