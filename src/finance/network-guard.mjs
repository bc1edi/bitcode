const testNetworks = new Set(["testnet", "testnet4", "signet", "regtest", "simnet"]);

export function assertTestNetwork(network, expected = undefined) {
  if (!testNetworks.has(network) || (expected !== undefined && network !== expected)) {
    throw new Error("Payment requires a matching test network; mainnet and unknown networks are refused");
  }
}

// Query the same Esplora that will receive the transaction, not a separate RPC node.
const genesis = new Map([
  ["testnet", "000000000933ea01ad0ee984209779baaec3ced90fa3f408719526f8d77f4943"],
  ["testnet4", "00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043"],
  ["signet", "00000008819873e925422c1ff0f99f7cc9bbb232af63a077a480a3633bee1ef6"],
]);

export async function verifyEsplora(api, network) {
  const hash = await api.blockHashByHeight(0);
  if (!genesis.has(network) || hash.trim() !== genesis.get(network)) {
    throw new Error("Esplora genesis does not match the configured test network");
  }
}
