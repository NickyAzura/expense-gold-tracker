// Tests for bill splitting, locked gold prices and how both are synced in index.html.
// Run with:  node tests/gold-split.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, splitBill, averageLocked } = new Function(html.slice(begin, end) + '\nreturn { normalize, merge, splitBill, averageLocked };')();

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
t('average cost is weighted by 999-equivalent grams', () => {
  const a = averageLocked(one(gold({ id: '1', purity: '999', lock999: 400, lockDate: '2026-12-10' }), gold({ id: '2', lock999: 500, lockDate: '2026-12-10' }), gold({ id: '3' })).gold);
  assert.strictEqual(a.count, 2);
  near(a.avg999, (10 * 400 + 9.16 * 500) / 19.16);
});
t('a price locked for another date is dropped', () => assert.strictEqual(one(gold({ lock999: 400, lockDate: '2026-12-09' })).gold[0].lock999, null));
t('a lock survives a merge with a copy without one, even a newer copy', () => {
  const locked = one(gold({ lock999: 400, lockDate: '2026-12-10' })), edited = one(gold({ item: 'Bar', updatedAt: 20 }));
  for (const m of [merge(locked, edited), merge(edited, locked)]) assert.deepStrictEqual([m.gold[0].lock999, m.gold[0].item], [400, 'Bar']);
  const moved = one(gold({ date: '2026-12-11', updatedAt: 20 }));
  assert.strictEqual(merge(locked, moved).gold[0].lock999, null);
});
t('two devices that locked different prices agree', () => {
  const x = one(gold({ lock999: 400, lockDate: '2026-12-10' })), y = one(gold({ lock999: 401, lockDate: '2026-12-10' }));
  assert.strictEqual(merge(x, y).gold[0].lock999, merge(y, x).gold[0].lock999);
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

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
