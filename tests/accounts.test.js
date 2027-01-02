// Tests for how accounts and balances are loaded and synced in index.html.
// Run with:  node tests/accounts.test.js
// The code is read straight out of index.html, so these tests check what the app actually ships.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, defaultState } = new Function(html.slice(begin, end) + '\nreturn { normalize, merge, defaultState };')();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const ids = s => s.accounts.map(a => a.id);
const bal = (account, month, balance, updatedAt = 10) => ({ account, month, balance, updatedAt });

t('data from before editable accounts gets the accounts of that time and keeps its balances', () => {
  const s = normalize({ balances: [bal('rhb', '2026-11', 100), bal('asb', '2026-12', 50)] });
  assert.deepStrictEqual(s.accounts.map(a => [a.name, a.type]), [['RHB', 'bank'], ['Maybank', 'bank'], ['ASB', 'bank'],
    ["Touch 'n Go", 'ewallet'], ['Moomoo', 'investment'], ['Cash', 'cash']]);
  assert.strictEqual(s.balances.length, 2);
});

t('an empty account list stays empty', () => assert.deepStrictEqual(normalize({ accounts: [] }).accounts, []));

t('a rename wins over an older copy, in both directions', () => {
  const old = normalize({}), renamed = normalize({});
  Object.assign(renamed.accounts[0], { name: 'RHB Joint', updatedAt: 20 });
  for (const m of [merge(old, renamed), merge(renamed, old)]) assert.strictEqual(m.accounts.find(a => a.id === 'rhb').name, 'RHB Joint');
});

t('a deleted account and its balances do not come back from an older copy', () => {
  const old = normalize({ balances: [bal('rhb', '2026-12', 100), bal('cash', '2026-12', 5)] });
  const local = normalize({ ...old, accounts: old.accounts.filter(a => a.id !== 'rhb'),
    balances: old.balances.filter(b => b.account !== 'rhb'), deleted: { rhb: 20, 'bal-rhb-2026-12': 20 } });
  for (const m of [merge(local, old), merge(old, local)]) {
    assert.ok(!ids(m).includes('rhb'));
    assert.deepStrictEqual(m.balances.map(b => b.id), ['bal-cash-2026-12']);
  }
});

t('a new account and its balance reach a device that never saw them', () => {
  const a = normalize({});
  a.accounts.push({ id: 'a-1', name: 'Grab', type: 'ewallet', createdAt: 10, updatedAt: 10 });
  const m = merge(normalize({}), normalize({ ...a, balances: [bal('a-1', '2026-12', 30)] }));
  assert.ok(ids(m).includes('a-1'));
  assert.strictEqual(m.balances[0].balance, 30);
});

t('a new user starts with general account names', () => {
  assert.deepStrictEqual(defaultState().accounts.map(a => a.name), ['Bank', 'E-wallet', 'Investment', 'Cash']);
});

t('a new device takes over the existing accounts unchanged, in both directions', () => {
  const mine = normalize({ balances: [bal('rhb', '2026-12', 100)] });
  mine.accounts.find(a => a.id === 'cash').name = 'Wallet';
  mine.accounts.find(a => a.id === 'cash').updatedAt = 20;
  const sorted = s => s.accounts.map(a => `${a.id} ${a.name}`).sort();
  for (const m of [merge(defaultState(), mine), merge(mine, defaultState())]) {
    assert.deepStrictEqual(sorted(m), sorted(mine));
    assert.deepStrictEqual(m.balances, mine.balances);
  }
});

t('a starting account that was used or renamed is kept, and two new devices keep them all', () => {
  const mine = normalize({}), used = normalize({ ...defaultState(), balances: [bal('bank', '2027-01', 70)] }), renamed = defaultState();
  Object.assign(renamed.accounts[1], { name: 'Grab', updatedAt: 20 });
  for (const m of [merge(used, mine), merge(mine, used)]) {
    assert.ok(ids(m).includes('bank') && !ids(m).includes('investment'));
    assert.strictEqual(m.balances.length, 1);
  }
  for (const m of [merge(renamed, mine), merge(mine, renamed)]) assert.strictEqual(m.accounts.find(a => a.id === 'ewallet').name, 'Grab');
  assert.deepStrictEqual(ids(merge(defaultState(), defaultState())), ['bank', 'ewallet', 'investment', 'cash']);
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
