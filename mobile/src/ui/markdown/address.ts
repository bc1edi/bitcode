/** Characters that do not show, or that change the order of the ones around them. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u{34F}\u{115F}\u{1160}\u{180B}-\u{180F}\u{3164}\u{FE00}-\u{FE0F}\u{FFA0}]/u;
const HOST = /^([\p{L}\p{N}\p{M}._-]+)(:\d{1,5})?$/u;
const ADDRESS = /^(https?):\/\/([^/?#]+)(?:[/?#]\S*)?$/i;
const MAX_HOST = 253;

/** The host as the browser asks for it, with other alphabets in Punycode; null when it is not a plain host name. */
function asciiHost(host: string) {
  const match = HOST.exec(host.normalize('NFKC').toLowerCase().replace(/\u{3002}/gu, '.'));
  if (!match || match[1]!.length > MAX_HOST) return null;
  return match[1]!.split('.').map((label) => (/[^\0-\x7f]/.test(label) ? punycode(label) : label)).join('.') + (match[2] ?? '');
}

/** Refuses other schemes, and addresses that hide the real host: a user part, escapes or invisible characters. */
export function isWebAddress(address: string) {
  const host = ADDRESS.exec(address)?.[2];
  return host !== undefined && !HIDDEN.test(address) && asciiHost(host) !== null;
}

export const hostOf = (address: string) => asciiHost(ADDRESS.exec(address)?.[2] ?? '') ?? address;

export const asciiAddress = (address: string) =>
  address.replace(/^(https?):\/\/([^/?#]+)/i, (_, scheme: string, host: string) => `${scheme.toLowerCase()}://${asciiHost(host) ?? host}`);

const BASE = 36;
const T_MAX = 26;
const digit = (value: number) => String.fromCharCode(value < 26 ? value + 97 : value + 22);

function adapt(delta: number, length: number, isFirst: boolean) {
  let value = Math.floor(delta / (isFirst ? 700 : 2));
  value += Math.floor(value / length);
  let k = 0;
  for (; value > 455; k += BASE) value = Math.floor(value / (BASE - 1));
  return k + Math.floor((BASE * value) / (value + 38));
}

/** RFC 3492, section 6.3. */
function punycode(label: string) {
  const points = Array.from(label, (character) => character.codePointAt(0)!);
  const basic = points.filter((point) => point < 128);
  let output = `xn--${String.fromCharCode(...basic)}${basic.length ? '-' : ''}`;
  let next = 128;
  let delta = 0;
  let bias = 72;
  for (let handled = basic.length; handled < points.length; next++, delta++) {
    const smallest = Math.min(...points.filter((point) => point >= next));
    delta += (smallest - next) * (handled + 1);
    next = smallest;
    for (const point of points) {
      if (point < next) delta++;
      if (point !== next) continue;
      let rest = delta;
      for (let k = BASE; ; k += BASE) {
        const limit = Math.min(T_MAX, Math.max(1, k - bias));
        if (rest < limit) break;
        output += digit(limit + ((rest - limit) % (BASE - limit)));
        rest = Math.floor((rest - limit) / (BASE - limit));
      }
      output += digit(rest);
      bias = adapt(delta, handled + 1, handled === basic.length);
      delta = 0;
      handled++;
    }
  }
  return output;
}
