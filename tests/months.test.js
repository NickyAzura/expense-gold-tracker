// Tests for the expense list by month in index.html.
// Run with:  node tests/months.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { monthGroups, monthIsOpen } = new Function(`${html.slice(begin, end)}\nreturn { monthGroups, monthIsOpen };`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const list = [['2027-01-05', 0.1], ['2027-01-01', 0.2], ['2026-12-31', 5], ['2026-12-01', 6], ['2026-01-09', 7]].map(([date, amount]) => ({ date, amount }));

t('each month has its total and number of entries', () =>
  assert.deepStrictEqual(monthGroups(list).map(g => [g.ym, g.total, g.count, g.items.length]), [['2027-01', 0.3, 2, 2], ['2026-12', 11, 2, 2], ['2026-01', 7, 1, 1]]));
t('a cut-off list still shows full totals', () =>
  assert.deepStrictEqual(monthGroups(list, 3).map(g => [g.ym, g.total, g.count, g.items.length]), [['2027-01', 0.3, 2, 2], ['2026-12', 11, 2, 1]]));
t('this month starts open and older months start closed, until changed by hand', () => {
  const open = (choices, now = '2027-01') => ['2027-02', '2027-01', '2026-12'].map(ym => monthIsOpen(choices, ym, now));
  assert.deepStrictEqual(open({}), [true, true, false]);
  assert.deepStrictEqual(open({}, '2027-02'), [true, false, false]);
  assert.deepStrictEqual(open({ '2027-01': false, '2026-12': true }), [true, false, true]);
  assert.deepStrictEqual(open({ '2026-12': 'x' }), [true, true, false]);
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
