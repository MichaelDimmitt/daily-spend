'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('./logic.js');

const d = L.parseDate;
const FIXTURE_LABELS = { 'Chase Checking': 'ch', 'Amex Gold': 'cc' }; // Venmo left unlabeled on purpose

function loadFixture() {
  return L.readTransactions(L.parseCsv(fs.readFileSync(path.join(__dirname, 'fixture.csv'), 'utf8')));
}

test('parseCsv handles quoted commas, doubled quotes, newlines, CRLF and a BOM', () => {
  const text = '﻿a,b,c\r\n"x, y","say ""hi""","line1\r\nline2"\r\nplain,,end\r\n';
  assert.deepEqual(L.parseCsv(text), [
    ['a', 'b', 'c'],
    ['x, y', 'say "hi"', 'line1\r\nline2'],
    ['plain', '', 'end'],
  ]);
});

test('parseCsv keeps a last row with no trailing newline and rejects an unclosed quote', () => {
  assert.deepEqual(L.parseCsv('a,b\n1,2'), [['a', 'b'], ['1', '2']]);
  assert.throws(() => L.parseCsv('a,b\n"oops,2\n'), /Row 2/);
});

test('parseDate accepts real calendar dates only', () => {
  assert.equal(L.formatDate(d('2026-01-10')), '2026-01-10');
  assert.equal(d('2026-02-30'), null);
  assert.equal(d('01/10/2026'), null);
  assert.notEqual(d('2024-02-29'), null);
});

test('daysInclusive counts both ends and empty days', () => {
  assert.equal(L.daysInclusive(d('2026-01-01'), d('2026-01-10')), 10);
  assert.equal(L.daysInclusive(d('2026-01-05'), d('2026-01-05')), 1);
  assert.equal(L.daysInclusive(d('2024-02-28'), d('2024-03-01')), 3); // leap day
  assert.equal(L.daysInclusive(d('2026-03-07'), d('2026-03-09')), 3); // US DST change on 03-08
  assert.equal(L.daysInclusive(d('2026-01-01'), d('2026-12-31')), 365);
});

test('parseCents uses integer cents', () => {
  assert.equal(L.parseCents('-12.34'), -1234);
  assert.equal(L.parseCents('0.1'), 10);
  assert.equal(L.parseCents('20'), 2000);
  assert.equal(L.parseCents('-0.00'), 0);
  assert.equal(L.parseCents('N/A'), null);
  assert.equal(L.parseCents('1.234'), null);
});

test('readTransactions matches columns by name and lists what is missing', () => {
  const r = L.readTransactions([['Amount', 'Account', 'Category', 'Date'], ['-1.00', 'A', 'Rent', '2026-01-01']]);
  assert.deepEqual(r.transactions, [{ row: 2, day: d('2026-01-01'), cents: -100, category: 'Rent', account: 'A' }]);

  const bad = L.readTransactions([['Date', 'Merchant', 'Amount']]);
  assert.deepEqual(bad.missing, ['Category', 'Account']);
  assert.deepEqual(bad.headers, ['Date', 'Merchant', 'Amount']);
});

test('fixture: malformed rows are reported by row number', () => {
  const r = loadFixture();
  assert.equal(r.dataRows, 17);
  assert.equal(r.transactions.length, 16);
  assert.deepEqual(r.malformed, [{ row: 13, reason: 'amount "N/A" is not a number like -12.34' }]);
});

