// Tests for the tax relief categories and their yearly caps in index.html.
// Run with:  node tests/tax-reliefs.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, RELIEFS, RELIEF_GROUPS, reliefIn, childrenIn, taggedTotal, capUsage, copyReliefs } = new Function(`${html.slice(begin, end)}\nreturn { normalize, merge, RELIEFS, RELIEF_GROUPS, reliefIn, childrenIn, taggedTotal, capUsage, copyReliefs };`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const T = 1_800_000_000_000;   // a real time, in milliseconds
const exp = extra => ({ id: 'e', date: '2026-05-10', amount: 100, category: 'other', note: '', taxRelief: true, reliefType: 'lifestyle', updatedAt: T + 10, ...extra });
const relief = extra => ({ year: 2026, key: 'lifestyle', name: 'Lifestyle', group: 'lifestyle', cap: 2500, status: 'confirmed', note: '', createdAt: 7, updatedAt: T + 5, ...extra });
const child = extra => relief({ key: 'child-a', name: 'Aiman', cap: null, ...extra });
const both = (a, b) => [merge(a, b), merge(b, a)];
const cap = (s, key, year) => { const x = reliefIn(s.reliefs, key, year); return [x.cap, x.status, x.note]; };

t('the categories, groups and starting caps are as asked', () => {
  assert.deepStrictEqual(RELIEFS.map(c => [RELIEF_GROUPS[c.group], c.name, c.cap, reliefIn([], c.key, 2026).status === 'confirmed']), [
    ['Individual', 'Individual relief', 9000, true],
    ['Family', 'Spouse relief', null, false], ['Family', 'Child relief', null, false], ['Family', 'Disabled spouse relief', 6000, true], ['Family', 'Disabled unmarried child relief', 8000, true],
    ['Education', 'Self education', 7000, true], ['Education', 'Self-upskilling course', 2000, true],
    ['Medical', 'Medical (serious diseases)', 10000, true], ['Medical', 'Medical check-up', 1000, true], ['Medical', "Parents' medical", 8000, true], ['Medical', "Parents' care", null, false],
    ['Lifestyle', 'Lifestyle', 2500, true], ['Sports', 'Sports', 1000, true], ['Sports', 'Sports shoes', null, false], ['Insurance & KWSP', 'Life insurance, takaful and KWSP', 7000, true]]);
  assert.ok(RELIEFS.every(c => reliefIn([], c.key, 2027).status === 'proposed'));
  assert.deepStrictEqual(normalize({}).reliefs, []);
});
t('tagged totals count only their own year and category, and children count as Child relief', () => {
  const list = [exp(), exp({ date: '2027-01-01' }), exp({ reliefType: 'child', amount: 1 }), exp({ reliefType: 'child-a', amount: 2 }), exp({ reliefType: 'child-b', amount: 4 }), exp({ reliefType: 'disabled-child', amount: 8 }), exp({ taxRelief: false })];
  assert.deepStrictEqual(['lifestyle', 'child', 'child-a', 'disabled-child'].map(k => taggedTotal(list, 2026, k)), [100, 7, 2, 8]);
});
t('left, over and percent of a cap', () => {
  const use = (total, c) => { const u = capUsage(total, c); return [u.left, u.over, u.percent]; };
  assert.deepStrictEqual([use(100, 2500), use(2800.1, 2500), use(2500, 2500), use(5, 0), use(5, null)], [[2400, 0, 4], [0, 300.1, 100], [0, 0, 100], [0, 5, 100], [null, 0, 0]]);
});
t('names and groups stay fixed, while caps, status and notes change per year', () => {
  const s = normalize({ reliefs: [relief({ name: 'Renamed', group: 'sports', cap: 3000, status: 'proposed', note: 'Books' })] });
  const x = reliefIn(s.reliefs, 'lifestyle', 2026);
  assert.deepStrictEqual([x.name, x.group, x.cap, x.status, x.note], ['Lifestyle', 'lifestyle', 3000, 'proposed', 'Books']);
  assert.deepStrictEqual(cap(s, 'lifestyle', 2027), [2500, 'proposed', '']);
});
t('data from versions 2.4 and 2.5 carries over', () => {
  const caps = { individual: { limit: 9000, note: '' }, lifestyle: { limit: 3000, note: 'Books' }, sports: { limit: 1000, note: '' } };
  const old = normalize({ taxYears: [{ year: 2027, status: 'confirmed', marital: 'married', caps, updatedAt: T }], reliefs: [relief({ key: 'sports', updatedAt: 0, cap: 5 }), relief({ key: 'x1', name: 'Childcare' })], expenses: [exp({ reliefType: 'x1' })] });
  assert.deepStrictEqual([cap(old, 'lifestyle', 2027), cap(old, 'sports', 2026)], [[3000, 'confirmed', 'Books'], [1000, 'confirmed', '']]);
  assert.deepStrictEqual([old.marital[0].marital, old.reliefs.find(x => x.key === 'x1').name, old.expenses[0].reliefType], ['married', 'Childcare', 'x1']);
});
t('caps and children sync, newest first, and a removed child stays removed', () => {
  const a = normalize({ reliefs: [relief({ cap: 2600 }), child()] }), b = normalize({ reliefs: [relief({ cap: null, updatedAt: T + 9 })], deleted: { 'relief-2026-child-a': T + 9 } });
  for (const m of both(a, b)) assert.deepStrictEqual([cap(m, 'lifestyle', 2026)[0], childrenIn(m.reliefs, 2026)], [null, []]);
  for (const m of both(a, normalize({}))) assert.deepStrictEqual([cap(m, 'lifestyle', 2026)[0], childrenIn(m.reliefs, 2026).map(x => x.name)], [2600, ['Aiman']]);
});
t('copying a year keeps what the other year already has', () => {
  const s = normalize({ reliefs: [relief({ cap: 2600, note: 'Books' }), child(), relief({ year: 2027, key: 'sports', cap: 1500 }), child({ year: 2027, key: 'child-z', name: ' aiman' }), child({ key: 'child-b', name: 'Mei' }), relief({ key: 'x1', name: 'Old one' })] });
  const copies = copyReliefs(s.reliefs, 2026, 2027, 'proposed');
  assert.strictEqual(copies.length, 15);   // 14 categories and one child
  const m = normalize({ reliefs: [...s.reliefs, ...copies.map(x => ({ ...x, updatedAt: T }))] });
  assert.deepStrictEqual([cap(m, 'lifestyle', 2027), cap(m, 'sports', 2027)[0], childrenIn(m.reliefs, 2027).map(x => x.name).sort()], [[2600, 'proposed', 'Books'], 1500, ['Mei', 'aiman']]);
  assert.strictEqual(copyReliefs(m.reliefs, 2026, 2027, 'proposed').length, 0);
});
t('broken records are ignored', () =>
  assert.deepStrictEqual(normalize({ reliefs: [relief({ cap: -1 }), relief({ cap: '5' }), relief({ key: 'a b' }), child({ name: ' ' }), relief({ year: '2026' }), null] }).reliefs, []));
t('tags on entries and bills survive a copy from an older version, but not a newer change', () => {
  const bill = extra => ({ id: 'bill-1', name: 'Insurance', amount: 200, category: 'other', day: 5, reliefType: 'insurance', updatedAt: T + 10, ...extra });
  const typed = normalize({ expenses: [exp({ reliefType: 'insurance' })], bills: [bill()] });
  for (const [old, want] of [[{ reliefType: undefined }, 'insurance'], [{ reliefType: '', updatedAt: T + 11 }, ''], [{ reliefType: 'sports', updatedAt: T + 11 }, 'sports']])
    for (const m of both(typed, normalize({ expenses: [exp(old)], bills: [bill(old)] }))) assert.deepStrictEqual([m.expenses[0].reliefType, m.bills[0].reliefType], [want, want]);
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
