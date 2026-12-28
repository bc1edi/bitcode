// Reconstructs confirmed balance history backwards from the current balance using BigInt.
// Returns null whenever data is incomplete, unverified, inconsistent, or has fewer than two points.
import { isUnverified, kindOf } from './tokens.js';

const WHOLE_UNITS = /^\d+$/;
const KNOWN_STATES = new Set(['waiting', 'confirming', 'done', 'failed', 'uncertain']);

function parseUnits(value) {
  if (typeof value === 'bigint') return value >= 0n ? value : null;
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value === 'string' && WHOLE_UNITS.test(value)) return BigInt(value);
  return null;
}

function btcDelta(movement) {
  const { assetId, direction, amount, feeSats } = movement;
  const units = parseUnits(amount);
  if (units === null) return null;
  if (assetId === 'btc') {
    if (direction === 'in') return units;
    if (direction !== 'out') return null;
    const fee = parseUnits(feeSats);
    return fee === null ? null : -(units + fee);
  }
  // Outgoing token movements absorb the BTC transaction and keep its network fee.
  if (direction === 'out') {
    const fee = parseUnits(feeSats);
    return fee === null ? null : -fee;
  }
  // Incoming token transfers may carry BTC delivery sats that Movement does not report.
  return null;
}

// points: [{ time, value }] oldest first, with value as an exact BigInt in base units.
export function confirmedAssetHistory(asset, movements, { error = null } = {}) {
  if (!asset || error || !Array.isArray(movements)) return null;
  const kind = kindOf(asset);
  if ((kind !== 'btc' && kind !== 'usdt') || isUnverified(asset)) return null;
  const isBtc = kind === 'btc';
  const spendable = parseUnits(asset.spendable);
  const reserved = parseUnits(asset.reserved);
  if (spendable === null || reserved === null) return null;
  const current = spendable + reserved;

  const deltaByTime = new Map();
  for (const movement of movements) {
    if (!movement || !KNOWN_STATES.has(movement.state)) return null;
    const isSameAsset = movement.assetId === asset.assetId;
    if (!isBtc && !isSameAsset) continue;
    if (movement.state === 'failed') continue;
    if (movement.state !== 'done') {
      if (isBtc && (isSameAsset || (movement.direction === 'out' && (movement.state !== 'waiting' || movement.txid)))) return null;
      if (!isBtc && movement.state === 'uncertain') return null;
      continue;
    }
    if (!Number.isFinite(movement.at) || movement.at <= 0) return null;
    let delta;
    if (isBtc) delta = btcDelta(movement);
    else {
      const units = parseUnits(movement.amount);
      delta = units === null ? null : movement.direction === 'in' ? units : movement.direction === 'out' ? -units : null;
    }
    if (delta === null) return null;
    deltaByTime.set(movement.at, (deltaByTime.get(movement.at) ?? 0n) + delta);
  }

  const times = [...deltaByTime.keys()].sort((a, b) => b - a);
  if (times.length < 2) return null;
  let running = current;
  const points = [];
  for (const time of times) {
    points.push({ time, value: running });
    running -= deltaByTime.get(time);
    if (running < 0n) return null;
  }
  return points.reverse();
}
