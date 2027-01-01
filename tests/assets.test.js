// Tests for the Total assets card's sums in index.html.
// Run with:  node tests/assets.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, assetsAt } = new Function(`${html.slice(begin, end)}\nreturn { normalize, merge, assetsAt };`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const today = '2027-01-02';
const bal = (account, month, balance) => ({ account, month, balance, updatedAt: 10 });
const gold = (date, weight, purity, tag = 'saving') => ({ id: `g-${date}`, date, weight, purity, type: 'bar', tag, price: 1, making: 0, updatedAt: 10 });
const buy = (id, date, qty, coinId = 'ethereum', coin = 'ETH') => ({ id, date, qty, coinId, coin, cost: 100, updatedAt: 10 });
const at = (raw, ym, live) => assetsAt(normalize(raw), ym, today, live);
const group = (a, type) => a.groups.find(g => g.type === type);

t('adds up every group', () => {
  const a = at({
    accounts: [['rhb', 'bank'], ['maybank', 'bank'], ['asb', 'bank'], ['tng', 'ewallet'], ['moomoo', 'investment'], ['reit', 'investment'], ['cash', 'cash']].map(([id, type]) => ({ id, name: id, type })),
    balances: [bal('rhb', '2026-12', 100.1), bal('maybank', '2026-12', 200.2), bal('asb', '2026-12', 300), bal('tng', '2026-12', 20), bal('moomoo', '2026-12', 1000), bal('reit', '2026-12', 500), bal('cash', '2026-12', 50)],
    gold: [gold('2026-11-01', 10, '999'), gold('2026-12-01', 10, '916', 'spending')], prices: [{ date: '2026-12-20', p999: 600 }],
    crypto: [buy('a', '2026-12-05', 2)], coinPrices: [{ coin: 'ethereum', date: '2026-12-30', myr: 9000, updatedAt: 10 }],
  }, '2026-12');
  assert.deepStrictEqual(a.groups.map(g => [g.type, g.total]), [['bank', 600.3], ['ewallet', 20], ['investment', 1500], ['cash', 50], ['gold', 11496], ['crypto', 18000]]);
  assert.strictEqual(a.total, 31666.3);
  assert.deepStrictEqual(a.missing, []);
});
t('an account without a balance keeps its last one, never a later one', () => {
  const raw = { balances: [bal('rhb', '2026-10', 100), bal('rhb', '2026-11', 150), bal('maybank', '2027-01', 70)] };
  const dec = group(at(raw, '2026-12'), 'bank'), jan = group(at(raw, '2027-01'), 'bank');
  assert.deepStrictEqual([dec.total, dec.entered, dec.carried, dec.missing], [150, 0, [{ name: 'RHB', month: '2026-11' }], ['Maybank', 'ASB']]);
  assert.deepStrictEqual([jan.total, jan.entered], [220, 1]);
});
t('past months use their last saved price and what was held then', () => {
  const raw = { gold: [gold('2026-11-01', 1, '999'), gold('2027-01-01', 5, '999')], prices: [{ date: '2026-11-01', p999: 500 }, { date: '2026-12-31', p999: 550 }, { date: '2027-01-01', p999: 600 }] };
  const live = { date: today, p999: 700 };
  assert.deepStrictEqual(['2026-10', '2026-11', '2026-12', '2027-01'].map(ym => group(at(raw, ym, live), 'gold').total), [null, 500, 550, 4200]);
  assert.strictEqual(group(at(raw, '2027-01'), 'gold').total, 3600);
  assert.strictEqual(group(at(raw, '2027-01', { date: '2026-12-25', p999: 1 }), 'gold').total, 3600);   // an old price on this device doesn't win
});
t('a missing price uses the month after, or is left out and named', () => {
  const raw = { accounts: [], crypto: [buy('a', '2026-10-01', 1)], coinPrices: [{ coin: 'ethereum', date: '2027-01-01', myr: 9000, updatedAt: 10 }] };
  assert.strictEqual(at(raw, '2026-12').total, 9000);
  const nov = at(raw, '2026-11');
  assert.deepStrictEqual([nov.known, nov.total, nov.missing], [false, 0, ['ETH']]);
});
t('older crypto purchases use the value entered by hand', () => {
  const old = (id, date) => ({ id, date, cost: 50, coin: 'BTC', updatedAt: 10 });
  const cryptoValue = { value: 80, date: '2027-01-01', updatedAt: 10 };
  assert.strictEqual(at({ accounts: [], crypto: [old('a', '2026-10-01')], cryptoValue }, '2027-01').total, 80);
  assert.strictEqual(at({ accounts: [], crypto: [old('a', '2026-10-01')], cryptoValue }, '2026-12').total, 80);
  assert.deepStrictEqual(at({ accounts: [], crypto: [old('a', '2026-10-01'), old('b', '2027-01-01')], cryptoValue }, '2026-12').missing, ['older purchases']);
});
t('a bank gold account is its own line at the bank price, next to gold purchases', () => {
  const raw = { accounts: [], gold: [gold('2026-11-01', 1, '999')], prices: [{ date: '2026-11-01', p999: 500 }],
    goldAccounts: [{ account: 'miga-i', grams: 2, buy: 420, sell: 400, paid: 700, at: '2027-01-02T09:30', updatedAt: 10 }] };
  const jan = at(raw, '2027-01');
  assert.deepStrictEqual([group(jan, 'gold').total, group(jan, 'goldAccount').total, jan.total], [500, 800, 1300]);
  assert.strictEqual(at(raw, '2026-12').total, 1300);   // the first price after the month
  const nov = at(raw, '2026-11');
  assert.deepStrictEqual([nov.total, nov.missing], [500, ['Maybank MIGA-i']]);
  assert.strictEqual(group(at({}, '2027-01'), 'goldAccount'), undefined);
});
t('past months keep their own bank gold price and grams', () => {
  const g = (at, grams, sell) => ({ account: 'miga-i', grams, buy: 700, sell, paid: 700, at, updatedAt: 10 });
  const s = normalize({ accounts: [], goldAccountHistory: [g('2027-01-20T09:00', 2, 400), g('2027-02-20T09:00', 3, 410), g('2027-04-20T09:00', 3, 450)] });
  assert.deepStrictEqual(['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04'].map(ym => group(assetsAt(s, ym, '2027-04-25'), 'goldAccount').total), [null, 800, 800, 1230, 1230, 1350]);
});
t('two synced devices get the same total', () => {
  const a = normalize({ balances: [bal('rhb', '2026-12', 100)] }), b = normalize({ balances: [bal('cash', '2026-12', 5)] });
  for (const m of [merge(a, b), merge(b, a)]) assert.strictEqual(assetsAt(m, '2026-12', today).total, 105);
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exitCode = failed ? 1 : 0;
