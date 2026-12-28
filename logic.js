'use strict';
// Pure functions shared by the page (classic script) and the tests (Node).

const REQUIRED_COLUMNS = ['Date', 'Category', 'Account', 'Amount'];
const ROW_LIMIT = 10000; // Monarch's reported download limit
const TYPES = ['ch', 'cc', 'unlabeled'];

const AREAS = [
  { id: 'gas', label: 'Gas + electric' },
  { id: 'housing', label: 'Housing' },
  { id: 'shopping', label: 'Shopping' },
  { id: 'coffee', label: 'Coffee shops' },
  { id: 'auto', label: 'Auto maintenance' },
  { id: 'other', label: 'Everything else' },
  { id: 'excluded', label: 'Excluded' },
];
const SPEND_AREAS = AREAS.filter((a) => a.id !== 'excluded');

const DEFAULT_CATEGORY_AREAS = {
  'Gas & Electric': 'gas',
  Rent: 'housing',
  Mortgage: 'housing',
  Shopping: 'shopping',
  'Coffee Shops': 'coffee',
  'Auto Maintenance': 'auto',
  Transfer: 'excluded',
  'Credit Card Payment': 'excluded',
  'Balance Adjustments': 'excluded',
  Paychecks: 'excluded',
  Interest: 'excluded',
  'Business Income': 'excluded',
  'Other Income': 'excluded',
};

// Monarch's other standard spending categories, so only names it has never
// seen get flagged. Left unmapped on purpose: Uncategorized, Travel & Vacation.
for (const c of [
  'Groceries', 'Restaurants & Bars',
  'Gas', 'Auto Payment', 'Public Transit', 'Parking & Tolls', 'Taxi & Ride Shares',
  'Home Improvement', 'Garbage', 'Water', 'Internet & Cable', 'Phone',
  'Entertainment & Recreation', 'Personal', 'Pets', 'Fun Money',
  'Clothing', 'Furniture & Housewares', 'Electronics',
  'Child Care', 'Child Activities', 'Student Loans', 'Education',
  'Medical', 'Dentist', 'Fitness', 'Haircuts & Grooming',
  'Loan Repayment', 'Financial & Legal Services', 'Financial Fees', 'Cash & ATM', 'Insurance', 'Taxes',
  'Gift', 'Charity', 'Check', 'Miscellaneous',
]) DEFAULT_CATEGORY_AREAS[c] = 'other';

// RFC 4180-style parser: quoted commas, doubled quotes, newlines inside quotes,
// CRLF / LF / CR line endings, and a leading BOM. Returns an array of records.
function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records = [];
  let record = [];
  let field = '';
  let inQuotes = false;
  let quoteStartRow = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else inQuotes = false;
    } else if (c === '"' && field === '') {
      inQuotes = true;
      quoteStartRow = records.length + 1;
    } else if (c === ',') {
      record.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (inQuotes) throw new Error(`Row ${quoteStartRow} has a quote that is never closed.`);
  if (field !== '' || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
}

// "YYYY-MM-DD" -> integer day number (days since 1970-01-01), or null.
// Uses UTC only so there is never a time zone shift.
function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s).trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms / 86400000;
}

function formatDate(day) {
  return new Date(day * 86400000).toISOString().slice(0, 10);
}

// Calendar days from start to end, counting both ends.
function daysInclusive(start, end) {
  return end - start + 1;
}

// "-12.34" -> -1234 integer cents, or null.
function parseCents(s) {
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(String(s).trim());
  if (!m) return null;
  const cents = Number(m[2]) * 100 + Number((m[3] || '').padEnd(2, '0'));
  return m[1] && cents ? -cents : cents;
}

// Records (header first) -> transactions, matching columns by name.
function readTransactions(records) {
  const headers = (records[0] || []).map((h) => h.trim());
  const index = {};
  headers.forEach((h, i) => {
    const key = h.toLowerCase();
    if (!Object.hasOwn(index, key)) index[key] = i;
  });
  const missing = REQUIRED_COLUMNS.filter((c) => !Object.hasOwn(index, c.toLowerCase()));
  const result = { headers, missing, transactions: [], malformed: [], dataRows: 0 };
  if (missing.length) return result;

  const col = (row, name) => row[index[name.toLowerCase()]].trim();
  for (let r = 1; r < records.length; r++) {
    const row = records[r];
    const rowNumber = r + 1; // header is row 1
    if (row.every((f) => f.trim() === '')) continue; // blank line, not a transaction
    result.dataRows++;
    const bad = (reason) => result.malformed.push({ row: rowNumber, reason });
    if (row.length !== headers.length) {
      bad(`has ${row.length} fields, expected ${headers.length}`);
      continue;
    }
    const day = parseDate(col(row, 'Date'));
    const cents = parseCents(col(row, 'Amount'));
    const category = col(row, 'Category');
    const account = col(row, 'Account');
    if (day === null) bad(`date "${col(row, 'Date')}" is not a valid YYYY-MM-DD date`);
    else if (cents === null) bad(`amount "${col(row, 'Amount')}" is not a number like -12.34`);
    else if (!category) bad('category is blank');
    else if (!account) bad('account is blank');
    else result.transactions.push({ row: rowNumber, day, cents, category, account });
  }
  return result;
}

