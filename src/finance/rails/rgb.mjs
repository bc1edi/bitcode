// @ts-check
import { guardDestination, parseTrustedDestinations } from "../../security/url-guard.mjs";
import { mcpConnect, mcpResult } from "../../mcp.mjs";
import { formatUnits, parseRgbInvoiceDetails, parseUnits } from "../../rgb/format.mjs";
import { FEE_RATE, decodeInvoice, deliverySatsFor, listNodeOutgoing, listNodeTransfers, listNodeUnspents, neverStarted, parseFeeRate, readNodeKey, recipientKeysOf, requestedUnits, rlnRequest, sendRgbBody } from "../../rgb/node-api.mjs";
import { maxSendFeeSats } from "../../rgb/send-fee.mjs";
import { tokenUnit } from "../../rgb/token-text.mjs";
import { cleanTicker } from "../../rgb/tokens.mjs";
import { isSameNetwork } from "../../bitcoin/signet.mjs";
import { REQUEST_USED } from "../refusals.mjs";
import { ACTIVE_STATES, railOf } from "../store.mjs";
import { NotListedError, isClosedUnlisted, isTaken, notExecuted } from "../engine.mjs";

const RLN_NETWORKS = {
  Bitcoin: "mainnet",
  Testnet: "testnet",
  Testnet4: "testnet4",
  Signet: "signet",
  SignetCustom: "signetcustom",
  Regtest: "regtest",
  bitcoin: "mainnet",
  mainnet: "mainnet",
  testnet: "testnet",
  testnet4: "testnet4",
  signet: "signet",
  signetcustom: "signetcustom",
  regtest: "regtest",
};
export const TEST_NETWORKS = new Set(["testnet", "testnet4", "signet", "signetcustom", "regtest"]);
/** @type {Record<string, Set<string>>} */
const INVOICE_PREFIXES = {
  signet: new Set(["sbc"]),
  signetcustom: new Set(["sbc"]),
  testnet: new Set(["tb"]),
  testnet4: new Set(["tb", "tb4"]),
  regtest: new Set(["bcrt"]),
};
const SETTLED_ELSEWHERE = new Set(["rejected", "failed"]);
const ASSET_ID_RE = /^rgb:[A-Za-z0-9_~-]+$/;
const RECIPIENT_RE = /^([a-z0-9]+):(utxob|wvout):[A-Za-z0-9_~-]+$/;
const ENDPOINT_RE = /^(?:rpcs?|https?):\/\/[^\s]+$/;

const serverName = config => config?.rgb?.mcpServer || "kaleido";

/** @param {unknown} raw */
export function normalizeRgbNetwork(raw) {
  const key = String(raw || "").trim();
  return RLN_NETWORKS[key] || RLN_NETWORKS[key.toLowerCase()] || "unknown";
}

/** @param {string} nodeUrl @param {typeof fetch} [fetchImpl] */
export async function probeRlnNetwork(nodeUrl, fetchImpl = fetch) {
  /** @type {Response} */
  let res;
  /** @type {any} */
  let body;
  try {
    res = await fetchImpl(new URL("/networkinfo", nodeUrl), { signal: AbortSignal.timeout(10_000) });
    body = await res.json().catch(() => ({}));
  } catch (err) {
    throw new Error(`RGB node at ${nodeUrl} is unreachable: ${err.message}`);
  }
  if (!res.ok) {
    const detail = body?.error || `HTTP ${res.status}`;
    throw new Error(`RGB node at ${nodeUrl} is not ready: ${detail}`);
  }
  return { reported: body?.network, network: normalizeRgbNetwork(body?.network), height: body?.height ?? null };
}

function normalizeAssets(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") return [...(raw.nia || []), ...(raw.uda || []), ...(raw.cfa || [])];
  return [];
}

function normalizeTransfers(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object" && Array.isArray(raw.transfers)) return raw.transfers;
  return [];
}

