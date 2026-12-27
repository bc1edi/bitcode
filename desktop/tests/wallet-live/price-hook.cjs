// Loaded before the app: the EUR price is the only answer that does not come from the test nodes.
const { fetch } = globalThis;
globalThis.fetch = async (url, options) => {
  if (new URL(String(url?.url || url)).hostname !== 'mempool.space') return fetch(url, options);
  const EUR = Number(process.env.BITCODE_SMOKE_EUR);
  if (!EUR) throw new TypeError('fetch failed');
  return new Response(JSON.stringify({ time: Math.floor(Date.now() / 1000), EUR }), { headers: { 'content-type': 'application/json' } });
};
