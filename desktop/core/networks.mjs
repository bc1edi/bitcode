// Only a network that a backend has proven gets an environment; any other name is unknown.
const TEST = new Set(['testnet', 'testnet4', 'signet', 'mutinynet', 'signetcustom', 'regtest', 'liquidtestnet', 'liquidregtest', 'elementsregtest', 'simnet']);
const PROD = new Set(['mainnet', 'liquidv1', 'bitcoin']);
export const classify = network => TEST.has(network) ? 'test' : PROD.has(network) ? 'production' : 'unknown';