function parseToolPayload(raw, label) {
  if (typeof raw !== "string") return raw;
  if (raw.startsWith("ERROR:")) throw new Error(raw.slice(6).trim() || `${label} failed`);
  try { return JSON.parse(raw); }
  catch { throw new Error(`RGB MCP tool ${label} returned invalid JSON`); }
}

/** @param {string} suffix @param {string} [server] */
export const missingToolMessage = (suffix, server = "kaleido") =>
  `RGB MCP server "${server}" does not expose rln_${suffix}; if mcp.${server}.allowedTools is set in the bitcode config, add "rln_${suffix}" to it`;

/** @param {any[]} tools @param {string} suffix */
export function findRgbTool(tools, suffix) {
  const re = new RegExp(`(?:^|_)(?:rln|wdk)_${suffix}$`);
  const fallback = new RegExp(`(?:^|_)${suffix}$`);
  return tools.find(t => re.test(t.name))
    || tools.find(t => fallback.test(t.name) && !(suffix === "send_asset" && /liquid_send_asset$/.test(t.name)))
    || null;
}

/**
 * @param {(suffix: string, args?: any, required?: boolean) => Promise<any>} call
 * @param {{ getNetworkInfo?: (() => Promise<any>) | null, isDisplayUnits?: () => boolean }} [options]
 */
function buildMcpAdapter(call, { getNetworkInfo = null, isDisplayUnits = () => false } = {}) {
  return {
    get sendAssetIsDisplayUnits() { return isDisplayUnits(); },
    getNetworkInfo,
    getNodeInfo: () => call("get_node_info", {}, false),
    listAssets: () => call("list_assets", {}, true).then(normalizeAssets),
    getBalances: () => call("get_balances", { skip_sync: true }, true),
    sendAsset: args => call("send_asset", args, true),
    refreshTransfers: args => call("refresh_transfers", args || { skip_sync: false }, false),
    listTransfers: args => call("list_transfers", args, true).then(normalizeTransfers),
  };
}

const isDisplayAmountTool = tool => /display\s+units/i.test(String(tool?.parameters?.properties?.amount?.description || tool?.inputSchema?.properties?.amount?.description || ""));

/** @param {any[]} tools @param {{ getNetworkInfo?: (() => Promise<any>) | null, server?: string }} [options] */
function wrapToolList(tools, { getNetworkInfo = null, server } = {}) {
  const sendTool = findRgbTool(tools, "send_asset");
  return buildMcpAdapter(async (suffix, args = {}, required = true) => {
    const tool = findRgbTool(tools, suffix);
    if (!tool) {
      if (!required) return null;
      throw new Error(missingToolMessage(suffix, server));
    }
    return parseToolPayload(await tool.run(args, {}), tool.name);
  }, {
    getNetworkInfo: getNetworkInfo || (findRgbTool(tools, "get_network_info") ? () => {
      const tool = findRgbTool(tools, "get_network_info");
      return tool.run({}, {}).then(r => parseToolPayload(r, tool.name));
    } : null),
    isDisplayUnits: () => isDisplayAmountTool(sendTool),
  });
}

function wrapMcpClient(getClient, { allowedTools = null, getNetworkInfo = null, defaultDisplayUnits = false, server = undefined } = {}) {
  let toolsMeta = null;
  const ensure = async () => {
    const client = await getClient();
    if (!toolsMeta) {
      const info = typeof client.initialize === "function" ? await client.initialize() : null;
      const listed = (!info || info.capabilities?.tools) && typeof client.listTools === "function" ? await client.listTools() : [];
      toolsMeta = allowedTools ? listed.filter(d => allowedTools.includes(d.name)) : listed;
    }
    return { client, list: toolsMeta };
  };
  return buildMcpAdapter(async (suffix, args = {}, required = true) => {
    const { client, list } = await ensure();
    const def = findRgbTool(list, suffix);
    if (!def && (allowedTools || list.length)) {
      if (!required) return null;
      throw new Error(missingToolMessage(suffix, server));
    }
    const name = def?.name || `rln_${suffix}`;
    return parseToolPayload(mcpResult(await client.callTool(name, args)), name);
  }, {
    getNetworkInfo,
    isDisplayUnits: () => {
      const def = toolsMeta ? findRgbTool(toolsMeta, "send_asset") : null;
      return def ? isDisplayAmountTool(def) : defaultDisplayUnits;
    },
  });
}

