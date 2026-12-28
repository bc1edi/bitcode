// The RGB wallet tool set shared by the CLI's rgb profile and the desktop app:
// only the configured RGB node's MCP tools, every state change on the node
// behind the payment gate (with send_asset preparing proposals only), exact
// display balances, and sends whose recipient, precision, base units and asset
// are checked by bitcode code rather than trusted from the model or kaleido-mcp.
import { isMutating } from "../runtime.mjs";
import { prepareProposal } from "../finance/engine.mjs";
import { createRgbRail } from "../finance/rails/rgb.mjs";
import { proposalText } from "../finance/review.mjs";
import { createRgbFormatter, describeRgbSend, formatUnits, parseRgbInvoice, prepareRgbSend } from "./format.mjs";
import { isRecognised, readComparisons } from "./tokens.mjs";
import { readToken, readVerifications } from "./wallet.mjs";

export const rgbServer = config => config?.rgb?.mcpServer || "kaleido";
export const rgbNodeUrl = config => config?.mcp?.[rgbServer(config)]?.env?.RLN_NODE_URL || null;

// Reads that report holdings. An RGB transfer only settles after both nodes
// refresh, so without it a finished send still shows the sender's whole
// allocation as unspendable and the receiver's as missing.
const HOLDINGS = /(list_assets|get_asset_balance|get_balances|list_transfers)$/;
const ASSET_LIST = /list_assets$/;

function assetIdsIn(listing) {
  let data;
  try { data = JSON.parse(listing); } catch { return []; }
  const assets = Array.isArray(data) ? data : Object.values(data || {}).filter(Array.isArray).flat();
  return assets.map(asset => asset?.asset_id).filter(id => typeof id === "string");
}
const isRgbSendTool = tool => /(?:^|_)(?:rln|wdk)_send_asset$/.test(tool.name) || (!/liquid_send_asset$/.test(tool.name) && /send_asset$/.test(tool.name));
const isRgbListTransfersTool = tool => /(?:^|_)(?:rln|wdk)_list_transfers$/.test(tool.name);

async function listTransfersFallback(nodeUrl, assetId, assetMeta, fetchImpl) {
  const res = await fetchImpl(`${nodeUrl.replace(/\/$/, "")}/listtransfers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ asset_filter: { type: "Id", value: assetId } }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const transfers = (data?.transfers ?? []).map(tr => {
    const raw = tr.requested_assignment?.value ?? tr.assignments?.[0]?.value ?? null;
    const display = raw != null && assetMeta && Number.isSafeInteger(assetMeta.precision)
      ? (() => {
          const val = formatUnits(raw, assetMeta.precision);
          return val != null ? `${val} ${assetMeta.unit}` : null;
        })()
      : null;
    return {
      idx: tr.idx,
      kind: tr.kind,
      status: tr.status,
      amount_raw: raw,
      ...(display ? { amount_display: display } : {}),
      assignments_raw: (tr.assignments ?? []).map(a => a?.value).filter(v => v !== undefined),
      txid: tr.txid ?? null,
      recipient_id: tr.recipient_id ?? null,
      created_at: tr.created_at,
      updated_at: tr.updated_at,
    };
  });
  return JSON.stringify(transfers, null, 2);
}

export function rgbTools(tools, config = {}, { root = process.cwd(), getNetworkInfo, fetchImpl = globalThis.fetch, onProposal, comparisons = readComparisons } = {}) {
  const server = rgbServer(config);
  const nodeUrl = rgbNodeUrl(config);
  const verifications = new Map();
  const format = createRgbFormatter({ verifications });
  const own = tools.filter(tool => tool.mcpServer === server);
  const refresh = own.find(tool => /refresh_transfers$/.test(tool.name));
  const rail = createRgbRail({ mcpImpl: { tools: own, getNetworkInfo }, fetchImpl });
  async function lookUpVerifications(listing) {
    const found = await readVerifications(nodeUrl, assetIdsIn(listing), { compared: comparisons(), fetchImpl });
    for (const [assetId, verification] of found) verifications.set(assetId, verification);
  }
  const knownMeta = () => (format.knownAssetIds().size ? format.assetsMap() : null);

  return own.map(tool => {
    if (isRgbSendTool(tool)) {
      return {
        ...tool,
        mutating: true,
        effect: "local-write",
        financial: false,
        description: "Prepare an RGB asset transfer proposal (test networks only). Validates the asset, converts display units to exact integer base units from the node's precision, and reserves spendable balance under the spending policy, but sends nothing: a human reviews and executes it with `bitcode finance execute <id>` or the Desktop confirmation card.",
        prepare: args => prepareRgbSend(args, knownMeta()),
        preview: args => {
          const prepared = prepareRgbSend(args, knownMeta()), asset = format.asset(prepared.asset_id);
          return { amount: prepared.amount, unit: isRecognised(prepared.asset_id) ? asset?.ticker || null : null, assetId: prepared.asset_id, recipientId: prepared.recipient_id, endpoints: prepared.transport_endpoints || [] };
        },
        readback: args => {
          try { const prepared = prepareRgbSend(args, knownMeta()); return describeRgbSend(prepared, format.asset(prepared.asset_id)); }
          catch (err) { return `Will be refused: ${err.message}`; }
        },
        run: async args => {
          const prepared = prepareRgbSend(args, knownMeta());
          const proposal = await prepareProposal(rail, config, {
            assetId: prepared.asset_id,
            invoice: Object.values(args || {}).find(value => parseRgbInvoice(value)),
            recipientId: prepared.recipient_id,
            transportEndpoints: prepared.transport_endpoints,
            amount: prepared.amount,
            baseAmount: prepared.base_amount ?? prepared.baseAmount ?? prepared.raw_units ?? prepared.rawUnits,
          }, { root, origin: "agent" });
          onProposal?.(proposal);
          return proposalText(proposal, await readToken(nodeUrl, proposal, { compared: comparisons(), fetchImpl }));
        },
      };
    }
    return {
      ...tool,
      ...(isMutating(tool) ? { financial: true } : {}),
      run: async (args, options) => {
        if (refresh && HOLDINGS.test(tool.name)) await refresh.run({}, options).catch(() => {});
        let out = await tool.run(args, options);
        // kaleido-mcp still calls rln.listTransfers({ asset_id }) while rgb-lightning-node 0.10
        // and kaleido-sdk expect { asset_filter: { type: 'Id', value: asset_id } }.
        if (isRgbListTransfersTool(tool) && nodeUrl && fetchImpl && args?.asset_id && typeof out === "string" && out.startsWith("ERROR:") && /reading 'type'|InvalidRequest/i.test(out)) {
          try { out = await listTransfersFallback(nodeUrl, args.asset_id, format.asset(args.asset_id), fetchImpl); } catch { /* keep original error */ }
        }
        if (ASSET_LIST.test(tool.name)) await lookUpVerifications(out);
        return format(out, args);
      },
    };
  });
}
