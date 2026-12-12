// Tests for the receipt text parser in index.html.
// Run with:  node tests/receipt-parser.test.js
// parseReceipt is read straight out of index.html (between the BEGIN/END markers),
// so these tests always check the code the app actually ships.
'use strict';
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const begin = html.indexOf('// BEGIN parseReceipt');
const end = html.indexOf('// END parseReceipt');
if (begin < 0 || end < 0) throw new Error('parseReceipt markers not found in index.html');
const parseReceipt = new Function(
  'const pad = n => String(n).padStart(2, "0");\n'
  + 'const round = (n, dp) => Math.round(n * 10 ** dp) / 10 ** dp;\n'
  + html.slice(begin, end) + '\nreturn parseReceipt;',
)();

const TODAY = '2026-12-12';
let failed = 0;
function t(name, text, expected, today = TODAY) {
  const got = parseReceipt(text, today);
  const wrong = Object.keys(expected).filter(k => got[k] !== expected[k]);
  if (wrong.length) {
    failed++;
    console.log(`FAIL ${name}\n     expected ${JSON.stringify(expected)}\n     got      ${JSON.stringify(got)}`);
  } else {
    console.log(`PASS ${name}`);
  }
}

// ---------- Totals, merchants and general receipts ----------
t('grocery: subtotal/rounding/cash/change', `MYDIN MOHAMED HOLDINGS BHD (123456-X)
Lot 1234, Jalan Kebun, 41000 Klang
Tel: 03-3345 6789
TAX INVOICE
Date: 10/12/2026 Time: 14:22
Milo 1kg        1  23.90
Gardenia Bread  2   8.40
SUBTOTAL           32.30
SST 6%              0.00
ROUNDING           -0.00
TOTAL              32.30
CASH               50.00
CHANGE             17.70`, { amount: 32.30, date: '2026-12-10', merchant: 'MYDIN MOHAMED HOLDINGS BHD' });

t('restaurant: grand total, 12-Dec-2026', `Restoran Nasi Kandar Pelita
No. 149, Jalan Ampang
12-Dec-2026 19:45  Table 7
Nasi Kandar Ayam   15.50
Teh Tarik           3.20
Sub Total          18.70
Service Charge 10%  1.87
SST 6%              1.12
Grand Total        21.69
Visa              21.69`, { amount: 21.69, date: '2026-12-12', merchant: 'Restoran Nasi Kandar Pelita' });

t('OCR errors: T0TAL, 2O26, value on next line', `SPEEDMART 99
Tarikh: 2O/11/2O26
Roti 2.50
T0TAL RM
12.5O
TUNAI 20.00`, { amount: 12.50, date: '2026-11-20', merchant: 'SPEEDMART 99' });

// ISO dates (YYYY-MM-DD) are not an accepted format, so no date is taken.
t('total after rounding beats total; ISO date not accepted', `PETRONAS JALAN DUTA
2026-09-03 08:10
TOTAL 45.53
ROUNDING ADJ -0.03
TOTAL AFTER ROUNDING 45.50`, { amount: 45.50, date: null, merchant: 'PETRONAS JALAN DUTA' });

// Two-digit years are not accepted (that is how "1-2-22" became 1 Feb 2022).
t('no total -> null; 2-digit year not accepted', `KEDAI RUNCIT AH SENG
03/12/26
Gula 1kg 2.85
Minyak 5kg 29.90
Thank you`, { amount: null, date: null, merchant: 'KEDAI RUNCIT AH SENG' });

t('thousands separator, DD.MM.YYYY', `AEON BIG
Date 01.06.2026
Grand Total RM 1,234.50`, { amount: 1234.50, date: '2026-06-01', merchant: 'AEON BIG' });

t('far-future date ignored, total qty excluded', `GUARDIAN
Printed 15/12/2027
Total Qty: 3
Total Items 3
Nett Total 56.70`, { amount: 56.70, date: null, merchant: 'GUARDIAN' });

