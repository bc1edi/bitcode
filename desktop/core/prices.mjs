// EUR price of bitcoin, with the validation rules of mobile/src/wallet/prices.ts.
export const PRICE_URL = 'https://mempool.space/api/v1/prices';

const MAX_EUR = 1_000_000_000;

function readPrice(body, now) {
  const { EUR, time } = typeof body === 'object' && body !== null ? body : {};
  if (typeof EUR !== 'number' || !(EUR >= 0.01 && EUR <= MAX_EUR)) return null;
  if (typeof time !== 'number' || !Number.isSafeInteger(time) || time <= 0) return null;
  return { eurCentsPerBitcoin: String(Math.round(EUR * 100)), at: Math.min(time * 1000, now) };
}

export function createPriceReader({ fetchImpl = fetch, enabled, now = Date.now, timeoutMs = 8000, staleAfterMs = 600_000, minIntervalMs = 300_000 }) {
  let last = null, pending = null, failed = false, requestedAt = null;

  async function request() {
    const abort = new AbortController();
    let timer;
    // The race also covers a fetch or a body that ignores the abort signal.
    const expired = new Promise((_, reject) => {
      timer = setTimeout(() => { abort.abort(); reject(new Error('timeout')); }, timeoutMs);
    });
    try {
      const body = await Promise.race([
        fetchImpl(PRICE_URL, { method: 'GET', credentials: 'omit', signal: abort.signal }).then(response => (response.ok ? response.json() : null)),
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
    async read() {
      if (enabled() && (pending || requestedAt === null || now() - requestedAt >= minIntervalMs)) {
        if (!pending) {
          requestedAt = now();
          pending = request().finally(() => { pending = null; });
        }
        await pending;
      }
      if (!enabled()) {
        last = null;
        requestedAt = null;
        return null;
      }
      return last && { ...last, stale: failed || now() - last.at > staleAfterMs };
    },
  };
}
