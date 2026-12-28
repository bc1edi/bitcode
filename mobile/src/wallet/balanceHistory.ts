/**
 * Reconstructs confirmed balance history backwards from the current balance using BigInt.
 * Returns null whenever data is incomplete, unverified, inconsistent, or has fewer than two points.
 */
import { imitationKey, verificationOf } from './tokens.ts';
import type { AssetBalance, Movement, MovementState, TokenVerification } from './types.ts';

export type HistoryPoint = {
  /** Epoch milliseconds. */
  time: number;
  /** Exact balance in whole base units (sats or smallest token unit). Never a float. */
  value: bigint;
};

export type HistoryOptions = {
  error?: string | null;
  verifiedTokens?: TokenVerification[];
  assetsMissing?: boolean;
};

const WHOLE_UNITS = /^\d+$/;
const KNOWN_STATES = new Set<MovementState>(['pending', 'confirmed', 'failed', 'uncertain']);

function parseUnits(value: unknown): bigint | null {
  if (typeof value !== 'string' || !WHOLE_UNITS.test(value)) return null;
  return BigInt(value);
}

function btcDelta(movement: Movement): bigint | null {
  const units = parseUnits(movement.amount);
  if (units === null) return null;
  const isBitcoin = movement.asset.id === 'btc';

  // A reserve moves sats inside the wallet: only its network fee leaves the balance.
  if (movement.kind === 'reserve') {
    if (!isBitcoin || movement.direction !== 'out') return null;
    const fee = parseUnits(movement.feeSats);
    return fee === null ? null : -fee;
  }
  if (movement.kind !== 'payment') return null;

  if (isBitcoin) {
    if (movement.direction === 'in') return units;
    if (movement.direction !== 'out') return null;
    const fee = parseUnits(movement.feeSats);
    return fee === null ? null : -(units + fee);
  }

  // Outgoing token movements absorb the BTC transaction and keep its network fee.
  if (movement.direction === 'out') {
    const fee = parseUnits(movement.feeSats);
    return fee === null ? null : -fee;
  }
  // Incoming token transfers may carry BTC delivery sats that Movement does not report.
  return null;
}

function tokenDelta(movement: Movement): bigint | null {
  if (movement.kind !== 'payment') return null;
  const units = parseUnits(movement.amount);
  if (units === null) return null;
  if (movement.direction === 'in') return units;
  if (movement.direction === 'out') return -units;
  return null;
}

/** Points ordered oldest first, with `value` as an exact BigInt in base units. */
export function confirmedAssetHistory(
  balance: AssetBalance | null | undefined,
  movements: readonly Movement[] | null | undefined,
  options: HistoryOptions = {},
): HistoryPoint[] | null {
  if (!balance?.asset || options.error || !Array.isArray(movements)) return null;
  const { asset } = balance;
  const isBitcoin = asset.id === 'btc' && asset.source === 'bitcoin';
  if ((asset.id === 'btc') !== (asset.source === 'bitcoin')) return null;

  if (!isBitcoin) {
    if (options.assetsMissing) return null;
    if (!verificationOf(asset, options.verifiedTokens ?? [])) return null;
    if (imitationKey(asset) !== null) return null;
  }

  const spendable = parseUnits(balance.spendable);
  const reserved = parseUnits(balance.reserved);
  if (spendable === null || reserved === null) return null;
  const current = spendable + reserved;

  const deltaByTime = new Map<number, bigint>();
  for (const movement of movements) {
    if (!movement?.asset || !KNOWN_STATES.has(movement.state)) return null;
    if (movement.kind !== 'payment' && movement.kind !== 'reserve') return null;
    const isSameAsset = movement.asset.id === asset.id;
    if (!isBitcoin && !isSameAsset) continue;
    if (movement.state === 'failed') continue;

    if (movement.state !== 'confirmed') {
      if (isBitcoin) {
        if (isSameAsset || movement.kind === 'reserve') return null;
        if (movement.direction === 'out' && (movement.state !== 'pending' || movement.txid !== null)) return null;
      } else {
        // Outgoing or uncertain token transfers may already lock or change spendable balance.
        if (movement.state === 'uncertain' || (movement.direction === 'out' && movement.txid !== null)) return null;
      }
      continue;
    }

    if (!Number.isFinite(movement.at) || movement.at <= 0) return null;
    const delta = isBitcoin ? btcDelta(movement) : tokenDelta(movement);
    if (delta === null) return null;
    deltaByTime.set(movement.at, (deltaByTime.get(movement.at) ?? 0n) + delta);
  }

  const times = [...deltaByTime.keys()].sort((a, b) => b - a);
  if (times.length < 2) return null;

  let running = current;
  const points: HistoryPoint[] = [];
  for (const time of times) {
    points.push({ time, value: running });
    running -= deltaByTime.get(time)!;
    if (running < 0n) return null;
  }
  return points.reverse();
}
