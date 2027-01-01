// Tests for the Maybank MIGA-i gold account and how it syncs in index.html.
// Run with:  node tests/gold-account.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, goldAccountSummary } = new Function(`${html.slice(begin, end)}\nreturn { normalize, merge, goldAccountSummary };`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const miga = extra => ({ account: 'miga-i', grams: 10, buy: 620, sell: 590.5, paid: 5000, at: '2027-01-02T09:30', updatedAt: 10, ...extra });
const both = (a, b) => [merge(a, b), merge(b, a)];

t('value, gain, average, spread and the live comparison', () => {
  const { percent, ...rest } = goldAccountSummary(miga(), 600);
  assert.strictEqual(percent.toFixed(4), '18.1000');
  assert.deepStrictEqual(rest, { value: 5905, gain: 905, average: 500, spread: 29.5, liveValue: 6000, liveDiff: -9.5 });
  const loss = goldAccountSummary(miga({ paid: 6000 }));
  assert.deepStrictEqual([loss.gain, loss.liveValue, loss.liveDiff], [-95, null, null]);
});
t('no grams or nothing paid does not divide by zero', () => {
  assert.strictEqual(goldAccountSummary(miga({ grams: 0 })).average, null);
  assert.strictEqual(goldAccountSummary(miga({ paid: 0 })).percent, null);
});
t('older data has no account, and invalid records are left out', () => {
  assert.deepStrictEqual(normalize({}).goldAccounts, []);
  assert.deepStrictEqual(normalize({ goldAccounts: [null, miga({ account: 'x' }), miga({ sell: 0 }), miga({ grams: -1 }), miga({ at: '2027-01-02' }), miga({ paid: 'a' })] }).goldAccounts, []);
});
t('survives saving and loading', () => {
  const s = normalize({ goldAccounts: [miga()] });
  assert.deepStrictEqual(normalize(JSON.parse(JSON.stringify(s))).goldAccounts, [{ id: 'goldacc-miga-i', ...miga() }]);
});
t('sync keeps the newest version, and one from a device without it', () => {
  const a = normalize({ goldAccounts: [miga()] });
  for (const m of both(a, normalize({ goldAccounts: [miga({ grams: 12, updatedAt: 20 })] }))) assert.deepStrictEqual(m.goldAccounts.map(x => x.grams), [12]);
  for (const m of both(a, normalize({}))) assert.strictEqual(m.goldAccounts.length, 1);
});
t('a deleted account stays deleted until it is added again', () => {
  const a = normalize({ goldAccounts: [miga()] }), gone = normalize({ deleted: { 'goldacc-miga-i': 15 } });
  for (const m of both(a, gone)) assert.deepStrictEqual(m.goldAccounts, []);
  for (const m of both(gone, normalize({ goldAccounts: [miga({ updatedAt: 20 })] }))) assert.strictEqual(m.goldAccounts.length, 1);
});

const feb = extra => miga({ at: '2027-02-10T08:00', sell: 610, updatedAt: 20, ...extra });
const sells = s => [s.goldAccountHistory.map(x => x.sell), s.goldAccounts.map(x => x.sell)];
t('each month keeps its own price, and the newest one is the account', () => {
  assert.deepStrictEqual(sells(normalize({ goldAccountHistory: [feb(), miga()] })), [[590.5, 610], [610]]);
  // correcting an old month later doesn't make it the newest
  assert.deepStrictEqual(sells(normalize({ goldAccountHistory: [feb(), miga({ sell: 580, updatedAt: 30 })] })), [[580, 610], [610]]);
});
t('a record from before the history becomes its month', () => {
  assert.deepStrictEqual(sells(normalize({ goldAccounts: [miga()] })), [[590.5], [590.5]]);
  for (const m of both(normalize({ goldAccountHistory: [miga()] }), normalize({ goldAccounts: [feb()] }))) assert.deepStrictEqual(sells(m), [[590.5, 610], [610]]);
});
t('a deleted month stays deleted, and the one before it becomes the newest', () => {
  const a = normalize({ goldAccountHistory: [miga(), feb()] });
  const b = normalize({ goldAccountHistory: [miga()], deleted: { 'goldacc-miga-i-2027-02': 25 } });
  for (const m of both(a, b)) assert.deepStrictEqual(sells(m), [[590.5], [590.5]]);
  for (const m of both(a, normalize({ goldAccounts: [feb()], deleted: b.deleted }))) assert.deepStrictEqual(sells(m), [[590.5], [590.5]]);
});
t('deleting the account removes every month', () => {
  for (const m of both(normalize({ goldAccountHistory: [miga(), feb()] }), normalize({ deleted: { 'goldacc-miga-i': 20 } }))) assert.deepStrictEqual(sells(m), [[], []]);
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exitCode = failed ? 1 : 0;
