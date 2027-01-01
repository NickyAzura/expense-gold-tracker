// Tests for budgets, expense search, tax relief and the gold goal in index.html.
// Run with:  node tests/budget-tax-goal.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const names = '{ normalize, merge, budgetStatus, matchesSearch, taxReliefGroups, goalProgress }';
const { normalize, merge, budgetStatus, matchesSearch, taxReliefGroups, goalProgress } = new Function(`${html.slice(begin, end)}\nreturn ${names};`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const exp = extra => ({ id: 'e', date: '2026-12-10', amount: 12.5, category: 'food', note: 'Nasi lemak', updatedAt: 10, ...extra });

t('budgets turn amber at 80% and red only when over', () =>
  assert.deepStrictEqual([0, 79.99, 80, 100, 100.01].map(v => budgetStatus(v, 100).level), ['', '', 'amber', 'amber', 'red']));

t('exactly 80% is amber for any limit', () => {
  for (let sen = 5; sen <= 200000; sen += 5) assert.strictEqual(budgetStatus(sen * 0.8 / 100, sen / 100).level, 'amber', `limit ${sen / 100}`);
});

t('search by name, amount, category and date range', () => {
  const find = f => matchesSearch(exp(), 'Food & Drinks', { text: '', cat: '', from: '', to: '', ...f });
  for (const text of ['', 'NASI', 'lemak nasi', 'drinks', '12', '12.5', '12.50', 'RM 12.50', 'rm12', 'nasi 12']) assert.ok(find({ text }), text);
  for (const text of ['mee', '1', '125', '12.6', 'nasi 13']) assert.ok(!find({ text }), text);
  assert.ok(matchesSearch(exp({ amount: 1250.5 }), '', { text: '1,250.50' }));
  assert.ok(find({ cat: 'food', from: '2026-12-10', to: '2026-12-10' }));
  assert.ok(!find({ cat: 'fuel' }) && !find({ from: '2026-12-11' }) && !find({ to: '2026-12-09' }));
});

t('tax relief lists only tagged entries from that year', () => {
  const g = taxReliefGroups([exp({ taxRelief: true }), exp({ category: 'health', amount: 300, taxRelief: true }), exp({ amount: 5, date: '2026-01-02', taxRelief: true }),
    exp({ amount: 99 }), exp({ date: '2025-12-31', taxRelief: true })], 2026);
  assert.deepStrictEqual(g.map(x => [x.category, x.total, x.items.length]), [['health', 300, 1], ['food', 17.5, 2]]);
  assert.strictEqual(g[1].items[0].date, '2026-01-02');
});

t('the goal counts gold at its purity', () => {
  const gold = [{ weight: 10, purity: '999' }, { weight: 5, purity: '916' }];
  assert.deepStrictEqual(goalProgress(gold, { grams: 20, purity: '999' }), { have: 14.58, left: 5.42, percent: 72.9 });
  assert.strictEqual(goalProgress([gold[1]], { grams: 4, purity: '916' }).left, 0);
});

t('older data loads without budgets, goal or tags', () => {
  const s = normalize({ expenses: [exp()] });
  assert.deepStrictEqual([s.budgets, s.goldGoal, s.expenses[0].taxRelief], [[], null, false]);
});

t('budgets and goal sync, newest first, and removals stick', () => {
  const a = normalize({ budgets: [{ category: 'food', limit: 500, updatedAt: 5 }, { category: 'gone', limit: 5, updatedAt: 5 }], goldGoal: { grams: 20, purity: '999', updatedAt: 5 } });
  const b = normalize({ budgets: [{ category: 'food', limit: 600, updatedAt: 9 }], goldGoal: { grams: null, updatedAt: 9 } });
  const c = normalize({ deleted: { 'budget-food': 20 } });
  assert.strictEqual(a.budgets.length, 1);
  for (const m of [merge(a, b), merge(b, a)]) assert.deepStrictEqual([m.budgets[0].limit, m.goldGoal.grams], [600, null]);
  for (const m of [merge(a, c), merge(c, a)]) assert.deepStrictEqual([m.budgets, m.goldGoal.grams], [[], 20]);
});

t('a tax tag survives a copy from an older version, but not a newer untagging', () => {
  const tagged = normalize({ expenses: [exp({ taxRelief: true })] });
  for (const [other, want] of [[exp(), true], [exp({ updatedAt: 20 }), false]]) {
    const o = normalize({ expenses: [other] });
    for (const m of [merge(tagged, o), merge(o, tagged)]) assert.strictEqual(m.expenses[0].taxRelief, want);
  }
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