t('Malay: Jumlah, "5 Dis 2026"', `Kedai Makan Mak Cik
5 Dis 2026
Jumlah Bayaran: RM 9.00`, { amount: 9.00, date: '2026-12-05', merchant: 'Kedai Makan Mak Cik' });

// Dates are read day first; a month-first date like 12/25/2025 is not accepted.
t('US month-first date not accepted', `7-ELEVEN
12/25/2025 10:00
TOTAL 7.80`, { amount: 7.80, date: null, merchant: '7-ELEVEN' });

t('empty text', ``, { amount: null, date: null, merchant: '' });

t('real OCR output with noise line (no total)',
  'eee\nKEDAI RUNCIT AH SENG\n03/12/2026\nGula lkg 2.6\nMinyak 5kg 29.90\nBeras 10kg 32.00\nThank you\nI —',
  { amount: null, date: '2026-12-03', merchant: 'KEDAI RUNCIT AH SENG' });

t('short brand name kept', `KFC\nTOTAL 19.90`, { amount: 19.90, merchant: 'KFC' });

// ---------- Date detection ----------
// The reported bug: the unit number "1-2-22" on the address line was read as 1 Feb 2022.
t('BUG: Order Time 11-12-2026 wins over address "1-2-22 Apartment"', `Nasi Lemak Wanjo
1-2-22 Apartment Sri Bayu, Jalan Ampang
50450 Kuala Lumpur
Order Time 11-12-2026 19:42
Order No: 10234
Nasi Lemak Ayam      1   14.90
Teh O Ais            1    3.50
Delivery Fee              5.00
Total               RM 23.40
Paid by Card        RM 23.40`, { amount: 23.40, date: '2026-12-11', merchant: 'Nasi Lemak Wanjo' });

t('address line with a full date-like number is ignored', `Kedai Kopi Hainan
Unit 12-03-2026, Block B
TOTAL 8.00`, { date: null });

t('date-like part of a longer number is ignored', `Ref 11-12-2026-0042
Invoice 0011-12-2026
TOTAL 8.00`, { date: null });

t('labelled date preferred over an earlier unlabelled one', `ABC Hardware
Printed 01/12/2026
Payment Time: 09/12/2026 10:15
TOTAL 50.00`, { date: '2026-12-09' });

t('label on one line, date on the next', `Grab Food
Order Time
08 Dec 2026 12:30
Total RM 31.20`, { date: '2026-12-08' });

t('"No" on the same line as a label does not hide the date', `Kedai Buku Ilmu
Receipt No: 1234  Date: 05/12/2026
TOTAL 12.00`, { date: '2026-12-05' });

t('Paid label with month name', `Cafe Latte Co
Paid 3 December 2026, 8:02 pm
Total 18.00`, { date: '2026-12-03' });

t('Tarikh label, DD/MM/YYYY', `Pasar Mini Ehsan
Tarikh: 30/11/2026
Jumlah RM 7.20`, { date: '2026-11-30' });

t('year older than 3 years rejected', `Old Shop
Date: 11/12/2023
TOTAL 5.00`, { date: null });

t('date exactly 3 years ago accepted', `Old Shop
Date: 12/12/2023
TOTAL 5.00`, { date: '2023-12-12' });

t('2 days ahead accepted (clock/timezone drift)', `Night Market
Date: 14/12/2026
TOTAL 5.00`, { date: '2026-12-14' });

t('4 days ahead rejected', `Night Market
Date: 16/12/2026
TOTAL 5.00`, { date: null });

t('invalid calendar date rejected (31/11)', `Some Shop
Date: 31/11/2026
TOTAL 5.00`, { date: null });

t('a word that only looks like a month is not a date', `Some Shop
Paid 12 Decal 2026
TOTAL 5.00`, { date: null });

console.log(failed ? `\n${failed} failed` : '\nAll tests passed');
process.exit(failed ? 1 : 0);
