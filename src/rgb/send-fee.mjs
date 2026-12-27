// @ts-check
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

/**
 * Highest network fee, in sats, that an RGB send can cost.
 * @param {{ unspents: any[], assetId: string, baseUnits: number, deliverySats: number, feeRate: number }} send
 */
export function maxSendFeeSats({ unspents, assetId, baseUnits, deliverySats, feeRate }) {
  const colored = unspents.filter(unspent => unspent.utxo?.colorable !== false && unspent.utxo?.exists !== false);
  if (colored.some(unspent => !Number.isSafeInteger(unspent.utxo?.btc_amount))) throw new Error("the RGB node listed an output without its bitcoin amount");
  const assetOutputs = colored.filter(unspent => holdsAsset(unspent, assetId));
  const emptyOutputs = colored.filter(unspent => !unspent.rgb_allocations?.length);
  if (!assetOutputs.length) throw new Error(`the RGB node lists no bitcoin output that holds ${assetId}`);

  const outputVbytes = OP_RETURN_COMMITMENT_VBYTES + TAPROOT_OUTPUT_VBYTES + (deliverySats ? TAPROOT_OUTPUT_VBYTES : 0);
  const satsAfterInputFee = unspent => unspent.utxo.btc_amount - TAPROOT_INPUT_VBYTES * feeRate;
  const assetInputs = mostNeededToReach(baseUnits, assetOutputs.map(unspent => assetUnits(unspent, assetId)));
  const satsStillNeeded = deliverySats + (TX_OVERHEAD_VBYTES + outputVbytes) * feeRate - Math.min(...assetOutputs.map(satsAfterInputFee));
  const extraInputs = mostNeededToReach(satsStillNeeded, emptyOutputs.map(satsAfterInputFee));

  const vbytes = TX_OVERHEAD_VBYTES + TAPROOT_INPUT_VBYTES * (assetInputs + extraInputs) + outputVbytes;
  return Math.ceil(vbytes * feeRate) + TAPROOT_DUST_SATS;
}
