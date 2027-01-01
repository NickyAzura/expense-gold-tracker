// Tests for the yearly tax caps in index.html.
// Run with:  node tests/tax-caps.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, capUsage } = new Function(`${html.slice(begin, end)}\nreturn { normalize, merge, capUsage };`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const exp = extra => ({ id: 'e', date: '2026-05-10', amount: 100, category: 'other', note: '', taxRelief: true, reliefType: 'lifestyle', updatedAt: 10, ...extra });
const year = (y, lifestyle, updatedAt, extra) => ({ year: y, status: 'confirmed', marital: 'married', caps: { individual: { limit: 9000 }, lifestyle: { limit: lifestyle, note: 'Books' }, sports: { limit: 1000 } }, updatedAt, ...extra });
const limits = x => Object.values(x.caps).map(c => c.limit);
const of = (s, y) => s.taxYears.find(x => x.year === y);

t('2026 is confirmed and 2027 is proposed, with the same caps', () => {
  const s = normalize({});
  assert.deepStrictEqual(s.taxYears.map(x => [x.year, x.status, x.marital, limits(x)]), [[2026, 'confirmed', '', [9000, 2500, 1000]], [2027, 'proposed', '', [9000, 2500, 1000]]]);
});
t('usage counts only its own year and type', () => {
  const list = [exp(), exp({ date: '2027-01-01', amount: 7 }), exp({ reliefType: 'sports', amount: 50 }), exp({ reliefType: '', amount: 9 }), exp({ taxRelief: false, amount: 9 })];
  assert.deepStrictEqual(capUsage(list, of(normalize({}), 2026)).map(c => [c.type, c.total, c.left, c.percent]), [['individual', 0, 9000, 0], ['lifestyle', 100, 2400, 4], ['sports', 50, 950, 5]]);
});
t('over, exactly at, and zero caps', () => {
  const use = (amount, limit = 2500) => { const c = capUsage([exp({ amount })], of(normalize({ taxYears: [year(2026, limit, 1)] }), 2026))[1]; return [c.total, c.used, c.left, c.over, c.percent]; };
  assert.deepStrictEqual(use(2800.1), [2800.1, 2500, 0, 300.1, 100]);
  assert.deepStrictEqual(use(2500), [2500, 2500, 0, 0, 100]);
  assert.deepStrictEqual(use(5, 0), [5, 0, 0, 5, 100]);
});
t('each year syncs separately, newest first, and built-in values never replace an edit', () => {
  const a = normalize({ taxYears: [year(2027, 3000, 9), year(2025, 2000, 5)] }), b = normalize({ taxYears: [year(2026, 2600, 6), year(2025, 2100, 7)] });
  for (const m of [merge(a, b), merge(b, a)]) {
    assert.deepStrictEqual([2025, 2026, 2027].map(y => limits(of(m, y))[1]), [2100, 2600, 3000]);
    assert.deepStrictEqual([of(m, 2027).status, of(m, 2027).marital, of(m, 2027).caps.lifestyle.note], ['confirmed', 'married', 'Books']);
  }
  for (const m of [merge(a, normalize({})), merge(normalize({}), a)]) assert.strictEqual(limits(of(m, 2027))[1], 3000);
});
t('broken caps are ignored', () => {
  const s = normalize({ taxYears: [year(2026, -1, 9), year('2025', 1, 9), { year: 2024 }, null, year(2023, 1, 9, { status: 'x', marital: 'constructor' })] });
  assert.deepStrictEqual(s.taxYears.map(x => [x.year, x.status, x.marital]), [[2026, 'confirmed', ''], [2027, 'proposed', ''], [2023, 'proposed', '']]);
  assert.strictEqual(normalize({ expenses: [exp({ reliefType: 'toString' })] }).expenses[0].reliefType, '');
});
t('a relief type survives a copy from an older version, but not a newer change', () => {
  const typed = normalize({ expenses: [exp()] });
  for (const [old, want] of [[{ taxRelief: true, reliefType: undefined }, 'lifestyle'], [{ taxRelief: false }, 'lifestyle'], [{ reliefType: '', updatedAt: 11 }, ''], [{ reliefType: 'sports', updatedAt: 11 }, 'sports']]) {
    const o = normalize({ expenses: [exp(old)] });
    for (const m of [merge(typed, o), merge(o, typed)]) assert.strictEqual(m.expenses[0].reliefType, want, JSON.stringify(old));
  }
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
