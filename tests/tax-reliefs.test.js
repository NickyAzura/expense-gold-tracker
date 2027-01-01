// Tests for the yearly tax relief lists in index.html.
// Run with:  node tests/tax-reliefs.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, reliefUsage, reliefsIn, copyReliefs } = new Function(`${html.slice(begin, end)}\nreturn { normalize, merge, reliefUsage, reliefsIn, copyReliefs };`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const T = 1_800_000_000_000;   // a real time, in milliseconds
const exp = extra => ({ id: 'e', date: '2026-05-10', amount: 100, category: 'other', note: '', taxRelief: true, reliefType: 'lifestyle', updatedAt: T + 10, ...extra });
const relief = extra => ({ year: 2026, key: 'lifestyle', name: 'Lifestyle', group: 'lifestyle', cap: 2500, status: 'confirmed', note: '', createdAt: 7, updatedAt: T + 5, ...extra });
const get = (s, year, key) => s.reliefs.find(x => x.year === year && x.key === key);
const both = (a, b) => [merge(a, b), merge(b, a)];

t('the 2026 list is filled in as asked', () => {
  const list = reliefsIn(normalize({}).reliefs, 2026);
  assert.deepStrictEqual(list.map(x => [x.name, x.group, x.cap, x.status]), [
    ['Individual', 'individual', 9000, 'confirmed'], ['Self education', 'education', 7000, 'confirmed'], ['Self-upskilling', 'education', 2000, 'confirmed'],
    ['Medical (serious diseases)', 'medical', 10000, 'confirmed'], ['Medical check-up', 'medical', 1000, 'confirmed'], ["Parents' medical", 'medical', 8000, 'confirmed'],
    ['Lifestyle', 'lifestyle', 2500, 'confirmed'], ['Sports', 'sports', 1000, 'confirmed'], ['Sports shoes', 'sports', null, 'proposed'], ['Life insurance, takaful & KWSP', 'insurance', 7000, 'confirmed']]);
  assert.deepStrictEqual(reliefsIn(normalize({}).reliefs, 2027).map(x => [x.key, x.status]), [['individual', 'proposed'], ['lifestyle', 'proposed'], ['sports', 'proposed']]);
});
t('usage counts only its own year and relief', () => {
  const use = (cap, ...list) => { const u = reliefUsage(list, { year: 2026, key: 'lifestyle', cap }); return [u.total, u.left, u.over, u.percent]; };
  assert.deepStrictEqual(use(2500, exp(), exp({ date: '2027-01-01' }), exp({ reliefType: 'sports' }), exp({ reliefType: '' }), exp({ taxRelief: false })), [100, 2400, 0, 4]);
  assert.deepStrictEqual(use(2500, exp({ amount: 2800.1 })), [2800.1, 0, 300.1, 100]);
  assert.deepStrictEqual(use(2500, exp({ amount: 2500 })), [2500, 0, 0, 100]);
  assert.deepStrictEqual(use(0, exp({ amount: 5 })), [5, 0, 5, 100]);
  assert.deepStrictEqual(use(null, exp({ amount: 5 })), [5, null, 0, 0]);
});
t('caps from version 2.4 move into the list, and newer changes win', () => {
  const caps = { individual: { limit: 9000, note: '' }, lifestyle: { limit: 3000, note: 'Books' }, sports: { limit: 1000, note: '' } };
  const old = normalize({ taxYears: [{ year: 2027, status: 'confirmed', marital: 'married', caps, updatedAt: T + 9 }, { year: 2025, status: 'proposed', marital: '', caps, updatedAt: T + 9 }] });
  assert.deepStrictEqual([get(old, 2027, 'lifestyle').cap, get(old, 2027, 'lifestyle').note, get(old, 2027, 'sports').status, get(old, 2025, 'lifestyle').cap, reliefsIn(old.reliefs, 2026).length], [3000, 'Books', 'confirmed', 3000, 10]);
  assert.deepStrictEqual(old.marital.map(x => [x.year, x.marital]), [[2027, 'married']]);
  assert.strictEqual('taxYears' in old, false);
  for (const m of both(old, normalize({ reliefs: [relief({ year: 2027, cap: 4000, updatedAt: T + 12 })], deleted: { 'relief-2027-sports': T + 12 } }))) {
    assert.strictEqual(get(m, 2027, 'lifestyle').cap, 4000);
    assert.strictEqual(get(m, 2027, 'sports'), undefined);
  }
});
t('built-in reliefs never undo an edit or a deletion', () => {
  const mine = normalize({ reliefs: [relief({ cap: null })], deleted: { 'relief-2026-sports': T + 5 } });
  for (const m of [mine, normalize(JSON.parse(JSON.stringify(mine))), ...both(mine, normalize({}))]) assert.deepStrictEqual([get(m, 2026, 'lifestyle').cap, get(m, 2026, 'sports')], [null, undefined]);
  const again = normalize({ reliefs: [relief({ key: 'sports', name: 'Sports', updatedAt: T + 6 })] });
  for (const m of both(mine, again)) assert.strictEqual(get(m, 2026, 'sports').name, 'Sports');
});
t('copying adds only what is missing and keeps the tags working', () => {
  const s = normalize({ reliefs: [relief({ key: 'x1', name: 'Childcare' }), relief({ year: 2027, key: 'x2', name: ' childcare' })] });
  const copies = copyReliefs(s.reliefs, 2026, 2027, 'proposed');
  assert.deepStrictEqual(copies.map(x => x.key), ['self-education', 'upskilling', 'medical', 'check-up', 'parents-medical', 'sports-shoes', 'insurance']);
  assert.ok(copies.every(x => x.id === `relief-2027-${x.key}` && x.year === 2027 && x.status === 'proposed'));
  assert.strictEqual(copyReliefs([...s.reliefs, ...copies], 2026, 2027, 'proposed').length, 0);
  assert.strictEqual(copyReliefs(s.reliefs, 2026, 2030, 'confirmed').length, 11);
});
t('broken reliefs are ignored', () => {
  const s = normalize({ reliefs: [relief({ cap: -1 }), relief({ cap: '5' }), relief({ key: 'a b' }), relief({ name: ' ' }), relief({ year: '2026' }), null, relief({ key: 'ok', group: 'constructor', status: 'x' })] });
  assert.strictEqual(s.reliefs.length, 14);
  assert.deepStrictEqual([get(s, 2026, 'ok').group, get(s, 2026, 'ok').status], ['individual', 'proposed']);
});
t('tags on entries and bills survive a copy from an older version, but not a newer change', () => {
  const bill = extra => ({ id: 'bill-1', name: 'Insurance', amount: 200, category: 'other', day: 5, reliefType: 'insurance', updatedAt: T + 10, ...extra });
  const typed = normalize({ expenses: [exp({ reliefType: 'insurance' })], bills: [bill()] });
  for (const [old, want] of [[{ reliefType: undefined }, 'insurance'], [{ reliefType: '', updatedAt: T + 11 }, ''], [{ reliefType: 'sports', updatedAt: T + 11 }, 'sports']])
    for (const m of both(typed, normalize({ expenses: [exp(old)], bills: [bill(old)] }))) assert.deepStrictEqual([m.expenses[0].reliefType, m.bills[0].reliefType], [want, want]);
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