function wrapMcpMethods(impl, server) {
  if (typeof impl.callTool === "function") {
    return wrapMcpClient(() => impl, { getNetworkInfo: impl.getNetworkInfo || impl.get_network_info || null, server });
  }
  const map = {
    get_node_info: impl.getNodeInfo || impl.get_node_info,
    list_assets: impl.listAssets || impl.list_assets,
    get_balances: impl.getBalances || impl.get_balances,
    send_asset: impl.sendAsset || impl.send_asset,
    refresh_transfers: impl.refreshTransfers || impl.refresh_transfers,
    list_transfers: impl.listTransfers || impl.list_transfers,
  };
  if (typeof map.list_assets !== "function" || typeof map.send_asset !== "function" || typeof map.list_transfers !== "function") {
    throw new Error("invalid RGB MCP adapter: listAssets, sendAsset and listTransfers are required");
  }
  const netInfoFn = impl.getNetworkInfo || impl.get_network_info || impl.networkInfo;
  return buildMcpAdapter(async (suffix, args = {}) => {
    const fn = map[suffix];
    if (typeof fn !== "function") return null;
    return parseToolPayload(await fn.call(impl, args), suffix);
  }, {
    getNetworkInfo: typeof netInfoFn === "function" ? () => netInfoFn.call(impl) : null,
    isDisplayUnits: () => !!impl.sendAssetIsDisplayUnits,
  });
}

function createConfigMcpClient(server, name) {
  let conn = null;
  return wrapMcpClient(() => (conn ||= mcpConnect(server)), { allowedTools: server.allowedTools || null, defaultDisplayUnits: true, server: name });
}

function resolveTransportEndpoints(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error("transportEndpoints must be an array of strings");
  return value.map(v => { if (typeof v !== "string" || !ENDPOINT_RE.test(v.trim())) throw new Error(`invalid RGB transport endpoint: ${v}`); return v.trim(); });
}

// Trust only exact endpoints from user config, never invoice-supplied endpoints.
async function checkEndpoints(ctx, endpoints) {
  const warnings = [];
  for (const endpoint of resolveTransportEndpoints(endpoints)) {
    const target = endpoint.replace(/^rpc(s?):/, "http$1:");
    const trusted = Array.isArray(ctx.allowedEndpoints) && ctx.allowedEndpoints.includes(endpoint) ? parseTrustedDestinations([new URL(target).origin]) : [];
    if (!(await guardDestination(target, { trusted, approve: () => true })).trusted) warnings.push(`Review unlisted external RGB transport endpoint: ${endpoint}`);
  }
  return warnings;
}

/** Everything the node holds in BTC, for the minimum reserve; maxSendFeeSats checks the colored part that a transfer can spend. */
async function readSpendableSats(ctx) {
  const onchain = (await ctx.mcp.getBalances())?.btc_onchain;
  const { vanilla_spendable_sats: vanilla = 0, colored_spendable_sats: colored = 0 } = onchain ?? {};
  const total = Number(vanilla) + Number(colored);
  if (!onchain || !Number.isSafeInteger(total) || total < 0) throw new Error("the RGB node did not report its BTC balance, so the fee and the minimum reserve cannot be checked");
  return total;
}

/** Reads the balance last, so it is never older than the list of sent transactions. */
async function readBalance(ctx) {
  const outgoing = ctx.nodeRequest ? await listNodeOutgoing(ctx.nodeRequest).catch(() => []) : [];
  const deducted = new Set(outgoing.map(({ txid }) => txid));
  return { balanceSats: await readSpendableSats(ctx), isDeducted: sent => deducted.has(sent.txid) };
}

async function readFeeLimitSats(ctx, { assetId, baseUnits, amountSats, feeRate = FEE_RATE }) {
  if (!ctx.nodeRequest) throw new Error("the maximum network fee cannot be worked out without the RGB node API; set RLN_NODE_URL");
  const unspents = await listNodeUnspents(ctx.nodeRequest);
  return maxSendFeeSats({ unspents, assetId, baseUnits, deliverySats: amountSats, feeRate });
}

