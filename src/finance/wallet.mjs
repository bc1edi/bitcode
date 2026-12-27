// @ts-check
// The wallet inside the RGB node, read for the terminal and the finance agent.
import { formatUnits } from "../rgb/format.mjs";
import { tokenCheck, tokenUnit } from "../rgb/token-text.mjs";
import { readComparisons } from "../rgb/tokens.mjs";
import { rgbNodeUrl } from "../rgb/tools.mjs";
import { readNodeWallet, readToken } from "../rgb/wallet.mjs";
import { financeStatus } from "./engine.mjs";
import { TEST_NETWORKS, probeRlnNetwork } from "./rails/rgb.mjs";
import { sendReview } from "./review.mjs";

const isBitcoin = assetId => assetId === "btc";
/** An exact amount with its unit. @param {string} units @param {{ assetId: string, precision: number }} asset */
export const describeAmount = (units, { assetId, precision }) => `${formatUnits(units, precision)} ${isBitcoin(assetId) ? "BTC" : tokenUnit(assetId)}`;

/** An asset as the agent reads it: the figures, exact display amounts and how the token was checked. @param {any} asset */
export const describeAsset = asset => ({
  ...asset,
  ...(isBitcoin(asset.assetId) ? {} : { check: tokenCheck(asset) }),
  display: { spendable: describeAmount(asset.spendable, asset), incoming: describeAmount(asset.incoming, asset), reserved: describeAmount(asset.reserved, asset) },
});

/**
 * Balances and movements in the shape of docs/plans/desktop-wallet-contract.md, with exact display amounts.
 * @param {any} config
 * @param {{ root?: string, fetchImpl?: typeof fetch, now?: () => number }} [options]
 */
export async function readFinanceWallet(config, { root = process.cwd(), fetchImpl = fetch, now = Date.now } = {}) {
  const nodeUrl = rgbNodeUrl(config);
  if (!nodeUrl) throw new Error("no RGB node configured: RLN_NODE_URL is not set for the RGB MCP server");
  const { network } = await probeRlnNetwork(nodeUrl, fetchImpl);
  if (!TEST_NETWORKS.has(network)) throw new Error(`the RGB node at ${nodeUrl} is not on a test network`);
  const { assets, movements, errors } = await readNodeWallet(nodeUrl, {
    compared: readComparisons(), readSends: () => financeStatus({ root }).proposals, fetchImpl, now,
  });
  return {
    at: now(), network, nodeUrl, assets: assets.map(describeAsset),
    movements: movements.map(movement => ({ ...movement, display: describeAmount(movement.amount, movement) })), errors,
  };
}

/** The token of an RGB payment, or null for the other rails. @param {any} config @param {any} proposal @param {{ fetchImpl?: typeof fetch }} [options] */
export const readReviewedToken = async (config, proposal, { fetchImpl = fetch } = {}) =>
  proposal.rail === "rgb" ? readToken(rgbNodeUrl(config), proposal, { compared: readComparisons(), fetchImpl }) : null;

/** A prepared payment with the figures of the Wallet review and what is known about its token. */
export async function withReview(config, proposal, options) {
  const token = await readReviewedToken(config, proposal, options);
  return token ? { ...proposal, review: sendReview(proposal), token: { ...token, check: tokenCheck(token) } } : proposal;
}
