// Tests for Maybank MIGA-i purchases, sales and prices, and how they sync in index.html.
// Run with:  node tests/miga.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, migaPrices, migaSummary, migaOversold } = new Function(`${html.slice(begin, end)}\nreturn { normalize, merge, migaPrices, migaSummary, migaOversold };`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const buy = extra => ({ id: 'b1', type: 'buy', date: '2027-01-02', grams: 2.5, price: 520, total: 1300, createdAt: 10, updatedAt: 10, ...extra });
const sale = extra => buy({ id: 's1', type: 'sell', date: '2027-01-05', grams: 1, price: 480, total: 480, ...extra });
const old = extra => ({ account: 'miga-i', grams: 2.5, buy: 505.28, sell: 472.72, paid: 1300, at: '2027-01-02T09:30', updatedAt: 10, ...extra });
const both = (a, b) => [merge(a, b), merge(b, a)];
const ids = s => s.migaTrades.map(x => x.id).sort();

t('buy and sell prices follow the live price and match the bank on the day they were set', () => {
  assert.deepStrictEqual(migaPrices(480.8), { buy: 505.28, sell: 472.72 });
  const p = migaPrices(600);
  assert.strictEqual((p.buy - p.sell).toFixed(2), '32.56');
});
t('value, paper loss, average and grams', () => {
  const m = migaSummary([buy()], 472.72);
  assert.deepStrictEqual([m.grams, m.paid, m.value, m.gain, m.average.toFixed(2)], [2.5, 1300, 1181.8, -118.2, '520.00']);
  assert.deepStrictEqual([migaSummary([buy()], null).value, migaSummary([], 400).average, migaSummary([], 400).percent], [null, null, null]);
});
t('purchases add grams and total, sales only reduce grams', () => {
  const m = migaSummary([buy(), buy({ id: 'b2', grams: 1, total: 500 }), sale()], 500);
  assert.deepStrictEqual([m.grams, m.paid, m.sold], [2.5, 1800, 1]);
});
t('selling more than was held is found, whatever the order entered', () => {
  assert.strictEqual(migaOversold([sale(), buy()]), null);
  assert.strictEqual(migaOversold([sale({ date: '2027-01-02' }), buy()]), null);
  assert.strictEqual(migaOversold([buy(), sale({ date: '2027-01-01' })]), '2027-01-01');
  assert.strictEqual(migaOversold([buy(), sale({ grams: 3.3 })]), '2027-01-05');
});
t('invalid records are left out, and saving and loading keeps the rest', () => {
  const s = normalize({ migaTrades: [null, buy({ grams: 0 }), buy({ type: 'x' }), buy({ date: 'x' }), buy({ total: 'a' }), sale()] });
  assert.deepStrictEqual(normalize(JSON.parse(JSON.stringify(s))).migaTrades, [sale()]);
  assert.deepStrictEqual(normalize({}).migaTrades, []);
});
t('sync joins entries from two devices, keeps the newest edit and deletions', () => {
  const a = normalize({ migaTrades: [buy()] });
  for (const m of both(a, normalize({ migaTrades: [sale()] }))) assert.deepStrictEqual(ids(m), ['b1', 's1']);
  for (const m of both(a, normalize({ migaTrades: [buy({ grams: 4, updatedAt: 20 })] }))) assert.strictEqual(m.migaTrades[0].grams, 4);
  for (const m of both(a, normalize({ deleted: { b1: 15 } }))) assert.deepStrictEqual(ids(m), []);
  for (const m of both(a, normalize({}))) assert.deepStrictEqual(ids(m), ['b1']);
});
t('the account typed in before becomes one starting balance', () => {
  const s = normalize({ goldAccountHistory: [old({ at: '2026-12-30T09:30', grams: 2, paid: 1000 }), old()], goldAccounts: [old()] });
  assert.deepStrictEqual(s.migaTrades.map(x => [x.id, x.type, x.date, x.grams, x.price, x.total]), [['miga-opening', 'buy', '2027-01-02', 2.5, 520, 1300]]);
  // an older device sending it again doesn't double it, undo an edit or bring it back
  const again = normalize({ goldAccounts: [old()] });
  for (const m of both(s, again)) assert.strictEqual(m.migaTrades.length, 1);
  for (const m of both(normalize({ migaTrades: [{ ...s.migaTrades[0], grams: 3, updatedAt: 20 }] }), again)) assert.deepStrictEqual(m.migaTrades.map(x => x.grams), [3]);
  for (const m of both(normalize({ deleted: { 'miga-opening': 20 } }), again)) assert.deepStrictEqual(m.migaTrades, []);
  assert.deepStrictEqual(normalize({ goldAccounts: [old()], deleted: { 'goldacc-miga-i': 10 } }).migaTrades, []);
});

const named = (name, updatedAt) => normalize({ goldAccountName: { name, updatedAt } });
t('the account name starts as Digital gold, and an empty or invalid one is ignored', () => {
  for (const raw of [{}, { goldAccountName: null }, { goldAccountName: { name: '  ', updatedAt: 9 } }, { goldAccountName: { name: 5 } }]) assert.deepStrictEqual(normalize(raw).goldAccountName, { name: 'Digital gold', updatedAt: 0 });
  assert.strictEqual(named(` ${'x'.repeat(60)}`, 1).goldAccountName.name, 'x'.repeat(40));
});
t('the newest name syncs, and an older version without one does not reset it', () => {
  for (const m of both(named('Public Gold', 5), named('Maybank MIGA-i', 8))) assert.deepStrictEqual(m.goldAccountName, { name: 'Maybank MIGA-i', updatedAt: 8 });
  for (const m of both(named('Public Gold', 5), normalize({}))) assert.strictEqual(m.goldAccountName.name, 'Public Gold');
  for (const m of both(named('Public Gold', 5), named('Digital gold', 9))) assert.strictEqual(m.goldAccountName.name, 'Digital gold');
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exitCode = failed ? 1 : 0;