/** Null when the node cannot tell, so the approved maximum keeps counting. */
async function readFeePaidSats(ctx, txid) {
  if (!ctx.nodeRequest || !txid) return null;
  const outgoing = await listNodeOutgoing(ctx.nodeRequest).catch(() => []);
  const fee = outgoing.find(transaction => transaction.txid === txid)?.fee;
  return Number.isSafeInteger(fee) && fee > 0 ? fee : null;
}

const readTransfers = (ctx, assetId) => ctx.nodeRequest ? listNodeTransfers(ctx.nodeRequest, assetId) : ctx.mcp.listTransfers({ asset_id: assetId });
const sendsTo = (transfers, recipientId) => transfers.filter(tr => tr.recipient_id === recipientId && (!tr.kind || tr.kind === "Send"));

/**
 * Transfers to the recipient that this proposal may have created. An empty
 * `earlierTransfers` proves there was none before; proposals saved by 1.3.0 do
 * not have it, so there the dates decide.
 */
function newSends(transfers, p) {
  const sends = sendsTo(transfers, p.to);
  if (p.earlierTransfers) return sends;
  if (sends.some(tr => !Number.isFinite(tr.created_at))) throw new Error("the node does not say when it created a transfer to this recipient; the outcome stays unknown");
  const startedAt = Math.floor(Date.parse(p.sendStartedAt) / 1000);
  return sends.filter(tr => tr.created_at >= startedAt);
}

const isUncertain = p => ["executing", "unknown"].includes(p.status) && !p.txid;

/**
 * The receiver's proxy accepts one transfer per request, even a failed one, and
 * its refusal arrives too late to prove that the payment did not leave.
 */
async function assertUnusedRequest(ctx, assets, recipientId) {
  const transfers = await Promise.all(assets.map(asset => readTransfers(ctx, asset.asset_id)));
  if (sendsTo(transfers.flat(), recipientId).length) throw new Error(REQUEST_USED);
}

// rgb-lightning-node 0.11 /listtransfers exposes requested_assignment.value (normalized to amount_raw).
function verifyAmount(raw, expected) {
  if (!Number.isSafeInteger(raw) && !(typeof raw === "string" && /^\d+$/.test(raw))) throw new Error("missing or invalid RGB amount_raw; outcome stays unknown");
  if (BigInt(raw) !== BigInt(expected)) throw new Error(`node reported raw units ${raw}, expected ${expected}`);
}

function matchTransfer(transfers, p, others) {
  if (p.txid) {
    const listed = transfers.filter(tr => tr.txid === p.txid && (!tr.kind || tr.kind === "Send") && (!tr.recipient_id || tr.recipient_id === p.to));
    if (listed.length > 1) throw new Error("multiple RGB transfers for this transaction; outcome stays unknown");
    if (listed.length) return listed[0];
  }
  const matches = newSends(transfers, p).filter(tr => (!p.txid || !tr.txid) && !isTaken(tr.txid, p, others));
  if (matches.length && isClosedUnlisted(p) && others.some(x => railOf(x) === "rgb" && x.to === p.to && isUncertain(x))) {
    throw new Error("a later payment to the same request is still uncertain; reconcile it first");
  }
  if (matches.length > 1) throw new Error("the node lists several transfers that match this proposal; its outcome stays unknown");
  return matches[0] ?? null;
}

/**
 * Another node cannot tell what happened to this payment. A proposal names its
 * node by public key, or by address when the node had not given one.
 */
export async function assertSentFrom(ctx, p) {
  if (p.wallet !== ctx.identity && p.wallet !== ctx.nodeUrl) throw new Error("this payment belongs to a different RGB node; connect that node to check it");
  if (ctx.mcpKey) await assertOneNode(ctx);
}

/**
 * Checks go through the MCP server and payments through the address of the
 * node, so both must reach the same one.
 */
