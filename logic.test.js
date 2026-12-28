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

// Export / import. All settings below are made up.
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

function fakeSettings() {
  const s = L.emptySettings();
  s.accountLabels['Chase Checking'] = 'ch';
  s.accountLabels['Amex, "Gold"'] = 'cc';
  s.accountLabels.__proto__ = 'exclude'; // an account really named __proto__
  s.categoryAreas['Llama Rental'] = 'other';
  s.categoryAreas['=SUM(1)'] = 'shopping';
  s.categoryAreas.__proto__ = 'excluded';
  s.shelter.push(
    { label: 'Rent, "main"\r\nunit', amount: '1,500.00', area: 'housing' },
    { label: '-second rent', amount: '-5', area: 'housing' }, // invalid on purpose: kept as typed
    { label: "'quoted", amount: 'abc', area: 'unreconciled' },
    { label: '', amount: '', area: 'gas' },
  );
  s.income.gross = '80,000';
  s.income.taxes = '=1+1';
  s.income.hours = '37.5';
  return s;
}

function roundTrip(settings, data, meta = { commit: SHA_A, exportedAt: '2026-12-27T12:00:00.000Z' }) {
  return L.parseExport(L.parseCsv(L.serializeExport(settings, data, meta)));
}

test('export round-trips settings and fixture transactions exactly', () => {
  const settings = fakeSettings();
  const fixture = loadFixture();
  const r = roundTrip(settings, fixture);
  assert.equal(r.fatal, null);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.meta, { formatVersion: L.EXPORT_FORMAT_VERSION, commit: SHA_A, exportedAt: '2026-12-27T12:00:00.000Z' });
  assert.deepEqual(r.settings, settings);
  assert.equal(Object.getPrototypeOf(r.settings.accountLabels), null);
  assert.equal(r.settings.accountLabels.__proto__, 'exclude');
  assert.equal(r.settings.categoryAreas.__proto__, 'excluded');
  assert.deepEqual(r.transactions, fixture.transactions); // 16, same row numbers, days and cents
  assert.deepEqual(r.malformed, fixture.malformed); // row 13, amount "N/A"
});

test('export without transactions says so and imports none', () => {
  const csv = L.serializeExport(L.emptySettings(), null, { commit: 'unknown', exportedAt: 'x' });
  assert.match(csv, /\r\nmeta,transactions_included,no,/);
  assert.match(csv, /\r\nmeta,transaction_count,0,/);
  const r = L.parseExport(L.parseCsv(csv));
  assert.deepEqual(r.errors, []);
  assert.equal(r.transactions, null);
  assert.equal(r.meta.commit, 'unknown');
});

