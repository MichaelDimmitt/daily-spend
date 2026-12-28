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

test('prorateMonthly: part of one month', () => {
  // $2,000 over 2026-01-01..10: 200000 x 10/31 = 64516.13 -> 64516 cents; / 10 days = $64.52/day
  const cents = L.prorateMonthly(200000, d('2026-01-01'), d('2026-01-10'));
  assert.equal(cents, 64516);
  assert.equal(L.formatMoney(cents / 10), '$64.52');
});

test('prorateMonthly: each month is prorated by its own length', () => {
  // 2026-01-25..02-03: Jan 7/31 + Feb 3/28 = (1400000 x 28 + 600000 x 31) / 868 = 57800000 / 868 = 66589.86 -> 66590
  assert.equal(L.prorateMonthly(200000, d('2026-01-25'), d('2026-02-03')), 66590);
  // 2026-01-15..03-10: Jan 17/31 + all of Feb + Mar 10/31 = 200000 + 200000 x 27/31 = 374193.55 -> 374194
  assert.equal(L.prorateMonthly(200000, d('2026-01-15'), d('2026-03-10')), 374194);
});

test('prorateMonthly: a whole month is exactly the monthly amount, leap February included', () => {
  assert.equal(L.prorateMonthly(200000, d('2028-02-01'), d('2028-02-29')), 200000);
  assert.equal(L.prorateMonthly(200000, d('2026-02-01'), d('2026-02-28')), 200000);
  // half a cent rounds up: 1 cent x 15/30 = 0.5 -> 1
  assert.equal(L.prorateMonthly(1, d('2026-04-01'), d('2026-04-15')), 1);
});

test('parseShelterAmount rejects negatives, non-numbers and extra decimals with a reason', () => {
  assert.deepEqual(L.parseShelterAmount(' 1200 '), { cents: 120000 });
  assert.deepEqual(L.parseShelterAmount('0.5'), { cents: 50 });
  assert.match(L.parseShelterAmount('-5').error, /negative/);
  assert.match(L.parseShelterAmount('abc').error, /not a number/);
  assert.match(L.parseShelterAmount('1.234').error, /2 decimal places/);
  assert.match(L.parseShelterAmount('').error, /enter a monthly amount/);
  assert.deepEqual(L.parseShelterAmount('1,200'), { cents: 120000 });
  assert.deepEqual(L.parseShelterAmount('123,456.7'), { cents: 12345670 });
  assert.match(L.parseShelterAmount('1,20').error, /misplaced comma/); // not 120, could be a decimal comma
  assert.match(L.parseShelterAmount('1200,00').error, /misplaced comma/);
  assert.match(L.parseShelterAmount(',200').error, /misplaced comma/);
  assert.match(L.parseShelterAmount('1,200.505').error, /2 decimal places/);
  assert.match(L.parseShelterAmount('1000000.01').error, /over \$1,000,000\.00/);
});

const SHELTER = [
  { label: 'Apartment A rent', cents: 200000, area: 'housing' },
  { label: 'Apartment B rent', cents: 120000, area: 'housing' },
  { label: 'Electric', cents: 12000, area: 'gas' },
  { label: 'Trash fee', cents: 3000, area: 'unreconciled' },
];

test('summarizeShelter: two rents add up in Housing; Not reconciled counts in the total', () => {
  const s = L.summarizeShelter(SHELTER, d('2026-01-01'), d('2026-01-10'));
  const area = (id) => s.areas.find((a) => a.id === id);
  assert.equal(s.days, 10);
  // 200000 x 10/31 = 64516.13 -> 64516; 120000 x 10/31 = 38709.68 -> 38710
  assert.deepEqual(s.entries.map((e) => e.cents), [64516, 38710, 3871, 968]);
  assert.equal(area('housing').monthlyCents, 320000);
  assert.equal(area('housing').cents, 103226);
  assert.equal(area('housing').count, 2);
  // 12000 x 10/31 = 3870.97 -> 3871; 3000 x 10/31 = 967.74 -> 968
  assert.equal(area('gas').cents, 3871);
  assert.equal(area('unreconciled').cents, 968);
  // 103226 + 3871 + 968
  assert.equal(s.cents, 108065);
});

