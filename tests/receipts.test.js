// Tests for receipt photo records, file names and the year-end zip in index.html.
// Run with:  node tests/receipts.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('  /* ================= Constants');
const end = html.indexOf('  function load()');
if (begin < 0 || end < begin) throw new Error('State code not found in index.html');
const { normalize, merge, receiptGroups, photoFileName, uniqueName, crc32, zipParts } = new Function(
  `${html.slice(begin, end)}\nreturn { normalize, merge, receiptGroups, photoFileName, uniqueName, crc32, zipParts };`)();

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
const exp = extra => ({ id: 'e', date: '2026-12-10', amount: 85, category: 'health', note: 'Klinik Aman', taxRelief: true, updatedAt: 10, ...extra });
const photo = extra => ({ id: 'rcpt-1', expenseId: 'e', type: 'image/jpeg', createdAt: 10, updatedAt: 10, ...extra });
const ids = s => s.receipts.map(p => p.id);

t('older data has no photos, and bad or orphaned records are dropped', () => {
  assert.deepStrictEqual(normalize({ expenses: [exp()] }).receipts, []);
  assert.deepStrictEqual(ids(normalize({ expenses: [exp()], receipts: [photo(), photo(), photo({ id: "x' or 1" }), photo({ id: 'rcpt-2', expenseId: 'gone' })] })), ['rcpt-1']);
});
t('photos from two devices are combined, and survive a copy from an older version', () => {
  const a = normalize({ expenses: [exp()], receipts: [photo()] }), b = normalize({ expenses: [exp()], receipts: [photo({ id: 'rcpt-2' })] });
  for (const m of [merge(a, b), merge(b, a)]) assert.deepStrictEqual(ids(m).sort(), ['rcpt-1', 'rcpt-2']);
  assert.deepStrictEqual(ids(merge(normalize({ expenses: [exp()] }), a)), ['rcpt-1']);
});
t('a deleted photo, or a photo of a deleted expense, stays deleted', () => {
  const a = normalize({ expenses: [exp()], receipts: [photo()] });
  for (const other of [{ expenses: [exp()], deleted: { 'rcpt-1': 20 } }, { deleted: { e: 20 } }]) {
    const b = normalize(other);
    for (const m of [merge(a, b), merge(b, a)]) { assert.deepStrictEqual(m.receipts, []); assert.ok(m.deleted['rcpt-1']); }
  }
});
t('every tax relief entry is listed by year and category, with or without photos', () => {
  const g = receiptGroups([exp(), exp({ id: 'f', date: '2027-01-02', category: 'food' }), exp({ id: 'n', taxRelief: false }), exp({ id: 'none' })],
    [photo({ id: 'rcpt-b', createdAt: 12 }), photo(), photo({ id: 'rcpt-f', expenseId: 'f' }), photo({ id: 'rcpt-n', expenseId: 'n' })]);
  assert.deepStrictEqual(g.map(y => [y.year, y.groups.map(c => [c.category, c.items.map(i => i.photos.map(p => p.id))])]),
    [[2027, [['food', [['rcpt-f']]]]], [2026, [['health', [['rcpt-1', 'rcpt-b'], []]]]]]);
});
t('file names are readable, safe and unique', () => {
  const name = (note, i = 0, n = 1) => photoFileName(exp({ note }), 'Health', photo(), i, n);
  assert.strictEqual(name('Klinik Aman'), '2026-12-10_Klinik-Aman_RM85.00.jpg');
  assert.strictEqual(name('../../a:b*?', 1, 2), '2026-12-10_a-b_RM85.00_2.jpg');
  assert.strictEqual(name(''), '2026-12-10_Health_RM85.00.jpg');
  assert.strictEqual(name('诊所'), '2026-12-10_诊所_RM85.00.jpg');
  const used = new Set();
  assert.deepStrictEqual(['a.jpg', 'A.jpg', 'a.jpg'].map(n => uniqueName(n, used)), ['a.jpg', 'A (2).jpg', 'a (3).jpg']);
});
t('the zip has the right checksums, sizes and offsets', () => {
  const enc = s => new TextEncoder().encode(s);
  assert.strictEqual(crc32(enc('123456789')), 0xCBF43926);
  const zip = Buffer.concat(zipParts([{ name: 'a.csv', data: enc('hello') }, { name: '诊所.jpg', data: new Uint8Array(3000).fill(7) }]).map(p => Buffer.from(p)));
  const eocd = zip.length - 22;
  assert.strictEqual(zip.readUInt32LE(eocd), 0x06054B50);
  assert.strictEqual(zip.readUInt16LE(eocd + 10), 2);
  let at = zip.readUInt32LE(eocd + 16);
  assert.strictEqual(at + zip.readUInt32LE(eocd + 12), eocd);
  for (const want of ['a.csv', '诊所.jpg']) {
    const len = zip.readUInt16LE(at + 28), local = zip.readUInt32LE(at + 42), size = zip.readUInt32LE(at + 24);
    assert.strictEqual(zip.subarray(at + 46, at + 46 + len).toString(), want);
    assert.strictEqual(zip.readUInt32LE(local), 0x04034B50);
    assert.strictEqual(crc32(zip.subarray(local + 30 + len, local + 30 + len + size)), zip.readUInt32LE(at + 16));
    at += 46 + len;
  }
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