test('export text: CSV quoting, CRLF and the formula guard', () => {
  const s = L.emptySettings();
  s.shelter.push({ label: '-rent, "a"', amount: '-1500.00', area: 'housing' });
  const data = { transactions: [{ row: 2, day: d('2026-01-01'), cents: -150000, category: '@cat', account: '+acct' }], malformed: [] };
  const csv = L.serializeExport(s, data, { commit: SHA_A, exportedAt: 'x' });
  assert.ok(csv.endsWith('\r\n'));
  assert.ok(!/[^\r]\n/.test(csv.replace(/"[^"]*"/g, ''))); // every line ending outside quotes is CRLF
  // label and shelter amount are text, so each gets a leading '; the transaction amount and date never do
  assert.ok(csv.includes('\r\nshelter_entry,,\'-1500.00,"\'-rent, ""a""",housing,,,,,\r\n'));
  assert.ok(csv.includes("\r\ntransaction,,,,,2026-01-01,'@cat,'+acct,-1500.00,2\r\n"));
  const r = L.parseExport(L.parseCsv(csv));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.settings.shelter, s.shelter);
  assert.equal(r.transactions[0].cents, -150000);
  assert.equal(r.transactions[0].category, '@cat');
  assert.equal(r.transactions[0].account, '+acct');
});

test('protectText and unprotectText are exact inverses', () => {
  for (const s of ['', 'plain', '=SUM(1)', '+1', '-x', '@a', '\tt', '\rr', '\nn', "'", "''x", ' =x']) {
    assert.equal(L.unprotectText(L.protectText(s)), s);
  }
  assert.equal(L.protectText(' =x'), ' =x'); // a leading space is not a formula
  assert.equal(L.formatCents(-150000), '-1500.00');
  assert.equal(L.formatCents(5), '0.05');
  assert.equal(L.formatCents(0), '0.00');
  assert.equal(L.parseCents(L.formatCents(-1)), -1);
});

test('commitOf: a full SHA, or unknown when build-info.js is missing or odd', () => {
  assert.equal(L.commitOf({ commit: SHA_A }), SHA_A);
  assert.equal(L.commitOf(undefined), 'unknown'); // no build-info.js
  assert.equal(L.commitOf({ commit: 'abc123' }), 'unknown'); // short SHAs are not trusted
  assert.equal(L.commitOf({ commit: `${SHA_A}; rm -rf ~` }), 'unknown'); // never put into commands
  const csv = L.serializeExport(L.emptySettings(), null, { commit: L.commitOf(undefined), exportedAt: 'x' });
  assert.match(csv, /\r\nmeta,format_version,1,/);
  assert.match(csv, /\r\nmeta,commit,unknown,/);
});

test('compareVersions: format decides, commits are only reported', () => {
  const page = { formatVersion: 2, commit: SHA_B };
  assert.deepEqual(L.compareVersions({ formatVersion: 2, commit: SHA_B }, page), { format: 'same', commit: 'same', canImport: true });
  assert.deepEqual(L.compareVersions({ formatVersion: 2, commit: SHA_A }, page), { format: 'same', commit: 'different', canImport: true });
  assert.deepEqual(L.compareVersions({ formatVersion: 1, commit: SHA_A }, page), { format: 'older', commit: 'different', canImport: false });
  assert.deepEqual(L.compareVersions({ formatVersion: 3, commit: SHA_A }, page), { format: 'newer', commit: 'different', canImport: false });
  assert.deepEqual(L.compareVersions({ formatVersion: 2, commit: 'unknown' }, page), { format: 'same', commit: 'unknown', canImport: true });
  assert.equal(L.compareVersions({ formatVersion: 2, commit: SHA_A }, { formatVersion: 2, commit: 'unknown' }).commit, 'unknown');
});

test('a newer format is returned with meta only, and the commands name both SHAs', () => {
  const csv = L.serializeExport(L.emptySettings(), null, { commit: SHA_A, exportedAt: 'x' })
    .replace('meta,format_version,1,', 'meta,format_version,2,')
    .replace('record_type,key,value,', 'record_type,key,value,new_column,'); // a future format may add columns
  const r = L.parseExport(L.parseCsv(csv));
  assert.equal(r.fatal, null);
  assert.deepEqual(r.meta, { formatVersion: 2, commit: SHA_A, exportedAt: 'x' });
  assert.equal(r.settings, null);
  const cmds = L.migrationCommands(SHA_A, SHA_B);
  assert.ok(cmds.includes(`git checkout ${SHA_A}\n`));
  assert.ok(cmds.includes(`git diff ${SHA_A}..${SHA_B} -- logic.js app.js`));
  assert.ok(L.migrationCommands('unknown', SHA_B).includes('git checkout <file commit: unknown, see MIGRATING.md>'));
});

test('parseExport rejects files that are not exports', () => {
  const fixture = L.parseCsv(fs.readFileSync(path.join(__dirname, 'fixture.csv'), 'utf8'));
  assert.match(L.parseExport(fixture).fatal, /not a daily-spend export: its first column is not record_type/);
  assert.match(L.parseExport([]).fatal, /first column is not record_type/);
  const noMeta = [L.EXPORT_COLUMNS, ['account_label', '', 'ch', '', '', '', '', 'A', '', '']];
  assert.match(L.parseExport(noMeta).fatal, /no meta row with app daily-spend/);
  const noVersion = [L.EXPORT_COLUMNS, ['meta', 'app', 'daily-spend', '', '', '', '', '', '', '']];
  assert.match(L.parseExport(noVersion).fatal, /format_version meta row is missing/);
});

test('parseExport reports every bad row by number with a reason', () => {
  const records = L.parseCsv(L.serializeExport(fakeSettings(), loadFixture(), { commit: SHA_A, exportedAt: 'x' }));
  // Row n is records[n - 1]. Rows 1-7 are the header and meta; then 3 account labels (8-10),
  // 3 categories (11-13), 4 shelter entries (14-17), 3 income (18-20), 16 transactions (21-36).
  const col = (name) => L.EXPORT_COLUMNS.indexOf(name);
  const edit = (row, name, from, to) => {
    assert.equal(records[row - 1][col(name)], from);
    records[row - 1][col(name)] = to;
  };
  edit(8, 'value', 'ch', 'savings');
  edit(11, 'area', 'other', 'nowhere');
  edit(18, 'record_type', 'income', 'llama');
  edit(21, 'date', '2026-01-01', '2026-02-30');
  edit(22, 'amount', '-120.00', '1.234');
  edit(23, 'amount', '-6.50', '=1+1'); // a formula in a number column is just a bad amount
  const r = L.parseExport(records);
  assert.equal(r.fatal, null);
  assert.deepEqual(r.errors, [
    { row: 8, reason: 'type "savings" is not one of ch, cc, exclude' },
    { row: 11, reason: 'area "nowhere" is not one of gas, housing, shopping, coffee, auto, other, excluded' },
    { row: 18, reason: 'record_type "llama" is not one of meta, account_label, category_area, shelter_entry, income, transaction, malformed_row' },
    { row: 21, reason: 'date "2026-02-30" is not a valid YYYY-MM-DD date' },
    { row: 22, reason: 'amount "1.234" is not a number like -12.34' },
    { row: 23, reason: 'amount "=1+1" is not a number like -12.34' },
  ]);
});

test('parseExport: wrong field counts, stray columns, duplicates and counts that do not add up', () => {
  const head = L.serializeExport(L.emptySettings(), null, { commit: SHA_A, exportedAt: 'x' }).trimEnd();
  const csv = [
    head.replace('meta,transaction_count,0,', 'meta,transaction_count,1,'),
    'account_label,,ch,,,,,A,,',
    'account_label,,cc,,,,,A,,', // row 9
    'income,hours,40,,,,,,,',
    'income,hours,41,,,,,,,', // row 11
    'income,overtime,5,,,,,,,',
    'shelter_entry,,1,rent,housing,2026-01-01,,,,', // date is not a shelter column
    'shelter_entry,,1,rent', // too few fields
    `shelter_entry,,1,${'x'.repeat(101)},housing,,,,,`,
  ].join('\r\n');
  const r = L.parseExport(L.parseCsv(csv));
  assert.deepEqual(r.errors, [
    { row: 9, reason: 'account "A" appears more than once' },
    { row: 11, reason: 'income key "hours" appears more than once' },
    { row: 12, reason: 'income key "overtime" is not one of gross, taxes, benefits, retirement, other, hours' },
    { row: 13, reason: 'shelter_entry rows leave date blank' },
    { row: 14, reason: 'has 4 fields, expected 10' },
    { row: 15, reason: 'label is longer than 100 characters' },
    { row: null, reason: 'transaction_count is 1, but the file has 0 transaction rows' },
  ]);
  assert.deepEqual(r.settings.accountLabels, Object.assign(Object.create(null), { A: 'ch' }));
});

test('cleanSettings drops what parseExport reports, and keeps invalid shelter amounts as text', () => {
  const clean = L.cleanSettings({
    accountLabels: { A: 'ch', B: 'savings' },
    categoryAreas: { Rent: 'housing', X: 'nowhere' },
    shelter: [{ label: 'Rent', amount: '-5', area: 'housing' }, { label: 'Bad', amount: '1', area: 'moon' }, null],
    income: { gross: '80,000', hours: '1234567', overtime: '5' },
  });
  assert.deepEqual({ ...clean.accountLabels }, { A: 'ch' });
  assert.deepEqual({ ...clean.categoryAreas }, { Rent: 'housing' });
  assert.deepEqual(clean.shelter, [{ label: 'Rent', amount: '-5', area: 'housing' }]);
  assert.deepEqual({ ...clean.income }, { gross: '80,000' });
  assert.deepEqual(L.cleanSettings(null), L.emptySettings());
  assert.deepEqual(L.cleanSettings({ accountLabels: JSON.parse('{"__proto__":"cc"}') }).accountLabels.__proto__, 'cc');
});
