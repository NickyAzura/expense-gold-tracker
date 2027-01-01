// Tests for coins, their prices and how they sync in index.html, and for the coin part of proxy/worker.js.
// Run with:  node tests/crypto.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('index.html');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, coinSummary, coinYear } = new Function(`${html.slice(begin, end)}\nreturn { normalize, merge, coinSummary, coinYear };`)();

let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const T = 1_800_000_000_000;
const buy = extra => ({ id: 'p1', date: '2027-01-01', cost: 100, coin: 'HBAR', coinId: 'hedera-hashgraph', qty: 500, createdAt: T, updatedAt: T, ...extra });
const coin = extra => ({ coin: 'hedera-hashgraph', symbol: 'HBAR', name: 'Hedera', createdAt: T, updatedAt: T, ...extra });
const price = extra => ({ coin: 'hedera-hashgraph', date: '2027-01-01', myr: 0.18, updatedAt: T, ...extra });
const both = (a, b) => [merge(a, b), merge(b, a)];

// Run the worker with a pretend CoinGecko and cache.
function worker(answers) {
  const calls = [], store = new Map();
  const caches = { default: { match: async k => store.get(k.url || k)?.clone(), put: async (k, v) => { store.set(k.url || k, v); } } };
  const fetch = async (url, o) => { calls.push({ url, key: o.headers['x-cg-demo-api-key'], ...(url.includes('coingecko') && !o.headers['User-Agent'] ? { noAgent: true } : {}) }); const [status, body] = answers(url); return new Response(JSON.stringify(body), { status }); };
  const code = new Function('fetch', 'globalThis', `${read('proxy/worker.js').replace('export default', 'return')}`)(fetch, { caches });
  const ask = async (query, { origin = 'https://nickyazura.github.io', env = { COINGECKO_KEY: 'SECRET' } } = {}) => {
    const res = await code.fetch(new Request(`https://proxy.test/${query}`, { headers: origin ? { Origin: origin } : {} }), env, { waitUntil() {} });
    return { status: res.status, text: await res.text() };
  };
  return { ask, calls };
}

