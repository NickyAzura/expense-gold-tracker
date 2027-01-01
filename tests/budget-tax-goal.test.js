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

t('a goal counts only its own year or month, at its purity', () => {
  const gold = [{ date: '2027-03-31', weight: 10, purity: '999' }, { date: '2027-04-01', weight: 5, purity: '916' }, { date: '2026-12-31', weight: 50, purity: '999' }];
  const goal = { grams: 20, purity: '999' };
  assert.deepStrictEqual(goalProgress(gold, goal, '2027'), { have: 14.58, left: 5.42, percent: 72.9 });
  assert.deepStrictEqual(goalProgress(gold, goal, '2027-03'), { have: 10, left: 10, percent: 50 });
  assert.strictEqual(goalProgress(gold, goal, '2028').have, 0);
  assert.strictEqual(goalProgress(gold, { grams: 4, purity: '916' }, '2027-04').left, 0);
});

const goal = (year, period, grams, updatedAt) => ({ year, period, grams, purity: '999', updatedAt });
const targets = s => Object.fromEntries(s.goldGoals.map(g => [g.id, g.grams]));
t('goals for different years and periods sync separately', () => {
  const a = normalize({ goldGoals: [goal(2027, 'year', 20, 5), goal(2027, 'month', 2, 9), goal(2026, 'year', 10, 5)] });
  const b = normalize({ goldGoals: [goal(2027, 'year', 25, 8), goal(2027, 'month', 3, 6)], deleted: { 'goal-2026-year': 7 } });
  for (const m of [merge(a, b), merge(b, a)]) assert.deepStrictEqual(targets(m), { 'goal-2027-year': 25, 'goal-2027-month': 2 });
  assert.deepStrictEqual(normalize({ goldGoals: [goal(2027, 'week', 5, 1), goal('2027', 'year', 5, 1), goal(2027, 'year', 0, 1), null] }).goldGoals, []);
});
t('the old single goal becomes the yearly goal for 2027', () => {
  const old = { goldGoal: { grams: 20, purity: '916', updatedAt: 5 } };
  assert.deepStrictEqual(normalize(old).goldGoals, [{ id: 'goal-2027-year', year: 2027, period: 'year', grams: 20, purity: '916', updatedAt: 5 }]);
  assert.strictEqual('goldGoal' in normalize(old), false);
  // A phone on an older version can't undo a newer change or removal.
  for (const [newer, want] of [[{ goldGoals: [goal(2027, 'year', 30, 9)] }, { 'goal-2027-year': 30 }], [{ deleted: { 'goal-2027-year': 9 } }, {}], [{ goldGoal: { grams: null, updatedAt: 9 } }, {}]])
    for (const m of [merge(normalize(old), normalize(newer)), merge(normalize(newer), normalize(old)), normalize({ ...old, ...newer })]) assert.deepStrictEqual(targets(m), want);
});

t('older data loads without budgets, goal or tags', () => {
  const s = normalize({ expenses: [exp()] });
  assert.deepStrictEqual([s.budgets, s.goldGoals, s.expenses[0].taxRelief], [[], [], false]);
});

t('budgets sync, newest first, and removals stick', () => {
  const a = normalize({ budgets: [{ category: 'food', limit: 500, updatedAt: 5 }, { category: 'gone', limit: 5, updatedAt: 5 }] });
  const b = normalize({ budgets: [{ category: 'food', limit: 600, updatedAt: 9 }] });
  const c = normalize({ deleted: { 'budget-food': 20 } });
  assert.strictEqual(a.budgets.length, 1);
  for (const m of [merge(a, b), merge(b, a)]) assert.deepStrictEqual(m.budgets[0].limit, 600);
  for (const m of [merge(a, c), merge(c, a)]) assert.deepStrictEqual(m.budgets, []);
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
