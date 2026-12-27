// @ts-check
// Every signet shares the same block 0. Block 1 is signed with the challenge of
// one network, so its hash tells them apart.
const NETWORK_BY_FIRST_BLOCK = new Map([
  ["00000086d6b2636cb2a392d45edc4ec544a10024d30141c9adf4bfd9de533b53", "signet"],
  ["000002855893a0a9b24eaffc5efc770558a326fee4fc10c9da22fc19cd2954f9", "mutinynet"],
]);

export const CUSTOM_SIGNET = "signetcustom";
export const SIGNET_NETWORKS = Object.freeze(["signet", "mutinynet", CUSTOM_SIGNET]);

/** @param {unknown} answer the hash a signet backend gives for height 1 */
export function signetByFirstBlock(answer) {
  const hash = String(answer).trim();
  if (!/^[0-9a-f]{64}$/.test(hash)) return "unknown";
  return NETWORK_BY_FIRST_BLOCK.get(hash) || CUSTOM_SIGNET;
}

/**
 * Settings and proposals written before the signets had separate names say
 * "signet" for any of them.
 * @param {string} recorded @param {string} proven
 */
export const isSameNetwork = (recorded, proven) => recorded === proven || (recorded === "signet" && SIGNET_NETWORKS.includes(proven));
