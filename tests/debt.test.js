// Tests for debts, their payments and how they sync in index.html.
// Run with:  node tests/debt.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, debtNow, interestUntil, paymentsLeft, debtSummary, latestIncome, sortDebts } = new Function(`${html.slice(begin, end)}\nreturn { normalize, merge, debtNow, interestUntil, paymentsLeft, debtSummary, latestIncome, sortDebts };`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const debt = extra => ({ id: 'd1', type: 'car', lender: 'Maybank', balance: 1000, rate: 12, payment: 100, day: 15, balanceAt: 100, balanceDate: '2027-01-01', createdAt: 100, updatedAt: 100, ...extra });
const pay = extra => ({ id: 'p1', debt: 'd1', date: '2027-01-15', amount: 100, interest: 10, createdAt: 200, updatedAt: 200, ...extra });
const both = (a, b) => [merge(a, b), merge(b, a)];

// Pay month by month, to check the formula.
function simulate(balance, rate, payment) {
  let n = 0;
  while (balance > 1e-6 && n < 5000) { balance = balance * (1 + rate / 1200) - payment; n++; }
  return n;
}
t('payments left matches paying month by month', () => {
  for (const [b, r, p] of [[1000, 12, 100], [350000, 4.1, 1700], [5000, 18, 250], [20000, 1, 150], [999.99, 0, 100], [1000, 0, 100], [50, 18, 100], [60000, 3.45, 900]])
    assert.strictEqual(paymentsLeft(b, r, p), simulate(b, r, p), `${b} at ${r}% paying ${p}`);
  assert.strictEqual(paymentsLeft(0, 12, 100), 0);
});
t('a payment that only covers the interest, or less, never pays it off', () => {
  assert.deepStrictEqual([paymentsLeft(1000, 12, 10), paymentsLeft(1000, 12, 5), paymentsLeft(1000, 0, 0)], [Infinity, Infinity, Infinity]);
  const s = debtSummary(debt({ payment: 9 }), [], '2027-01-02');
  assert.deepStrictEqual([s.covers, s.payoff, s.interest], [false, null, 10]);
  assert.strictEqual(debtSummary(debt({ balance: 0, payment: 0 }), [], '2027-01-02').covers, true);
});
t('payoff month counts from the next due date', () => {
  const of = (day, today, list = []) => { const s = debtSummary(debt({ balance: 200, rate: 0, day }), list, today); return [s.due, s.payoff]; };
  assert.deepStrictEqual(of(15, '2027-01-02'), ['2027-01-15', '2027-02']);
  assert.deepStrictEqual(of(1, '2027-01-02'), ['2027-02-01', '2027-03']);
  assert.deepStrictEqual(of(31, '2027-02-10'), ['2027-02-28', '2027-03']);
  assert.deepStrictEqual(of(15, '2026-12-20'), ['2027-01-15', '2027-02']);
  assert.deepStrictEqual(of(15, '2027-01-10', [pay({ date: '2027-01-10', interest: 0 })]), ['2027-02-15', '2027-02']);
});
t('a payment lowers the balance by what is left after interest', () => {
  assert.strictEqual(debtNow(debt(), [pay(), pay({ id: 'p2', debt: 'other' })]).balance, 910);
  assert.strictEqual(debtNow(debt(), [pay({ createdAt: 50 })]).balance, 1000);   // before the balance was typed in
  assert.strictEqual(debtNow(debt(), [pay({ amount: 5000 })]).balance, 0);
  assert.strictEqual(debtNow(debt(), [pay({ amount: 5 })]).balance, 1005);
});
t('interest is for the days since the last payment', () => {
  const d = debt({ balance: 36500, rate: 10 });
  assert.strictEqual(interestUntil(debtNow(d, []), 10, '2027-01-31'), 300);
  const after = debtNow(d, [pay({ date: '2027-01-31', amount: 300, interest: 300 })]);
  assert.deepStrictEqual([interestUntil(after, 10, '2027-02-10'), interestUntil(after, 10, '2027-01-31'), interestUntil(after, 10, '2027-01-05')], [100, 0, 0]);
});
t('order, with paid off debts last', () => {
  const list = [['a', 500, 4], ['b', 100, 18], ['c', 0, 30], ['d', 900, 18]].map(([lender, balance, rate]) => ({ lender, balance, rate }));
  assert.deepStrictEqual([sortDebts(list, 'rate'), sortDebts(list, 'balance')].map(l => l.map(x => x.lender).join('')), ['bdac', 'badc']);
});
t('income is this month, or the last month before it', () => {
  const income = [['2026-11', 4000], ['2026-12', 5000], ['2026-12', 500], ['2027-03', 9]].map(([month, amount]) => ({ month, amount }));
  assert.deepStrictEqual(latestIncome(income, '2027-01'), { month: '2026-12', amount: 5500 });
  assert.strictEqual(latestIncome(income, '2026-10'), null);
});
t('invalid records are left out, and older data has none', () => {
  assert.deepStrictEqual([normalize({}).debts, normalize({}).debtPayments], [[], []]);
  const s = normalize({ debts: [null, debt(), debt({ id: 'x', day: 32 }), debt({ id: 'y', rate: 101 }), debt({ id: 'z', lender: ' ' })], debtPayments: [pay(), pay({ id: 'q', debt: 'gone' }), pay({ id: 'r', amount: 0 })] });
  assert.deepStrictEqual(normalize(JSON.parse(JSON.stringify(s))).debts, [debt()]);
  assert.deepStrictEqual(s.debtPayments, [pay()]);
});
t('payments from two devices both count, and deletions stay deleted', () => {
  const a = normalize({ debts: [debt()], debtPayments: [pay()] }), b = normalize({ debts: [debt()], debtPayments: [pay({ id: 'p2', amount: 60 })] });
  for (const m of both(a, b)) assert.strictEqual(debtNow(m.debts[0], m.debtPayments).balance, 860);
  for (const m of both(a, normalize({}))) assert.strictEqual(m.debtPayments.length, 1);
  for (const m of both(a, normalize({ deleted: { d1: 300 } }))) assert.deepStrictEqual([m.debts, m.debtPayments], [[], []]);
  for (const m of both(a, normalize({ debts: [debt()], deleted: { p1: 300 } }))) assert.strictEqual(debtNow(m.debts[0], m.debtPayments).balance, 1000);
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exitCode = failed ? 1 : 0;
