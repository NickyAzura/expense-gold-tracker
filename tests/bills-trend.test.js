// Tests for the spending trend, recurring bills, backup reminder and statement PDF in index.html.
// Run with:  node tests/bills-trend.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, categoryTrend, billDate, billStatus, dueBills, backupOverdue, foldRows, pdfParts } = new Function(
  `${html.slice(begin, end)}\nreturn { normalize, merge, categoryTrend, billDate, billStatus, dueBills, backupOverdue, foldRows, pdfParts };`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const exp = extra => ({ id: 'e', date: '2027-01-10', amount: 10, category: 'bills', note: '', updatedAt: 10, ...extra });
const rent = { id: 'bill-1', name: 'Rent', amount: 900, category: 'bills', day: 5, updatedAt: 10 };
const due = (bills, today, expenses = [], skips = []) => dueBills(bills, expenses, skips, today).map(x => x.date);

t('trend compares each category with the month before', () => {
  const rows = categoryTrend([exp({ amount: 150 }), exp({ date: '2026-12-31', amount: 100 }), exp({ category: 'food', amount: 30 }), exp({ category: 'fuel', date: '2026-12-01', amount: 40 }), exp({ date: '2026-11-30', amount: 999 })], '2027-01', '2026-12');
  assert.deepStrictEqual(rows.map(x => [x.category, x.now, x.before, x.change, x.percent]), [['bills', 150, 100, 50, 50], ['food', 30, 0, 30, null], ['fuel', 0, 40, -40, -100]]);
});

t('bills show when overdue or due within 7 days, across month ends', () => {
  assert.deepStrictEqual(due([rent], '2027-01-01'), ['2027-01-05']);
  assert.deepStrictEqual(due([{ ...rent, day: 9 }], '2027-01-01'), []);
  assert.deepStrictEqual(due([rent], '2027-01-20'), ['2027-01-05']);
  assert.deepStrictEqual(due([rent], '2027-01-29'), ['2027-01-05', '2027-02-05']);
  assert.deepStrictEqual(due([{ ...rent, day: 1 }], '2026-12-28', [exp({ id: 'bill-1-2026-12' })]), ['2027-01-01']);
  assert.strictEqual(billDate({ day: 31 }, '2027-02'), '2027-02-28');
});
t('a bill is not due for a date before it was added', () =>
  assert.deepStrictEqual(due([{ ...rent, createdAt: new Date(2027, 0, 20).getTime() }], '2027-01-29'), ['2027-02-05']));
t('paid and skipped bills are not due', () => {
  const status = (e, k = []) => billStatus(rent, '2027-01', e, k);
  assert.strictEqual(status([exp({ id: 'bill-1-2027-01' })]), 'paid');
  assert.strictEqual(status([exp({ note: 'Jan RENT, house' })]), 'paid');
  for (const other of [{ note: 'Rental car' }, { note: 'Rent', category: 'fun' }, { note: 'Rent', date: '2026-12-31' }, { id: 'bill-1-2027-02', note: 'Rent' }]) assert.strictEqual(status([exp(other)]), '', JSON.stringify(other));
  assert.strictEqual(status([], [{ id: 'skip-bill-1-2027-01' }]), 'skipped');
  assert.deepStrictEqual(due([rent], '2027-01-04', [], [{ id: 'skip-bill-1-2027-01' }]), []);
});

t('bills, skips and the backup date sync', () => {
  const a = normalize({ bills: [rent], billSkips: [{ bill: 'bill-1', month: '2027-01', updatedAt: 5 }], lastBackup: 50, expenses: [exp({ id: 'bill-1-2026-12' })] });
  const b = normalize({ bills: [{ ...rent, amount: 950, updatedAt: 20 }], lastBackup: 70, expenses: [exp({ id: 'bill-1-2026-12' })], deleted: { 'skip-bill-1-2027-01': 9 } });
  for (const m of [merge(a, b), merge(b, a)]) assert.deepStrictEqual([m.bills.map(x => x.amount), m.billSkips, m.lastBackup, m.expenses.length], [[950], [], 70, 1]);
  const gone = merge(a, normalize({ deleted: { 'bill-1': 30 } }));
  assert.deepStrictEqual([gone.bills, gone.billSkips], [[], []]);
  const old = normalize({});
  assert.deepStrictEqual([old.bills, old.billSkips, old.lastBackup], [[], [], 0]);
});

t('the backup reminder waits 30 days', () => {
  const DAY = 24 * 3600_000, now = 100 * DAY, s = (createdAt, lastBackup = 0) => normalize({ expenses: [exp({ createdAt })], lastBackup });
  assert.deepStrictEqual([s(60 * DAY), s(80 * DAY), s(1 * DAY, 80 * DAY), s(1 * DAY, 69 * DAY), normalize({})].map(x => backupOverdue(x, now)), [true, false, false, true, false]);
});

t('long lists are folded without losing money', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ label: `c${i}`, value: i }));
  const out = foldRows(rows, 17);
  assert.deepStrictEqual([out.length, out.at(-1).label, out.reduce((a, x) => a + x.value, 0)], [17, '14 more', 435]);
  assert.strictEqual(foldRows(rows.slice(0, 17), 17).length, 17);
});

t('the PDF index points at every object', () => {
  const pdf = Buffer.concat(pdfParts(new Uint8Array(500).fill(200), 10, 20).map(p => Buffer.from(p))).toString('latin1');
  const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.slice(xref).startsWith('xref\n0 6\n'));
  const offsets = [...pdf.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map(m => Number(m[1]));
  assert.strictEqual(offsets.length, 5);
  offsets.forEach((o, i) => assert.ok(pdf.slice(o).startsWith(`${i + 1} 0 obj`)));
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