async function assertOneNode({ mcpKey, readHttpKey, server }) {
  if (!readHttpKey) return;
  if (!mcpKey) throw new Error(`the RGB MCP server does not say which node it uses: ${missingToolMessage("get_node_info", server)}`);
  if (await readHttpKey() !== mcpKey) throw new Error("the RGB MCP server and RLN_NODE_URL reach two different RGB nodes; check the MCP configuration");
}

/** Before a send: the node is the reviewed one, whichever way it is reached. */
export async function assertPaysFrom(ctx, p) {
  if (p.wallet !== ctx.identity) throw new Error("proposal was prepared for a different RGB node");
  await assertOneNode(ctx);
}

/**
 * Every rail that spends from the RGB node opens it here, so they agree on the
 * network and on the wallet identity that ties their reserves together.
 * @param {{ mcpImpl?: any, fetchImpl?: typeof fetch }} [impls]
 */
export function createRgbContext({ mcpImpl, fetchImpl = fetch } = {}) {
  return async config => {
    const name = serverName(config);
    const server = config?.mcp?.[name];
    const nodeUrl = mcpImpl?.nodeUrl || server?.env?.RLN_NODE_URL;
    let mcp;
    let explicitNetwork = null;
    if (mcpImpl) {
      if (Array.isArray(mcpImpl)) mcp = wrapToolList(mcpImpl, { server: name });
      else if (Array.isArray(mcpImpl.tools)) {
        mcp = wrapToolList(mcpImpl.tools, { getNetworkInfo: mcpImpl.getNetworkInfo, server: name });
        if (mcpImpl.network) explicitNetwork = mcpImpl.network;
      } else {
        mcp = wrapMcpMethods(mcpImpl, name);
        if (mcpImpl.network) explicitNetwork = mcpImpl.network;
      }
    } else {
      if (!server) throw new Error(`RGB payments need mcp.${name} configured (see integrations/kaleido/README.md)`);
      if (!nodeUrl) throw new Error(`RGB payments need mcp.${name}.env.RLN_NODE_URL set to verify the node network`);
      mcp = createConfigMcpClient(server, name);
    }

    let network = "unknown";
    if (nodeUrl && !mcpImpl) {
      network = (await probeRlnNetwork(nodeUrl, fetchImpl)).network;
    } else if (mcp.getNetworkInfo) {
      const info = await mcp.getNetworkInfo();
      network = normalizeRgbNetwork(info?.network ?? info);
    } else if (explicitNetwork) {
      network = normalizeRgbNetwork(explicitNetwork);
    } else if (nodeUrl) {
      network = (await probeRlnNetwork(nodeUrl, fetchImpl)).network;
    }
    if (!TEST_NETWORKS.has(network)) throw new Error("financial execution is limited to RGB nodes on test networks");
    if (!mcpImpl && server?.env?.KALEIDO_NETWORK) {
      const configuredNet = normalizeRgbNetwork(server.env.KALEIDO_NETWORK);
      if (configuredNet !== "unknown" && !isSameNetwork(configuredNet, network)) {
        throw new Error(`RGB node reports ${network}, contradicting KALEIDO_NETWORK=${server.env.KALEIDO_NETWORK}`);
      }
    }
    const nodeInfo = await mcp.getNodeInfo();
    const identity = String(nodeInfo?.pubkey || nodeUrl || `rgb-${network}`);
    const nodeRequest = mcpImpl?.nodeRequest || (nodeUrl ? rlnRequest(nodeUrl, fetchImpl) : null);
    const readHttpKey = mcpImpl?.readNodeKey || (nodeUrl && !mcpImpl?.nodeRequest ? () => readNodeKey(nodeUrl, fetchImpl) : null);
    return { network, mcp, identity, allowedEndpoints: config?.rgb?.allowedEndpoints, mcpKey: nodeInfo?.pubkey ? String(nodeInfo.pubkey) : null, nodeUrl, nodeRequest, readHttpKey, server: name };
  };
}

