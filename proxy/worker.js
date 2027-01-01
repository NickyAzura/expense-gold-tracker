// Gold price proxy for the Expense & Gold Tracker (Cloudflare Worker).
//   GET /                  → latest XAU/USD spot price and USD→MYR rate
//   GET /?date=YYYY-MM-DD  → both for a past day (history starts in March 2024)
// Response: { date, xauusd, usdmyr, fxDate, source }. No API keys needed.

const ALLOWED_ORIGINS = [/^https:\/\/nickyazura\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const TIMEOUT_MS = 8000;

const positive = n => typeof n === 'number' && Number.isFinite(n) && n > 0;

async function getJSON(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } });
  if (!res.ok) throw Object.assign(new Error(`Price source answered ${res.status}`), { status: res.status });
  return res.json();
}

// Daily rates from the open currency-api project, on two hosts.
async function daily(date) {
  const urls = [
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/xau.min.json`,
    `https://${date}.currency-api.pages.dev/v1/currencies/xau.min.json`,
  ];
  let error;
  for (const url of urls) {
    try {
      const d = await getJSON(url);
      if (!positive(d.xau?.usd) || !positive(d.xau?.myr)) throw new Error('Unexpected price data');
      return { date: d.date, xauusd: d.xau.usd, usdmyr: d.xau.myr / d.xau.usd, fxDate: d.date, source: 'currency-api' };
    } catch (err) { error = error?.status === 404 ? error : err; }
  }
  throw error;
}

async function latest() {
  try {
    const [gold, fx] = await Promise.all([
      getJSON('https://api.gold-api.com/price/XAU'),
      getJSON('https://api.frankfurter.dev/v1/latest?base=USD&symbols=MYR'),
    ]);
    if (!positive(gold.price) || !positive(fx.rates?.MYR)) throw new Error('Unexpected price data');
    return { date: String(gold.updatedAt).slice(0, 10), xauusd: gold.price, usdmyr: fx.rates.MYR, fxDate: fx.date, source: 'gold-api.com, frankfurter.dev' };
  } catch {
    return daily('latest');
  }
}

const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const cors = { Vary: 'Origin', ...(ALLOWED_ORIGINS.some(o => o.test(origin)) ? { 'Access-Control-Allow-Origin': origin } : {}) };
    const reply = (body, status, cacheControl = 'no-store') => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json', 'Cache-Control': cacheControl, ...cors },
    });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
    if (request.method !== 'GET') return reply({ error: 'Use GET' }, 405);
    const url = new URL(request.url);
    const date = url.searchParams.get('date');
    if (date !== null && !isDate(date)) return reply({ error: 'date must be YYYY-MM-DD' }, 400);

    // Past prices don't change, so keep them for a month. The latest price is kept for an hour.
    const cacheControl = `public, max-age=${date ? 2592000 : 3600}`;
    const cache = globalThis.caches?.default;
    const key = new Request(`${url.origin}/?date=${date || 'latest'}`);
    const hit = await cache?.match(key);
    if (hit) return reply(await hit.json(), 200, cacheControl);

    try {
      const data = date ? await daily(date) : await latest();
      const stored = new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', 'Cache-Control': cacheControl } });
      if (cache) ctx.waitUntil(cache.put(key, stored));
      return reply(data, 200, cacheControl);
    } catch (err) {
      return err.status === 404 ? reply({ error: 'No price for that date' }, 404) : reply({ error: 'Price source unavailable' }, 502);
    }
  },
};
