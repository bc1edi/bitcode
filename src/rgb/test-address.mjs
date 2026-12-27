// @ts-check
import { Address, OutScript, TEST_NETWORK } from "@scure/btc-signer";

const REGTEST_NETWORK = { ...TEST_NETWORK, bech32: "bcrt" };
/** @type {Record<string, typeof TEST_NETWORK>} */
const PARAMS = {
  testnet: TEST_NETWORK, testnet4: TEST_NETWORK, signet: TEST_NETWORK, signetcustom: TEST_NETWORK, mutinynet: TEST_NETWORK,
  regtest: REGTEST_NETWORK,
};
const OUTPUT_OVERHEAD_VBYTES = 9;
const isWitnessProgram = script => script.length >= 4 && script.length <= 42 && (script[0] === 0 || (script[0] >= 0x51 && script[0] <= 0x60)) && script[1] === script.length - 2;

/**
 * Checks a bitcoin address against a test network. The dust limit follows the
 * default relay policy: three times the size of the output plus its input.
 * @param {unknown} text @param {string} network
 */
export function parseTestAddress(text, network) {
  const params = PARAMS[network];
  if (!params) throw new Error(`bitcoin addresses are not accepted on ${network}`);
  let address;
  let script;
  try {
    const decoded = Address(params).decode(String(text).trim());
    address = Address(params).encode(decoded);
    script = OutScript.encode(decoded);
  } catch { throw new Error(`this is not a bitcoin address of the ${network} test network`); }
  const outputVbytes = OUTPUT_OVERHEAD_VBYTES + script.length;
  return { address, outputVbytes, dustSats: 3 * (outputVbytes + (isWitnessProgram(script) ? 67 : 148)) };
}
