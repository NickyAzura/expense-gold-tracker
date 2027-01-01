// Tests for bill splitting, gold price history and how both are synced in index.html.
// Run with:  node tests/gold-split.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, splitBill, averageLocked, comparePaid, goldAverages, priceIsOld } = new Function(html.slice(begin, end) + '\nreturn { normalize, merge, splitBill, averageLocked, comparePaid, goldAverages, priceIsOld };')();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const people = ['a', 'b', 'c'].map(id => ({ id, name: id.toUpperCase() }));
const bill = (items, extra) => ({ people, items, service: 0, sst: 0, sstOnService: false, ...extra });
const amounts = b => b.shares.map(p => p.amount);
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, `${x} is not ${y}`);

t('quantities, sharing and charges', () => {
  const b = splitBill(bill([{ qty: 2, price: 15, who: ['a'] }, { qty: 1, price: 70, who: ['a', 'b'] }], { service: 10, sst: 6 }));
  assert.deepStrictEqual([b.subtotal, b.service, b.sst, b.total], [100, 10, 6, 116]);
  assert.deepStrictEqual(amounts(b), [75.4, 40.6, 0]);
});
t('SST on the service charge is optional', () =>
  assert.strictEqual(splitBill(bill([{ qty: 1, price: 100, who: ['a'] }], { service: 10, sst: 6, sstOnService: true })).total, 116.6));
t('shares always add up to the total', () => {
  for (let c = 1; c <= 400; c++) {
    const b = splitBill(bill([{ qty: 1, price: c / 100, who: ['a', 'b', 'c'] }, { qty: 3, price: 1.37, who: ['b', 'c'] }], { service: 10, sst: 6 }));
    near(amounts(b).reduce((x, y) => x + y, 0), b.total);
  }
});
t('unassigned items are reported', () => assert.strictEqual(splitBill(bill([{ qty: 1, price: 5, who: [] }])).unassigned, 5));
t('a free bill is no problem', () => assert.deepStrictEqual(amounts(splitBill(bill([{ qty: 1, price: 0, who: ['a'] }]))), [0, 0, 0]));

