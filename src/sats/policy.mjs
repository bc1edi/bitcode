const read = ["read_file", "list_dir", "list_skills", "read_skill", "todo_write", "node_status", "node_plan", "node_discover"];
export const SAT_IDS = Object.freeze(["node", "script", "hash", "merkle"]);
export const POLICIES = Object.freeze({
  node: Object.freeze([
    ...read,
    "btc_fees",
    "btc_mempool",
    "btc_tx",
    "btc_address",
    "btc_block",
    "node_address",
    "liquid_fees",
    "liquid_mempool",
    "liquid_tx",
    "liquid_address",
    "liquid_block",
    "liquid_asset",
    "ln_decode_invoice",
    "ln_info",
    "ln_balance",
    "ln_channels",
    "taproot_asset_balance",
  ]),
  script: Object.freeze([
    ...read,
    "write_file",
    "edit_file",
    "bash",
    "node_action",
    "ln_decode_invoice",
  ]),
  hash: Object.freeze([...read, "node_rpc", "node_address", "ln_decode_invoice"]),
  merkle: Object.freeze([...read, "ln_decode_invoice"]),
});
export function toolsForAgent(id, tools) {
  const allowed = Object.hasOwn(POLICIES, id) ? POLICIES[id] : null;
  return tools.filter(
    (t) => t.name !== "subagent" && (!allowed || allowed.includes(t.name)),
  );
}