test('fixture totals match the hand-worked numbers', () => {
  const { transactions } = loadFixture();
  const s = L.summarize(transactions, { start: d('2026-01-01'), end: d('2026-01-10'), accountLabels: FIXTURE_LABELS });
  const area = (id) => s.areas.find((a) => a.id === id);

  assert.equal(s.days, 10);
  // Housing: rent 1500.00 (ch)
  assert.equal(area('housing').cents, 150000);
  // Gas + electric: 120.00 (ch)
  assert.equal(area('gas').cents, 12000);
  // Shopping: 80.00 spend - 20.00 refund = 60.00 (cc)
  assert.equal(area('shopping').cents, 6000);
  // Coffee: 6.50 cc + 4.25 ch = 10.75 -> 39.5% / 60.5% -> 40% ch, 60% cc
  assert.equal(area('coffee').cents, 1075);
  assert.equal(L.formatSplit(area('coffee').split), '40% ch, 60% cc');
  // Auto maintenance: 60.00 (cc)
  assert.equal(area('auto').cents, 6000);
  assert.equal(L.formatSplit(area('auto').split), '100% cc');
  // Everything else: Restaurants & Bars 45.00 cc + 30.00 Venmo + 15.50 ch, Llama Rental (unknown) 25.00 cc = 115.50
  assert.equal(area('other').cents, 11550);
  assert.deepEqual(area('other').byType, { ch: 1550, cc: 7000, unlabeled: 3000 });
  assert.deepEqual(area('other').categories, [
    { category: 'Restaurants & Bars', cents: 9050 },
    { category: 'Llama Rental', cents: 2500 },
  ]);
  // 13.42 / 60.61 / 25.97 -> floors 13/60/25, the two largest remainders get +1
  assert.equal(L.formatSplit(area('other').split), '13% ch, 61% cc, 26% unlabeled');

  // Overall: 1500 + 120 + 60 + 10.75 + 60 + 115.50 = 1866.25 -> 186.625/day
  // ch 1639.75 (87.86%), cc 196.50 (10.53%), unlabeled 30.00 (1.61%) -> floors 87/10/1, +1 to ch and unlabeled
  assert.equal(s.overall.cents, 186625);
  assert.deepEqual(s.overall.byType, { ch: 163975, cc: 19650, unlabeled: 3000 });
  assert.equal(L.formatSplit(s.overall.split), '88% ch, 10% cc, 2% unlabeled');
  assert.equal(L.formatMoney(s.overall.cents / s.days), '$186.63');
  assert.ok(s.balanced);
  assert.equal(s.areaSum, s.overall.cents);
});

test('fixture: card payments, transfers, paychecks and positive unknown categories are excluded', () => {
  const { transactions } = loadFixture();
  const s = L.summarize(transactions, { start: d('2026-01-01'), end: d('2026-01-10'), accountLabels: FIXTURE_LABELS });
  const byName = Object.fromEntries(s.categories.map((c) => [c.category, c]));
  for (const name of ['Credit Card Payment', 'Transfer', 'Paychecks']) assert.equal(byName[name].area, 'excluded');
  assert.deepEqual(
    s.unknown.map(({ category, cents, area }) => ({ category, cents, area })).sort((a, b) => a.category.localeCompare(b.category)),
    [
      { category: 'Llama Rental', cents: -2500, area: 'other' },
      { category: 'Reimbursement', cents: 4000, area: 'excluded' },
    ]
  );
});

test('excluded accounts and the period window drop transactions', () => {
  const { transactions } = loadFixture();
  const s = L.summarize(transactions, {
    start: d('2026-01-03'),
    end: d('2026-01-04'),
    accountLabels: { ...FIXTURE_LABELS, 'Amex Gold': 'exclude' },
  });
  assert.equal(s.days, 2);
  assert.equal(s.overall.cents, 0);
});

test('standard Monarch categories are mapped; Uncategorized and Travel & Vacation are not', () => {
  assert.equal(L.DEFAULT_CATEGORY_AREAS['Auto Maintenance'], 'auto');
  assert.equal(L.DEFAULT_CATEGORY_AREAS['Groceries'], 'other');
  assert.equal(L.DEFAULT_CATEGORY_AREAS['Gas'], 'other'); // car fuel, not the home utility
  assert.equal(L.DEFAULT_CATEGORY_AREAS['Gas & Electric'], 'gas');
  assert.ok(!Object.hasOwn(L.DEFAULT_CATEGORY_AREAS, 'Uncategorized'));
  assert.ok(!Object.hasOwn(L.DEFAULT_CATEGORY_AREAS, 'Travel & Vacation'));
});

test('a refund bigger than spending switches the split to dollars', () => {
  const t = (cents, account) => ({ row: 2, day: d('2026-01-01'), cents, category: 'Shopping', account });
  const s = L.summarize([t(-1000, 'C'), t(3000, 'K')], {
    start: d('2026-01-01'),
    end: d('2026-01-01'),
    accountLabels: { C: 'ch', K: 'cc' },
  });
  const shopping = s.areas.find((a) => a.id === 'shopping');
  assert.equal(shopping.cents, -2000);
  assert.equal(shopping.split.mode, 'dollars');
  assert.equal(L.formatSplit(shopping.split), '$10.00 ch, -$30.00 cc');
});

test('percentages always add up to 100', () => {
  const s = L.split({ ch: 1, cc: 1, unlabeled: 1 });
  assert.equal(s.parts.reduce((sum, p) => sum + p.pct, 0), 100);
});

test('areas that do not add up to Overall are flagged', () => {
  const { transactions } = loadFixture();
  const s = L.summarize(transactions, {
    start: d('2026-01-01'),
    end: d('2026-01-10'),
    accountLabels: FIXTURE_LABELS,
    categoryAreas: { ...L.DEFAULT_CATEGORY_AREAS, Rent: 'no-such-area' },
  });
  assert.equal(s.balanced, false);
});