// Shares of a by-type total. Percentages (largest remainder, sum to 100) when
// every share is >= 0 and the total is > 0; otherwise dollar amounts.
function split(byType) {
  const parts = TYPES.filter((t) => byType[t] !== 0).map((t) => ({ type: t, cents: byType[t] }));
  const total = parts.reduce((s, p) => s + p.cents, 0);
  if (total <= 0 || parts.some((p) => p.cents < 0)) return { mode: 'dollars', parts };
  for (const p of parts) {
    p.pct = Math.floor((p.cents * 100) / total);
    p.rem = (p.cents * 100) % total;
  }
  let left = 100 - parts.reduce((s, p) => s + p.pct, 0);
  for (const p of [...parts].sort((a, b) => b.rem - a.rem)) {
    if (left-- <= 0) break;
    p.pct++;
  }
  return { mode: 'percent', parts: parts.map(({ type, cents, pct }) => ({ type, cents, pct })) };
}

function summarize(transactions, { start, end, accountLabels = {}, categoryAreas = DEFAULT_CATEGORY_AREAS }) {
  const days = daysInclusive(start, end);
  const inPeriod = transactions.filter(
    (t) => t.day >= start && t.day <= end && accountLabels[t.account] !== 'exclude'
  );

  const categoryNet = new Map();
  for (const t of inPeriod) categoryNet.set(t.category, (categoryNet.get(t.category) || 0) + t.cents);
  const areaOf = (category) => {
    if (Object.hasOwn(categoryAreas, category)) return categoryAreas[category];
    return categoryNet.get(category) < 0 ? 'other' : 'excluded';
  };

  const areas = {};
  for (const a of SPEND_AREAS) areas[a.id] = { ...a, cents: 0, byType: { ch: 0, cc: 0, unlabeled: 0 }, categories: new Map() };
  const overallByType = { ch: 0, cc: 0, unlabeled: 0 };
  for (const t of inPeriod) {
    const area = areas[areaOf(t.category)];
    if (!area) continue; // excluded (or an unrecognized area, which the balance check will catch)
    const label = accountLabels[t.account];
    const type = label === 'ch' || label === 'cc' ? label : 'unlabeled';
    const spend = -t.cents;
    area.cents += spend;
    area.byType[type] += spend;
    area.categories.set(t.category, (area.categories.get(t.category) || 0) + spend);
    overallByType[type] += spend;
  }

  // Overall is computed independently (from category nets) so the areas can be checked against it.
  let overallCents = 0;
  for (const [category, net] of categoryNet) if (areaOf(category) !== 'excluded') overallCents -= net;
  const areaList = SPEND_AREAS.map((a) => {
    const area = areas[a.id];
    const categories = [...area.categories].map(([category, cents]) => ({ category, cents })).sort((x, y) => y.cents - x.cents);
    return { id: a.id, label: a.label, cents: area.cents, byType: area.byType, split: split(area.byType), categories };
  });
  const areaSum = areaList.reduce((s, a) => s + a.cents, 0);

  const categories = [...categoryNet].map(([category, cents]) => ({
    category,
    cents,
    area: areaOf(category),
    known: Object.hasOwn(categoryAreas, category),
  }));

  return {
    days,
    overall: { cents: overallCents, byType: overallByType, split: split(overallByType) },
    areas: areaList,
    areaSum,
    balanced: areaSum === overallCents,
    categories,
    unknown: categories.filter((c) => !c.known),
  };
}

// Shelter costs: monthly amounts the user types in, prorated to a period.
const SHELTER_AREAS = [
  { id: 'housing', label: 'Housing' },
  { id: 'gas', label: 'Gas + electric' },
  { id: 'unreconciled', label: 'Not reconciled' },
];
const SHELTER_MAX_CENTS = 100000000; // $1,000,000 a month keeps the proration math exact

// Amount text -> { cents } or { error }. Commas are allowed as thousands
// separators only, so "1,20" is rejected rather than read as 120.
function parseAmount(text, { kind, per, maxCents }) {
  let s = String(text).trim();
  if (s === '') return { error: `enter a ${kind} amount, like 1200.00` };
  if (/^-/.test(s)) return { error: 'cannot be negative' };
  if (s.includes(',')) {
    if (!/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) return { error: 'has a misplaced comma; use commas only between thousands, like 1,200.00' };
    s = s.replaceAll(',', '');
  }
  if (/^\d+\.\d{3,}$/.test(s)) return { error: 'has more than 2 decimal places' };
  const cents = parseCents(s);
  if (cents === null) return { error: 'is not a number like 1200.00' };
  if (cents > maxCents) return { error: `is over ${formatMoney(maxCents)} ${per}` };
  return { cents };
}

function parseShelterAmount(text) {
  return parseAmount(text, { kind: 'monthly', per: 'a month', maxCents: SHELTER_MAX_CENTS });
}

