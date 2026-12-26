import type { Amount, AssetBalance, SendReview } from '../../wallet/types.ts';

export type ReviewTotals = {
  /** Every sat that leaves the wallet, fee included. */
  satsOut: Amount;
  /** Null when the balance is unknown or no longer matches the review. */
  assetLeft: Amount | null;
  satsLeft: Amount | null;
};

export function reviewTotals({ asset, amount, feeSats, carrierSats }: SendReview, balances: AssetBalance[]): ReviewTotals {
  const isBitcoin = asset.id === 'btc';
  const satsOut = BigInt(feeSats) + BigInt(carrierSats) + (isBitcoin ? BigInt(amount) : 0n);
  const left = (id: string, out: bigint) => {
    const balance = balances.find((known) => known.asset.id === id);
    if (!balance) return null;
    const rest = BigInt(balance.spendable) - out;
    return rest < 0n ? null : String(rest);
  };
  const satsLeft = left('btc', satsOut);
  return { satsOut: String(satsOut), satsLeft, assetLeft: isBitcoin ? satsLeft : left(asset.id, BigInt(amount)) };
}