/** @param {{ mcpImpl?: any, fetchImpl?: typeof fetch }} [impls] @returns {import("../engine.mjs").RailAdapter} */
export function createRgbRail(impls = {}) {
  return {
    rail: "rgb",
    context: createRgbContext(impls),

    intent(input) {
      if (!input || typeof input !== "object") throw new Error("RGB transfer input object required");
      const assetId = String(input.assetId ?? input.asset_id ?? "").trim();
      if (!ASSET_ID_RE.test(assetId)) throw new Error("valid RGB assetId (rgb:...) is required");

      const invoiceArg = typeof input.invoice === "string" && input.invoice.trim() ? input.invoice.trim() : null;
      const recipientArg = typeof (input.recipientId ?? input.recipient_id) === "string" && (input.recipientId ?? input.recipient_id).trim()
        ? (input.recipientId ?? input.recipient_id).trim() : null;
      const parsed = parseRgbInvoiceDetails(invoiceArg || recipientArg);

      let recipientId;
      let invoice = null;
      let recipientPrefix;
      let transportEndpoints;
      let expiresAt = null;
      if (parsed) {
        if (invoiceArg && recipientArg && RECIPIENT_RE.test(recipientArg) && recipientArg !== parsed.recipient_id) {
          throw new Error("recipientId does not match the RGB invoice");
        }
        if (parsed.prefix === "bc") throw new Error("mainnet RGB invoices (bc:) are not allowed; use a test network invoice");
        if (parsed.contract_id && parsed.contract_id !== assetId) throw new Error(`RGB invoice is for asset ${parsed.contract_id}, not ${assetId}`);
        recipientId = parsed.recipient_id;
        invoice = parsed.invoice;
        recipientPrefix = parsed.prefix;
        expiresAt = parsed.expires_at;
        const explicitEndpoints = resolveTransportEndpoints(input.transportEndpoints ?? input.transport_endpoints);
        const invoiceEndpoints = resolveTransportEndpoints(parsed.transport_endpoints);
        if (invoiceEndpoints.length && explicitEndpoints.length && (invoiceEndpoints.length !== explicitEndpoints.length || invoiceEndpoints.some((v, i) => v !== explicitEndpoints[i]))) throw new Error("explicit RGB transport endpoints do not match the invoice");
        transportEndpoints = invoiceEndpoints.length ? invoiceEndpoints : explicitEndpoints;
      } else if (recipientArg) {
        const match = recipientArg.match(RECIPIENT_RE);
        if (!match) throw new Error("pass a full RGB invoice (rgb:...) or its recipientId");
        const [, prefix] = match;
        if (prefix === "bc") throw new Error("mainnet RGB recipients (bc:) are not allowed; use a test network recipient");
        recipientId = recipientArg;
        recipientPrefix = prefix;
        transportEndpoints = resolveTransportEndpoints(input.transportEndpoints ?? input.transport_endpoints);
      } else {
        throw new Error("RGB invoice or recipientId is required");
      }

      let precision = null;
      if (input.precision != null && input.precision !== "") {
        precision = Number(input.precision);
        if (!Number.isSafeInteger(precision) || precision < 0 || precision > 18) {
          throw new Error("precision must be an integer between 0 and 18");
        }
      }

      const rawBaseAmount = input.baseAmount ?? input.rawUnits ?? input.baseUnits ?? null;
      const rawAmount = input.amount ?? input.displayAmount ?? null;
      if (rawBaseAmount != null) {
        parseUnits({ rawUnits: rawBaseAmount }, precision ?? 0);
      } else {
        if (rawAmount == null || rawAmount === "") throw new Error("RGB transfer amount is required");
        if (precision != null) parseUnits(rawAmount, precision);
        else parseUnits(rawAmount, 18, { maxUnits: null });
      }

      return {
        assetId,
        invoice,
        recipientId,
        recipientPrefix,
        transportEndpoints,
        amount: rawBaseAmount == null ? rawAmount : null,
        baseAmount: rawBaseAmount,
        precision,
        expiresAt,
        amountSats: deliverySatsFor(recipientId),
        feeRate: parseFeeRate(input.feeRate),
      };
    },

    async prepare(ctx, intent) {
      const reviewWarnings = await checkEndpoints(ctx, intent.transportEndpoints);
      const prefixes = INVOICE_PREFIXES[ctx.network];
      if (!prefixes || !prefixes.has(intent.recipientPrefix)) {
        throw new Error(`RGB recipient prefix "${intent.recipientPrefix}:" does not match node network ${ctx.network}`);
      }
      await ctx.mcp.refreshTransfers({ skip_sync: false }).catch(() => {});
      const assets = await ctx.mcp.listAssets();
      const asset = assets.find(a => a.asset_id === intent.assetId);
      if (!asset) throw new Error(`asset ${intent.assetId} is not held by this node`);
      await assertUnusedRequest(ctx, assets, intent.recipientId);
      const precision = asset.precision;
      if (!Number.isSafeInteger(precision) || precision < 0 || precision > 18) {
        throw new Error(`node reported invalid precision for ${intent.assetId}`);
      }
      if (intent.precision != null && intent.precision !== precision) {
        throw new Error(`precision mismatch for ${intent.assetId}: node reports ${precision}, intent specified ${intent.precision}`);
      }

      const units = intent.baseAmount != null
        ? parseUnits({ rawUnits: intent.baseAmount }, precision)
        : parseUnits(intent.amount, precision);
      const displayAmount = formatUnits(units, precision);
      if (displayAmount == null) throw new Error("failed to format RGB display amount");
      if (ctx.mcp.sendAssetIsDisplayUnits) {
        const roundTripped = BigInt(Math.round(Number(displayAmount) * (10 ** precision)));
        if (roundTripped !== units) {
          throw new Error("amount precision cannot be transmitted losslessly through kaleido-mcp display units");
        }
      }

      const ticker = cleanTicker(asset.ticker) || cleanTicker(asset.name) || null;
      const spendable = BigInt(asset.balance?.spendable ?? 0);
      if (spendable < units) {
        throw new Error(`insufficient spendable ${ticker || asset.asset_id} balance (have ${formatUnits(spendable, precision) || spendable}, need ${displayAmount})`);
      }

      const decoded = ctx.nodeRequest ? await decodeInvoice(ctx.nodeRequest, intent) : null;
      const recipientKeys = recipientKeysOf(decoded, intent.recipientId);
      const requested = requestedUnits(decoded);
      if (requested != null && requested !== units) {
        const message = `the request asks for exactly ${formatUnits(requested, precision)} ${tokenUnit(asset.asset_id)}, not ${displayAmount}`;
        throw Object.assign(new Error(message), { code: "REQUEST_AMOUNT", details: { amount: String(requested) } });
      }
      if (intent.amountSats && !recipientKeys) {
        throw new Error("this invoice needs a sender on rgb-lightning-node 0.11 or later; upgrade the node or ask the receiver for a blinded (utxob) invoice");
      }
      if (recipientKeys) sendRgbBody({ recipientKeys, transportEndpoints: intent.transportEndpoints });

      const baseUnits = Number(units);
      const feeLimitSats = await readFeeLimitSats(ctx, { assetId: asset.asset_id, baseUnits, amountSats: intent.amountSats, feeRate: intent.feeRate });

      return {
        wallet: ctx.identity,
        assetId: asset.asset_id,
        ticker,
        precision,
        displayAmount,
        baseUnits,
        spendableBaseUnits: spendable.toString(),
        amountSats: intent.amountSats,
        feeRate: intent.feeRate,
        feeLimitSats,
        ...await readBalance(ctx),
        to: intent.recipientId,
        earlierTransfers: [],
        transportEndpoints: intent.transportEndpoints,
        ...(reviewWarnings.length ? { reviewWarnings } : {}),
        ...(recipientKeys ? { recipientKeys } : {}),
        ...(intent.expiresAt ? { expiresAt: intent.expiresAt } : {}),
      };
    },

    conflicts(proposal, proposals) {
      const dup = proposals.some(p => railOf(p) === "rgb" && p.to === proposal.to && !SETTLED_ELSEWHERE.has(p.status));
      if (dup) return REQUEST_USED;
      const reserved = proposals
        .filter(p => ACTIVE_STATES.has(p.status) && railOf(p) === "rgb" && p.wallet === proposal.wallet && p.assetId === proposal.assetId)
        .reduce((sum, p) => sum + BigInt(p.baseUnits), 0n);
      if (reserved + BigInt(proposal.baseUnits) > BigInt(proposal.spendableBaseUnits)) {
        return "asset spendable balance is already reserved by another proposal";
      }
      return null;
    },

    async live(ctx, p) {
      await assertPaysFrom(ctx, p);
      await checkEndpoints(ctx, p.transportEndpoints);
      const assets = await ctx.mcp.listAssets();
      const asset = assets.find(a => a.asset_id === p.assetId);
      if (!asset) throw new Error(`asset ${p.assetId} is no longer listed by the RGB node`);
      if (asset.precision !== p.precision) throw new Error(`asset precision changed for ${p.assetId}`);
      const spendable = BigInt(asset.balance?.spendable ?? 0);
      if (spendable < BigInt(p.baseUnits)) throw new Error("insufficient live spendable RGB balance");
      if (!(await readFeeLimitSats(ctx, p) <= p.feeLimitSats)) throw new Error("the network fee may now exceed the approved maximum; prepare the payment again");
      if (p.earlierTransfers && newSends(await readTransfers(ctx, p.assetId), p).length) {
        throw new Error("the node made another transfer to this request after this payment was prepared; prepare it again");
      }
      return readBalance(ctx);
    },

    reference: p => p.txid || (p.sendStartedAt ? p.to : null),

    async execute(ctx, p, record) {
      let directSend = null;
      try {
        directSend = p.recipientKeys ? sendRgbBody(p) : null;
        record({ sendStartedAt: new Date().toISOString() }, "sending");
      } catch (err) { throw notExecuted(err); }
      // kaleido-mcp 0.5.0 scales display units; prepare checks the round trip.
      const result = directSend
        ? await ctx.nodeRequest("/sendrgb", directSend).catch(err => { throw neverStarted(err) ? notExecuted(err) : err; })
        : await ctx.mcp.sendAsset({
          asset_id: p.assetId,
          recipient_id: p.to,
          amount: ctx.mcp.sendAssetIsDisplayUnits ? Number(p.displayAmount) : p.baseUnits,
          fee_rate: p.feeRate,
          ...(p.transportEndpoints?.length ? { transport_endpoints: p.transportEndpoints } : {}),
        });
      const reference = result?.txid ? { txid: String(result.txid) } : {};
      if (reference.txid) record(reference, "sent_reference");
      if (result?.amount_raw != null) verifyAmount(result.amount_raw, p.baseUnits);
      const tr = matchTransfer(await readTransfers(ctx, p.assetId), { ...p, ...reference }, []);
      verifyAmount(tr?.amount_raw, p.baseUnits);
      return { status: "submitted", ...(tr.txid ? { txid: String(tr.txid) } : reference) };
    },

    async reconcile(ctx, p, others) {
      await assertSentFrom(ctx, p);
      await ctx.mcp.refreshTransfers({ skip_sync: false }).catch(() => {});
      const tr = matchTransfer(await readTransfers(ctx, p.assetId), p, others);
      if (!tr) throw new NotListedError("the node has no RGB transfer for this proposal yet");
      verifyAmount(tr.amount_raw, p.baseUnits);
      const status = String(tr.status || "");
      const txidPatch = tr.txid ? { txid: String(tr.txid) } : {};
      if (status === "Settled") {
        const feePaidSats = await readFeePaidSats(ctx, tr.txid);
        return { status: "confirmed", ...txidPatch, ...(feePaidSats == null ? {} : { feePaidSats }) };
      }
      if (status === "Failed") return { status: "failed", failureReason: String(tr.error || tr.failure_reason || "Failed"), ...txidPatch };
      return { status: "submitted", ...txidPatch };
    },
  };
}
