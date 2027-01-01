// Gold price proxy for the Expense & Gold Tracker (Cloudflare Worker).
//   GET /                  → latest XAU/USD spot price and USD→MYR rate
//   GET /?date=YYYY-MM-DD  → both for a past day (history starts in March 2024)
// Response: { date, xauusd, usdmyr, fxDate, source }
//   GET /?coin-search=hbar           → coins by name or symbol: { coins: [{ id, name, symbol }] }
//   GET /?coins=ethereum,hedera-…    → prices in RM: { prices: { ethereum: 6743.44, … } }
// Coins come from CoinGecko. Its API key is the secret COINGECKO_KEY and is never sent to the app.

const ALLOWED_ORIGINS = [/^https:\/\/nickyazura\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const TIMEOUT_MS = 8000;

const positive = n => typeof n === 'number' && Number.isFinite(n) && n > 0;

async function getJSON(url, headers = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json', ...headers } });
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

const COINGECKO = 'https://api.coingecko.com/api/v3';
const isCoin = s => /^[\w.-]{1,100}$/.test(s);
const MAX_COINS = 50;
const SEARCH_AGE = 86400, COIN_AGE = 600;   // seconds to keep search results and prices

// What `load` returns, kept in Cloudflare's cache.
async function cached(ctx, key, age, load) {
  const cache = globalThis.caches?.default, hit = await cache?.match(key);
  if (hit) return hit.json();
  const data = await load();
  if (cache) ctx.waitUntil(cache.put(key, new Response(JSON.stringify(data), { headers: { 'Cache-Control': `public, max-age=${age}` } })));
  return data;
}

async function searchCoins(query, { origin, auth, ctx }) {
  return cached(ctx, `${origin}/coin-search/${encodeURIComponent(query)}`, SEARCH_AGE, async () => {
    const d = await getJSON(`${COINGECKO}/search?query=${encodeURIComponent(query)}`, auth);
    return { coins: (d.coins || []).filter(c => isCoin(c.id)).slice(0, 15).map(c => ({ id: c.id, name: c.name, symbol: c.symbol })) };
  });
}

// Each coin is kept separately, so only the ones that aren't in the cache are fetched.
async function coinPrices(ids, { origin, auth, ctx }) {
  const cache = globalThis.caches?.default, key = id => `${origin}/coin/${encodeURIComponent(id)}`, prices = {};
  await Promise.all(ids.map(async id => { const hit = await cache?.match(key(id)); if (hit) prices[id] = await hit.json(); }));
  const missing = ids.filter(id => !(id in prices));
  if (missing.length) {
    const d = await getJSON(`${COINGECKO}/simple/price?ids=${missing.map(encodeURIComponent).join(',')}&vs_currencies=myr&precision=full`, auth);
    for (const id of missing) {
      if (!positive(d[id]?.myr)) continue;
      prices[id] = d[id].myr;
      if (cache) ctx.waitUntil(cache.put(key(id), new Response(JSON.stringify(prices[id]), { headers: { 'Cache-Control': `public, max-age=${COIN_AGE}` } })));
    }
  }
  return { prices };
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

    const query = url.searchParams.get('coin-search'), coins = url.searchParams.get('coins');
    if (query !== null || coins !== null) {
      // These use the API key's monthly allowance, so only the app's own pages may ask.
      if (!cors['Access-Control-Allow-Origin']) return reply({ error: 'Not allowed' }, 403);
      const options = { origin: url.origin, ctx, auth: { 'User-Agent': 'gold-price-proxy', ...(env?.COINGECKO_KEY ? { 'x-cg-demo-api-key': env.COINGECKO_KEY } : {}) } };   // CoinGecko refuses requests without a User-Agent
      try {
        if (query !== null) {
          const text = query.trim().toLowerCase();
          return text.length >= 2 && text.length <= 50 ? reply(await searchCoins(text, options), 200) : reply({ error: 'Type 2 to 50 letters' }, 400);
        }
        const ids = [...new Set(coins.split(','))];
        return ids.length <= MAX_COINS && ids.every(isCoin) ? reply(await coinPrices(ids, options), 200) : reply({ error: 'Unknown coins' }, 400);
      } catch (err) {
        console.warn('Coins not fetched:', err.message);
        return reply({ error: err.status === 429 ? 'Too many requests. Try again in a minute.' : 'Coin source unavailable' }, err.status === 429 ? 429 : 502);
      }
    }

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
