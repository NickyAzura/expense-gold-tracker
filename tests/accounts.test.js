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
const { normalize, merge } = new Function(html.slice(begin, end) + '\nreturn { normalize, merge };')();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const ids = s => s.accounts.map(a => a.id);
const bal = (account, month, balance, updatedAt = 10) => ({ account, month, balance, updatedAt });

t('data from before editable accounts gets the starting accounts and keeps its balances', () => {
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

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
