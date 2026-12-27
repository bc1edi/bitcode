import { sha256 } from './sha256.ts';

export type AddressCheck = 'test' | 'other-network' | 'invalid';

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const BECH32_CONSTANT = 1;
const BECH32M_CONSTANT = 0x2bc830a3;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const TEST_VERSIONS = [0x6f, 0xc4];
const MAINNET_VERSIONS = [0x00, 0x05];

function polymod(values: number[]): number {
  let checksum = 1;
  for (const value of values) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    GENERATOR.forEach((term, i) => { if ((top >>> i) & 1) checksum ^= term; });
  }
  return checksum;
}

/** BIP173 and BIP350: version 0 is checked with bech32, every later version with bech32m. */
function segwitPrefix(address: string): string | null {
  if (address.length > 90 || (address !== address.toLowerCase() && address !== address.toUpperCase())) return null;
  const text = address.toLowerCase();
  const separator = text.lastIndexOf('1');
  const prefix = text.slice(0, separator);
  const data = [...text.slice(separator + 1)].map((character) => BECH32_CHARSET.indexOf(character));
  if (separator < 1 || data.length < 7 || data.includes(-1)) return null;
  const codes = [...prefix].map((character) => character.charCodeAt(0));
  const expanded = [...codes.map((code) => code >> 5), 0, ...codes.map((code) => code & 31)];
  const version = data[0]!;
  if (version > 16 || polymod([...expanded, ...data]) !== (version === 0 ? BECH32_CONSTANT : BECH32M_CONSTANT)) return null;
  const programBits = (data.length - 7) * 5;
  const paddingBits = programBits % 8;
  const bytes = (programBits - paddingBits) / 8;
  if (paddingBits > 4 || (data[data.length - 7]! & ((1 << paddingBits) - 1)) !== 0) return null;
  if (bytes < 2 || bytes > 40 || (version === 0 && bytes !== 20 && bytes !== 32)) return null;
  return prefix;
}

function base58Version(address: string): number | null {
  if (address.length < 26 || address.length > 35) return null;
  let number = 0n;
  for (const character of address) {
    const digit = BASE58_ALPHABET.indexOf(character);
    if (digit < 0) return null;
    number = number * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  for (; number > 0n; number >>= 8n) bytes.unshift(Number(number & 0xffn));
  for (let i = 0; address[i] === '1'; i += 1) bytes.unshift(0);
  if (bytes.length !== 25) return null;
  const checksum = sha256(sha256(Uint8Array.from(bytes.slice(0, 21))));
  return bytes.slice(21).every((byte, i) => byte === checksum[i]) ? bytes[0]! : null;
}

/** Test networks share `tb` and the legacy version bytes, so signet and testnet cannot be told apart. */
export function checkAddress(address: string): AddressCheck {
  if (/^(tb|bc|bcrt)1/i.test(address)) {
    const prefix = segwitPrefix(address);
    if (prefix === 'tb') return 'test';
    return prefix === 'bc' || prefix === 'bcrt' ? 'other-network' : 'invalid';
  }
  const version = base58Version(address);
  if (version === null) return 'invalid';
  if (TEST_VERSIONS.includes(version)) return 'test';
  return MAINNET_VERSIONS.includes(version) ? 'other-network' : 'invalid';
}
