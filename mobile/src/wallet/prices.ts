import type { Amount } from './types.ts';

export const PRICE_URL = 'https://mempool.space/api/v1/prices';

export type PriceQuote = {
  eurCentsPerBitcoin: Amount;
  /** When the source took this price, in epoch milliseconds. */
  at: number;
  stale: boolean;
};

type PriceResponse = { ok: boolean; json(): Promise<unknown> };
export type PriceFetch = (
  url: string,
  init: { method: 'GET'; credentials: 'omit'; signal: AbortSignal },
) => Promise<PriceResponse>;

export type PriceReaderOptions = {
  fetch: PriceFetch;
  /** Asked on every read: when the user turns prices off, nothing is requested. */
  enabled: () => boolean;
  now?: () => number;
  timeoutMs?: number;
  staleAfterMs?: number;
};

type Price = Omit<PriceQuote, 'stale'>;

const MAX_EUR = 1_000_000_000;

function readPrice(body: unknown, now: number): Price | null {
  const { EUR, time } = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  if (typeof EUR !== 'number' || !(EUR >= 0.01 && EUR <= MAX_EUR)) return null;
  if (typeof time !== 'number' || !Number.isSafeInteger(time) || time <= 0) return null;
  return { eurCentsPerBitcoin: String(Math.round(EUR * 100)), at: Math.min(time * 1000, now) };
}

export function createPriceReader({ fetch, enabled, now = Date.now, timeoutMs = 8000, staleAfterMs = 600_000 }: PriceReaderOptions) {
  let last: Price | null = null;
  let pending: Promise<void> | null = null;
  let failed = false;

  async function request(): Promise<void> {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The race also covers a fetch or a body that ignores the abort signal.
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { abort.abort(); reject(new Error('timeout')); }, timeoutMs);
    });
    try {
      const body = await Promise.race([
        fetch(PRICE_URL, { method: 'GET', credentials: 'omit', signal: abort.signal })
          .then((response) => (response.ok ? response.json() : null)),
        expired,
      ]);
      const price = readPrice(body, now());
      failed = !price;
      last = price ?? last;
    } catch {
      failed = true;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    /** Null when prices are off or none was ever read. A failed read returns the old price marked as stale. */
    async read(): Promise<PriceQuote | null> {
      if (enabled()) {
        pending ??= request().finally(() => { pending = null; });
        await pending;
      }
      if (!enabled()) {
        last = null;
        return null;
      }
      return last && { ...last, stale: failed || now() - last.at > staleAfterMs };
    },
  };
}
