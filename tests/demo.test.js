// Tests for demo mode in index.html: the made-up entries, and that the real storage and network are out of reach.
// Run with:  node tests/demo.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const app = html.slice(html.indexOf('<script id="app">'));
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { demoData, normalize, sum, goldTotal, debtSummary, splitBill } = new Function(html.slice(begin, end) + '\nreturn { demoData, normalize, sum, goldTotal, debtSummary, splitBill };')();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const DAYS = ['2027-01-01', '2027-01-02', '2027-02-28', '2027-06-15', '2027-12-31', '2028-02-29', '2029-07-31'];
const LISTS = ['expenses', 'gold', 'income', 'accounts', 'balances', 'crypto', 'coins', 'coinPrices', 'prices', 'budgets', 'bills', 'goldGoals', 'migaTrades', 'digitalAccounts', 'debts', 'debtPayments', 'splits'];

for (const day of DAYS) {
  t(`demo entries on ${day} are complete, valid and not in the future`, () => {
    const raw = demoData(day), s = normalize(JSON.parse(JSON.stringify(raw)));
    for (const k of LISTS) {
      assert.ok(s[k].length, `${k} is empty`);
      assert.strictEqual(s[k].length, raw[k].length, `some ${k} were not accepted`);
      assert.strictEqual(new Set(s[k].map(x => x.id)).size, s[k].length, `${k} share an ID`);
      assert.ok(s[k].every(x => !x.date || x.date <= day), `${k} has a future date`);
    }
    assert.ok(!s.categories.some(c => c.id === 'swimming'));
    assert.ok(s.debts.every(d => debtSummary(d, s.debtPayments, day).covers));
  });
}
t('in every month, income covers spending and saving with a little left', () => {
  const s = normalize(demoData('2027-06-15')), of = (list, ym) => list.filter(x => (x.month || x.date).startsWith(ym));
  for (const ym of [...new Set(s.income.map(x => x.month))]) {
    const prev = [...new Set(s.balances.map(b => b.month))].filter(m => m < ym).sort().at(-1);
    const change = sum(of(s.balances, ym), b => b.balance) - sum(of(s.balances, prev), b => b.balance);
    const left = sum(of(s.income, ym), x => x.amount) - sum(of(s.expenses, ym), x => x.amount) - sum(of(s.gold, ym), goldTotal) - sum(of(s.crypto, ym), x => x.cost) - change;
    assert.ok(left > 150 && left < 450, `${ym}: ${left}`);
  }
  assert.ok(s.balances.every(b => b.balance > 0));
});
t('the same day always gives the same entries', () => {
  const plain = d => JSON.stringify({ ...demoData(d), lastBackup: 0 });
  assert.strictEqual(plain('2027-01-02'), plain('2027-01-02'));
});
t('the real storage is only used for the switch and the display settings', () => {
  const real = app.split('\n').filter(l => /window\.(localStorage|sessionStorage|fetch)/.test(l) && !l.trim().startsWith('//'));
  assert.strictEqual(real.length, 6, real.join('\n'));
  assert.ok(real.every(l => l.includes('DEMO') || l.includes('expense-gold-tracker/display')));
  assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket|globalThis\.|self\.(localStorage|fetch)/.test(app));
  assert.deepStrictEqual(app.match(/indexedDB\.\w+\([^,)]*/g), ["indexedDB.deleteDatabase('expense-gold-tracker-demo'", 'indexedDB.open(PHOTO_DB']);
});
t('with demo mode on, storage is in memory and nothing can be fetched', () => {
  const code = app.slice(app.indexOf("  const DEMO_KEY"), app.indexOf('  /* ================= Constants'));
  for (const on of [true, false]) {
    const log = [], store = name => ({ getItem: k => { log.push(`${name} get ${k}`); return on && k === 'expense-gold-tracker/demo' ? '1' : null; }, setItem: k => log.push(`${name} set ${k}`), removeItem: k => log.push(`${name} remove ${k}`) });
    const w = { localStorage: store('local'), sessionStorage: store('session'), fetch: () => { log.push('fetch'); return Promise.resolve(); } };
    const m = new Function('window', `${code}\nreturn { DEMO, localStorage, sessionStorage, fetch, PHOTO_DB };`)(w);
    m.localStorage.setItem('a', 1); m.sessionStorage.removeItem('b'); m.fetch('x').catch(() => {});
    assert.strictEqual(m.DEMO, on);
    assert.deepStrictEqual(log, ['local get expense-gold-tracker/demo', ...(on ? [] : ['local set a', 'session remove b', 'fetch'])]);
    assert.strictEqual(m.PHOTO_DB, on ? 'expense-gold-tracker-demo' : 'expense-gold-tracker');
  }
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