const gold = extra => ({ id: 'g', date: '2026-12-10', weight: 10, purity: '916', type: 'bar', price: 4000, updatedAt: 10, ...extra });
const one = (...xs) => normalize({ gold: xs });
const P = (date, p999, updatedAt, manual = false) => ({ date, p999, updatedAt, manual });
const list = s => s.prices.map(x => [x.date, x.p999, x.manual]);
t('average cost is weighted by 999-equivalent grams', () => {
  const s = normalize({ gold: [gold({ id: '1', purity: '999' }), gold({ id: '2', date: '2026-12-11' }), gold({ id: '3', date: '2026-12-12' })],
    prices: [P('2026-12-10', 400, 5), P('2026-12-11', 500, 5)] });
  const a = averageLocked(s.gold, s.prices);
  assert.strictEqual(a.count, 2);
  near(a.avg999, (10 * 400 + 9.16 * 500) / 19.16);
});
t('prices locked on purchases move into the history', () => {
  const s = one(gold({ lock999: 400, lockDate: '2026-12-10' }), gold({ id: 'h', date: '2026-12-11', lock999: 410, lockDate: '2026-12-09' }));
  assert.deepStrictEqual(list(s), [['2026-12-10', 400, false]]);
  assert.ok(!('lock999' in s.gold[0]));
  assert.deepStrictEqual(list(normalize(JSON.parse(JSON.stringify(s)))), list(s));
});
t('price histories merge by date, the same way on both devices', () => {
  const a = normalize({ prices: [P('2026-12-10', 400, 5), P('2026-12-11', 450, 5, true), P('2026-12-12', 300, 5, true)] });
  const b = normalize({ prices: [P('2026-12-10', 401, 9), P('2026-12-11', 451, 9), P('2026-12-12', 310, 9, true), P('2026-12-13', 500, 9)] });
  const want = [['2026-12-10', 400, false], ['2026-12-11', 450, true], ['2026-12-12', 310, true], ['2026-12-13', 500, false]];
  assert.deepStrictEqual(list(merge(a, b)), want);
  assert.deepStrictEqual(list(merge(b, a)), want);
});
t('a removed price stays removed, and a newer one can replace it', () => {
  const old = one(gold({ lock999: 400, lockDate: '2026-12-10' }));
  const removed = normalize({ gold: old.gold, deleted: { 'price-2026-12-10': 20 } });
  const again = normalize({ gold: old.gold, deleted: { 'price-2026-12-10': 20 }, prices: [P('2026-12-10', 420, 21)] });
  for (const m of [merge(old, removed), merge(removed, old)]) assert.deepStrictEqual(list(m), []);
  for (const m of [merge(old, again), merge(again, old)]) assert.deepStrictEqual(list(m), [['2026-12-10', 420, false]]);
});
t('price paid is compared with the market at the same purity', () => {
  const c = comparePaid(gold({ price: 5038 }), 500);
  near(c.paid, 503.8); near(c.market, 458); near(c.diff, 45.8); near(c.percent, 10);
});
t('the Gold tab averages cover the first purchase until today', () => {
  const a = goldAverages([gold({ purity: '999', price: 4000 }), gold({ id: 'h', date: '2026-12-12', price: 4580 })],
    [P('2026-12-01', 1, 1), P('2026-12-10', 400, 1), P('2026-12-12', 500, 1), P('2026-12-20', 9, 1)], '2026-12-15');
  assert.deepStrictEqual([a.first, a.days, a.market], ['2026-12-10', 2, 450]);
  near(a.cost, 8580 / 19.16);
  assert.deepStrictEqual(goldAverages([], [], '2026-12-15'), { first: null, days: 0, market: null, cost: null });
});
t('splits and settings sync, and deleted splits stay deleted', () => {
  const s = { ...bill([{ name: 'Tea', qty: 1, price: 2, who: ['a', 'zz'] }], { service: 10 }), id: 's', date: '2026-12-10', paidBy: 'b', updatedAt: 10 };
  const a = normalize({ splits: [s], settings: { service: 5, sst: 8, proxy: 'https://x.workers.dev', updatedAt: 9 } });
  assert.deepStrictEqual(a.splits[0].items[0].who, ['a']);
  const m = merge(normalize({}), a);
  assert.strictEqual(m.splits.length, 1);
  assert.deepStrictEqual([m.settings.service, m.settings.sst, m.settings.proxy], [5, 8, 'https://x.workers.dev/']);
  assert.strictEqual(merge(normalize({ deleted: { s: 20 } }), a).splits.length, 0);
});
t('the built-in price address is not saved as an override, but another one is', () => {
  const proxy = v => normalize({ settings: { proxy: v, updatedAt: 9 } }).settings.proxy;
  assert.strictEqual(normalize({}).settings.proxy, '');
  assert.strictEqual(proxy('https://gold-price-proxy.nicky-azura.workers.dev'), '');
  assert.strictEqual(proxy('https://other.example/'), 'https://other.example/');
});

t('the saved price is fetched again after an hour, on a new day, or if its time is wrong', () => {
  const now = Date.parse('2027-01-01T15:39:00Z'), MIN = 60_000, old = (ago, day = '2027-01-01') => priceIsOld({ day, at: now - ago }, now, '2027-01-01');
  assert.deepStrictEqual([old(0), old(59 * MIN), old(60 * MIN), old(101 * MIN)], [false, false, true, true]);
  assert.deepStrictEqual([old(5 * MIN, '2026-12-31'), old(-5 * MIN), priceIsOld(null, now, '2027-01-01'), priceIsOld({ day: '2027-01-01' }, now, '2027-01-01')], [true, true, true, true]);
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