// Monthly cents -> cents for start..end. Each calendar month adds
// cents x (period days in that month) / (days in that month). Whole months add
// exactly `cents`; the (at most two) partial months are summed as an exact
// fraction and rounded once, half up, to a whole cent.
function prorateMonthly(cents, start, end) {
  let whole = 0;
  let num = 0;
  let den = 1;
  for (let day = start; day <= end; ) {
    const date = new Date(day * 86400000);
    const [y, m] = [date.getUTCFullYear(), date.getUTCMonth()];
    const next = Date.UTC(y, m + 1, 1) / 86400000;
    const monthDays = next - Date.UTC(y, m, 1) / 86400000;
    const used = Math.min(end, next - 1) - day + 1;
    if (used === monthDays) whole += cents;
    else {
      num = num * monthDays + cents * used * den;
      den *= monthDays;
    }
    day = next;
  }
  return whole + Math.floor((2 * num + den) / (2 * den));
}

// Valid entries ({ label, cents, area }) -> period totals by entry and area.
// Each entry is rounded once; area and overall totals are sums of those.
function summarizeShelter(entries, start, end) {
  const rows = entries.map((e) => ({ ...e, monthlyCents: e.cents, cents: prorateMonthly(e.cents, start, end) }));
  const areas = SHELTER_AREAS.map((a) => {
    const mine = rows.filter((r) => r.area === a.id);
    return {
      ...a,
      count: mine.length,
      monthlyCents: mine.reduce((s, r) => s + r.monthlyCents, 0),
      cents: mine.reduce((s, r) => s + r.cents, 0),
    };
  });
  return { days: daysInclusive(start, end), cents: rows.reduce((s, r) => s + r.cents, 0), entries: rows, areas };
}

// Shelter summary + summarize() result -> entered vs transactions for the
// areas that exist on both sides. difference = transactions - entered.
function reconcileShelter(shelter, report) {
  return shelter.areas
    .filter((a) => a.id !== 'unreconciled')
    .map((a) => {
      const transactionCents = report.areas.find((r) => r.id === a.id).cents;
      const status = a.count && transactionCents ? 'both' : a.count ? 'no-transactions' : transactionCents ? 'no-entries' : 'neither';
      return { id: a.id, label: a.label, enteredCents: a.cents, transactionCents, differenceCents: transactionCents - a.cents, status };
    });
}

// Income: yearly pay before tax, spread over 12 months, 365 days and 52 weeks of work.
const INCOME_MAX_CENTS = 10000000000; // $100,000,000 a year

function parseYearlyPay(text) {
  return parseAmount(text, { kind: 'yearly', per: 'a year', maxCents: INCOME_MAX_CENTS });
}

// "37.5" -> 37.5 hours, or { error }.
function parseHoursPerWeek(text) {
  const s = String(text).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return { error: 'is not a number of hours like 40 or 37.5' };
  const hours = Number(s);
  if (hours <= 0 || hours > 168) return { error: 'must be more than 0 and at most 168 (the hours in a week)' };
  return { hours };
}

// Pay stub deductions, all optional. Gtl and an employer 401(k) match are
// informational only (never taken from pay), so they are not here.
const INCOME_DEDUCTIONS = [
  { id: 'taxes', label: 'Taxes' },
  { id: 'benefits', label: 'Benefits' },
  { id: 'retirement', label: 'Retirement' },
  { id: 'other', label: 'Other' },
];

// Gross cents + { taxes, benefits, ... } cents (missing = 0) -> what is left over.
function incomeLeftover(grossCents, deductions) {
  const deductionsCents = INCOME_DEDUCTIONS.reduce((s, d) => s + (deductions[d.id] || 0), 0);
  return { deductionsCents, leftoverCents: grossCents - deductionsCents };
}

// Yearly cents -> rates in (fractional) cents; round only when formatting.
function incomeRates(yearlyCents, hoursPerWeek) {
  return { year: yearlyCents, month: yearlyCents / 12, day: yearlyCents / 365, hour: yearlyCents / (hoursPerWeek * 52) };
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 0 });

function formatMoney(cents) {
  return money.format(cents / 100);
}

function formatPercent(pct) {
  return percent.format(pct / 100);
}

function formatSplit(s) {
  if (s.mode === 'percent') return s.parts.map((p) => `${formatPercent(p.pct)} ${p.type}`).join(', ');
  return s.parts.map((p) => `${formatMoney(p.cents)} ${p.type}`).join(', ');
}

if (typeof module !== 'undefined') {
  module.exports = {
    REQUIRED_COLUMNS, ROW_LIMIT, AREAS, SPEND_AREAS, DEFAULT_CATEGORY_AREAS,
    parseCsv, parseDate, formatDate, daysInclusive, parseCents, readTransactions,
    split, summarize, formatMoney, formatPercent, formatSplit,
    SHELTER_AREAS, SHELTER_MAX_CENTS, parseShelterAmount, prorateMonthly, summarizeShelter, reconcileShelter,
    INCOME_MAX_CENTS, INCOME_DEDUCTIONS, parseYearlyPay, parseHoursPerWeek, incomeLeftover, incomeRates,
  };
}