(async () => {
  await t('quantity, average cost, value, gain and percent', () => {
    const exact = { pricedQty: 0.3, estimate: false };
    assert.deepStrictEqual(coinSummary([{ qty: 0.1, cost: 10 }, { qty: 0.2, cost: 50 }], 300), { qty: 0.3, cost: 60, average: 200, value: 90, gain: 30, percent: 50, ...exact });
    const noPrice = coinSummary([{ qty: 2, cost: 60 }], null);
    assert.deepStrictEqual([noPrice.average, noPrice.value, noPrice.gain, noPrice.percent], [30, null, null, null]);
    assert.strictEqual(coinSummary([{ qty: 2, cost: 60 }], 15).percent, -50);
    assert.strictEqual(coinSummary([], 15).average, null);
  });
  await t('without a cost there is a value but no gain; a part without a cost is left out of the gain', () => {
    const none = coinSummary([{ qty: 4, cost: null }], 10);
    assert.deepStrictEqual([none.qty, none.value, none.cost, none.average, none.gain, none.percent], [4, 40, null, null, null, null]);
    const some = coinSummary([{ qty: 4, cost: null }, { qty: 1, cost: 8, estimate: true }], 10);
    assert.deepStrictEqual([some.qty, some.pricedQty, some.value, some.cost, some.average, some.gain, some.percent, some.estimate], [5, 1, 50, 8, 8, 2, 25, true]);
  });
  await t('the cost can be missing only with a coin and quantity, and Estimate needs a cost', () => {
    const s = normalize({ crypto: [buy({ cost: null, estimate: true }), buy({ id: 'a', estimate: true }), buy({ id: 'b', cost: null, qty: null }), buy({ id: 'c', cost: 0 }), { id: 'd', date: '2026-01-01', coin: 'BTC' }] });
    assert.deepStrictEqual(s.crypto.map(x => [x.id, x.cost, x.estimate]), [['p1', null, false], ['a', 100, true]]);
  });
  await t('adding, skipping and marking a price syncs, and an older version cannot undo it', () => {
    const none = normalize({ crypto: [buy({ cost: null })] }), priced = normalize({ crypto: [buy({ estimate: true, updatedAt: T + 1 })] }), skipped = normalize({ crypto: [buy({ cost: null, updatedAt: T + 2 })] });
    for (const m of both(none, priced)) assert.deepStrictEqual([m.crypto[0].cost, m.crypto[0].estimate], [100, true]);
    for (const m of both(priced, skipped)) assert.deepStrictEqual([m.crypto[0].cost, m.crypto[0].estimate], [null, false]);
    for (const m of both(none, normalize({}))) assert.strictEqual(m.crypto.length, 1);   // older versions leave it out
    for (const m of both(priced, normalize({ crypto: [buy({ updatedAt: T + 1 })] }))) assert.strictEqual(m.crypto[0].estimate, true);
  });
  const lots = [{ date: '2025-06-01', qty: 10, cost: 100 }, { date: '2026-12-31', qty: 5, cost: 80 }, { date: '2027-01-01', qty: 5, cost: 150 }];
  const saved = [{ date: '2027-08-01', myr: 30 }, { date: '2025-12-30', myr: 12 }, { date: '2026-12-31', myr: 20 }];
  await t('each year starts with the holdings from the end of the year before', () => {
    const years = [2025, 2026, 2027, 2028].map(y => coinYear(lots, saved, y));
    assert.deepStrictEqual(years.map(y => [y.start.qty, y.end.qty, y.end.cost]), [[0, 10, 100], [10, 15, 180], [15, 20, 330], [20, 20, 330]]);
    for (let i = 1; i < years.length; i++) assert.deepStrictEqual(years[i].start, years[i - 1].end);
  });
  await t('the change is what was bought plus the price change', () => {
    const [a, b, c, d] = [2025, 2026, 2027, 2028].map(y => coinYear(lots, saved, y));
    assert.deepStrictEqual([a, b, c, d].map(y => [y.paid, y.priceChange, y.change]), [[100, 20, 120], [80, 100, 180], [150, 150, 300], [0, 0, 0]]);
    for (const y of [a, b, c, d]) assert.strictEqual(y.change, (y.end.value || 0) - (y.start.value || 0));
  });
  await t('a purchase without a cost counts at its value, not as a price change', () => {
    const y = coinYear([...lots, { date: '2027-02-01', qty: 2, cost: null }], saved, 2027);
    assert.deepStrictEqual([y.paid, y.uncosted, y.priceChange, y.change], [150, 60, 150, 360]);
  });
  await t('without a year-end price, January is used, or else only purchases count', () => {
    const jan = coinYear(lots, [{ date: '2027-01-02', myr: 20 }], 2027);
    assert.deepStrictEqual([jan.start.value, jan.missing, jan.priceChange], [300, false, -50]);
    const late = coinYear(lots, [{ date: '2027-03-02', myr: 20 }], 2027);
    assert.deepStrictEqual([late.start.value, late.missing, late.priceChange, late.change], [null, true, null, 150]);
    assert.deepStrictEqual([coinYear(lots, [], 2026).change, coinYear(lots, [], 2026).end.qty], [80, 15]);
  });
  await t('older purchases load without a coin or quantity', () => {
    const s = normalize({ crypto: [{ id: 'o', date: '2026-01-01', cost: 50, coin: 'BTC', updatedAt: T }, buy({ id: 'q', qty: -1 }), buy({ id: 'r', coinId: '../x' })] });
    assert.deepStrictEqual(s.crypto.map(x => [x.coin, x.coinId, x.qty]), [['BTC', '', null], ['HBAR', '', null], ['HBAR', '', null]]);
    assert.deepStrictEqual([s.coins, s.coinPrices], [[], []]);
  });
  await t('one price per coin and day, and none for coins that are gone', () => {
    const s = normalize({ coins: [coin()], coinPrices: [price(), price({ myr: 0.2, updatedAt: T + 5 }), price({ myr: 0.1, updatedAt: T + 1 }), price({ date: '2026-12-31' }), price({ coin: 'ethereum' }), price({ date: '2026-12-30', myr: 0 })] });
    assert.deepStrictEqual(s.coinPrices.map(x => [x.date, x.myr]), [['2027-01-01', 0.2], ['2026-12-31', 0.18]]);
  });
  await t('coins, purchases and prices sync, and a removed coin stays removed', () => {
    const a = normalize({ coins: [coin()], crypto: [buy()], coinPrices: [price()] });
    const b = normalize({ coins: [coin({ coin: 'ethereum', symbol: 'ETH', name: 'Ethereum' }), coin()], coinPrices: [price({ myr: 0.2, updatedAt: T + 9 })] });
    for (const m of both(a, b)) assert.deepStrictEqual([m.coins.map(x => x.symbol).sort(), m.crypto.length, m.coinPrices.map(x => x.myr)], [['ETH', 'HBAR'], 1, [0.2]]);
    const gone = normalize({ deleted: { 'coin-hedera-hashgraph': T + 1, p1: T + 1 } });
    for (const m of both(a, gone)) assert.deepStrictEqual([m.coins, m.crypto, m.coinPrices], [[], [], []]);
    // A purchase added on another phone brings its coin back.
    for (const m of both(a, normalize({ deleted: { 'coin-hedera-hashgraph': T + 1 } }))) assert.deepStrictEqual([m.coins.map(x => x.symbol), m.crypto.length], [['HBAR'], 1]);
  });
  await t('coin and quantity survive a copy from an older version, but not a newer change', () => {
    const a = normalize({ crypto: [buy()] });
    for (const m of both(a, normalize({ crypto: [buy({ coinId: undefined, qty: undefined })] }))) assert.deepStrictEqual([m.crypto[0].coinId, m.crypto[0].qty], ['hedera-hashgraph', 500]);
    for (const m of both(a, normalize({ crypto: [buy({ qty: 7, updatedAt: T + 1 })] }))) assert.strictEqual(m.crypto[0].qty, 7);
  });

  await t('proxy: search sends the key to CoinGecko only, and keeps the result', async () => {
    const w = worker(() => [200, { coins: [{ id: 'hedera-hashgraph', name: 'Hedera', symbol: 'HBAR', thumb: 'x' }, { id: 'a b', name: 'bad', symbol: 'B' }] }]);
    const r = await w.ask('?coin-search=HBar');
    assert.deepStrictEqual([r.status, JSON.parse(r.text)], [200, { coins: [{ id: 'hedera-hashgraph', name: 'Hedera', symbol: 'HBAR' }] }]);
    await w.ask('?coin-search=hbar');
    assert.deepStrictEqual(w.calls, [{ url: 'https://api.coingecko.com/api/v3/search?query=hbar', key: 'SECRET' }]);
    assert.ok(!r.text.includes('SECRET'));
  });
  await t('proxy: prices fetch only the coins that are not kept yet, and skip unknown ones', async () => {
    const w = worker(url => [200, Object.fromEntries(new URL(url).searchParams.get('ids').split(',').filter(x => x !== 'nope').map(x => [x, { myr: x.length }]))]);
    assert.deepStrictEqual(JSON.parse((await w.ask('?coins=ethereum,nope')).text), { prices: { ethereum: 8 } });
    assert.deepStrictEqual(JSON.parse((await w.ask('?coins=ethereum,bitcoin,bitcoin')).text), { prices: { ethereum: 8, bitcoin: 7 } });
    assert.deepStrictEqual(w.calls.map(c => new URL(c.url).searchParams.get('ids')), ['ethereum,nope', 'bitcoin']);
  });
  await t('proxy: refuses other sites and bad requests, and reports limits', async () => {
    const w = worker(() => [429, {}]);
    const status = async (...a) => (await w.ask(...a)).status;
    assert.deepStrictEqual([await status('?coins=ethereum', { origin: 'https://evil.example' }), await status('?coins=ethereum', { origin: '' }), await status('?coins='), await status('?coins=a/b'), await status(`?coins=${Array.from({ length: 51 }, (_, i) => `c${i}`)}`), await status('?coin-search=x')], [403, 403, 400, 400, 400, 400]);
    assert.strictEqual(w.calls.length, 0);
    assert.strictEqual(await status('?coins=ethereum'), 429);
  });
  await t('proxy: the gold price still works', async () => {
    const w = worker(url => [200, url.includes('gold-api') ? { price: 3577, updatedAt: '2027-01-01T00:00:00Z' } : { date: '2026-12-31', rates: { MYR: 4.18 } }]);
    const d = JSON.parse((await w.ask('')).text);
    assert.deepStrictEqual([d.xauusd, d.usdmyr, w.calls.some(c => c.key)], [3577, 4.18, false]);
  });

  console.log(failed ? `\n${failed} failed` : '\nAll passed');
  process.exit(failed ? 1 : 0);
})();