test('reconcileShelter against the fixture: Housing 1500.00 and Gas + electric 120.00 over 10 days', () => {
  const { transactions } = loadFixture();
  const report = L.summarize(transactions, { start: d('2026-01-01'), end: d('2026-01-10'), accountLabels: FIXTURE_LABELS });
  const r = L.reconcileShelter(L.summarizeShelter(SHELTER, d('2026-01-01'), d('2026-01-10')), report);
  // Not reconciled is left out of the comparison
  assert.deepEqual(r.map((a) => a.id), ['housing', 'gas']);
  // Housing: 150000 - 103226 = 46774 -> transactions are $46.77/day higher than entered
  assert.deepEqual(r[0], { id: 'housing', label: 'Housing', enteredCents: 103226, transactionCents: 150000, differenceCents: 46774, status: 'both' });
  assert.equal(L.formatMoney(r[0].differenceCents / 10), '$46.77');
  // Gas + electric: 12000 - 3871 = 8129 -> $8.13/day higher
  assert.deepEqual(r[1], { id: 'gas', label: 'Gas + electric', enteredCents: 3871, transactionCents: 12000, differenceCents: 8129, status: 'both' });
});

test('reconcileShelter says when one side is empty', () => {
  const { transactions } = loadFixture();
  const report = L.summarize(transactions, { start: d('2026-01-01'), end: d('2026-01-10'), accountLabels: FIXTURE_LABELS });
  const onlyGas = L.reconcileShelter(L.summarizeShelter([SHELTER[2]], d('2026-01-01'), d('2026-01-10')), report);
  assert.equal(onlyGas[0].status, 'no-entries'); // fixture has rent, no Housing entry
  const empty = L.summarize([], { start: d('2026-01-01'), end: d('2026-01-10') });
  const noTx = L.reconcileShelter(L.summarizeShelter(SHELTER, d('2026-01-01'), d('2026-01-10')), empty);
  assert.deepEqual(noTx.map((a) => a.status), ['no-transactions', 'no-transactions']);
  const neither = L.reconcileShelter(L.summarizeShelter([], d('2026-01-01'), d('2026-01-10')), empty);
  assert.deepEqual(neither.map((a) => a.status), ['neither', 'neither']);
});

test('incomeRates: $80,000 a year at 40 hours a week', () => {
  const r = L.incomeRates(L.parseYearlyPay('80,000').cents, 40);
  assert.equal(L.formatMoney(r.year), '$80,000.00');
  // 80000 / 12 = 6666.666...
  assert.equal(L.formatMoney(r.month), '$6,666.67');
  // 80000 / 365 = 219.178...
  assert.equal(L.formatMoney(r.day), '$219.18');
  // 80000 / (40 x 52 = 2080) = 38.4615...
  assert.equal(L.formatMoney(r.hour), '$38.46');
  // 37.5 h: 80000 / 1950 = 41.0256...
  assert.equal(L.formatMoney(L.incomeRates(8000000, 37.5).hour), '$41.03');
});

test('parseYearlyPay and parseHoursPerWeek reject bad input with a reason', () => {
  assert.match(L.parseYearlyPay('').error, /enter a yearly amount/);
  assert.match(L.parseYearlyPay('-1').error, /negative/);
  assert.match(L.parseYearlyPay('100,000,000.01').error, /over \$100,000,000\.00 a year/);
  assert.deepEqual(L.parseHoursPerWeek('37.5'), { hours: 37.5 });
  assert.match(L.parseHoursPerWeek('0').error, /more than 0/);
  assert.match(L.parseHoursPerWeek('169').error, /168/);
  assert.match(L.parseHoursPerWeek('forty').error, /not a number/);
});

test('incomeLeftover: gross minus the optional deductions', () => {
  // 80000 - (16000 taxes + 3000 benefits + 4800 retirement) = 56200; other left blank counts as 0
  const r = L.incomeLeftover(8000000, { taxes: 1600000, benefits: 300000, retirement: 480000 });
  assert.deepEqual(r, { deductionsCents: 2380000, leftoverCents: 5620000 });
  const rates = L.incomeRates(r.leftoverCents, 40);
  assert.equal(L.formatMoney(rates.month), '$4,683.33'); // 56200 / 12 = 4683.333...
  assert.equal(L.formatMoney(rates.hour), '$27.02'); // 56200 / 2080 = 27.0192...
  // deductions bigger than gross go negative rather than being hidden
  assert.equal(L.incomeLeftover(100000, { taxes: 150000 }).leftoverCents, -50000);
});
