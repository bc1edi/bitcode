// @ts-check
// Highest network fee of the two sends that the node offers without a preview.
//
// /sendrgb builds, signs and broadcasts in one call and has no fee cap, so the
// cap is derived from the outputs the node could spend. rgb-lib adds outputs
// that hold the asset until they cover the amount, then empty colored outputs
// one at a time until the bitcoin suffices; it never touches vanilla outputs.
// Taking the smallest outputs first gives the longest list it can reach,
// whatever order it uses.
const TX_OVERHEAD_VBYTES = 11;
const TAPROOT_INPUT_VBYTES = 58;
const OP_RETURN_COMMITMENT_VBYTES = 43;
const TAPROOT_OUTPUT_VBYTES = 43;
// Change below this amount is left to the miner instead of being created.
const TAPROOT_DUST_SATS = 330;

/** @param {number} target @param {number[]} values */
function mostNeededToReach(target, values) {
  let sum = 0;
  let count = 0;
  for (const value of [...values].sort((a, b) => a - b)) {
    if (sum >= target) break;
    sum += value;
    count++;
  }
  return count;
}

const holdsAsset = (unspent, assetId) => (unspent.rgb_allocations || []).some(allocation => allocation.asset_id === assetId);

const assetUnits = (unspent, assetId) => unspent.rgb_allocations
  .filter(allocation => allocation.asset_id === assetId)
  .reduce((sum, allocation) => sum + Number(allocation.assignment?.value ?? 0), 0);

const satsAfterInputFee = (unspent, feeRate) => unspent.utxo.btc_amount - TAPROOT_INPUT_VBYTES * feeRate;

function assertBitcoinAmounts(unspents) {
  if (unspents.some(unspent => !Number.isSafeInteger(unspent.utxo?.btc_amount))) throw new Error("the RGB node listed an output without its bitcoin amount");
}

/**
 * Highest network fee, in sats, that an RGB send can cost.
 * @param {{ unspents: any[], assetId: string, baseUnits: number, deliverySats: number, feeRate: number }} send
 */
export function maxSendFeeSats({ unspents, assetId, baseUnits, deliverySats, feeRate }) {
  const colored = unspents.filter(unspent => unspent.utxo?.colorable !== false && unspent.utxo?.exists !== false);
  assertBitcoinAmounts(colored);
  const assetOutputs = colored.filter(unspent => holdsAsset(unspent, assetId));
  const emptyOutputs = colored.filter(unspent => !unspent.rgb_allocations?.length);
  if (!assetOutputs.length) throw new Error(`the RGB node lists no bitcoin output that holds ${assetId}`);

  const spendableSats = [...assetOutputs, ...emptyOutputs].reduce((sum, unspent) => sum + Math.max(0, satsAfterInputFee(unspent, feeRate)), 0);
  const leastSatsNeeded = deliverySats + (TX_OVERHEAD_VBYTES + OP_RETURN_COMMITMENT_VBYTES + (deliverySats ? TAPROOT_OUTPUT_VBYTES : 0)) * feeRate;
  if (spendableSats < leastSatsNeeded) throw new Error("the RGB node has too few sats in the outputs reserved for assets to pay for this transfer; its other sats cannot be used");

  const outputVbytes = OP_RETURN_COMMITMENT_VBYTES + TAPROOT_OUTPUT_VBYTES + (deliverySats ? TAPROOT_OUTPUT_VBYTES : 0);
  const assetInputs = mostNeededToReach(baseUnits, assetOutputs.map(unspent => assetUnits(unspent, assetId)));
  const satsStillNeeded = deliverySats + (TX_OVERHEAD_VBYTES + outputVbytes) * feeRate - Math.min(...assetOutputs.map(unspent => satsAfterInputFee(unspent, feeRate)));
  const extraInputs = mostNeededToReach(satsStillNeeded, emptyOutputs.map(unspent => satsAfterInputFee(unspent, feeRate)));

  const vbytes = TX_OVERHEAD_VBYTES + TAPROOT_INPUT_VBYTES * (assetInputs + extraInputs) + outputVbytes;
  return Math.ceil(vbytes * feeRate) + TAPROOT_DUST_SATS;
}

/**
 * Highest network fee, in sats, that /sendbtc can cost. It spends vanilla
 * outputs only and does not say how it picks them, so this counts the longest
 * list that any choice can reach, outputs worth less than their own fee included.
 * @param {{ unspents: any[], amountSats: number, recipientVbytes: number, feeRate: number }} send
 */
export function maxBitcoinSendFeeSats({ unspents, amountSats, recipientVbytes, feeRate }) {
  const vanilla = unspents.filter(unspent => unspent.utxo?.colorable === false && unspent.utxo?.exists !== false);
  assertBitcoinAmounts(vanilla);
  const values = vanilla.map(unspent => satsAfterInputFee(unspent, feeRate));
  const worthSpending = values.filter(value => value > 0);
  const losses = values.filter(value => value <= 0);
  const changeCost = (TAPROOT_OUTPUT_VBYTES + TAPROOT_INPUT_VBYTES) * feeRate;
  const target = amountSats + (TX_OVERHEAD_VBYTES + recipientVbytes) * feeRate + changeCost - losses.reduce((sum, value) => sum + value, 0);
  const inputs = losses.length + mostNeededToReach(target, worthSpending);
  return Math.ceil((TX_OVERHEAD_VBYTES + TAPROOT_INPUT_VBYTES * inputs + recipientVbytes + TAPROOT_OUTPUT_VBYTES) * feeRate) + TAPROOT_DUST_SATS;
}
