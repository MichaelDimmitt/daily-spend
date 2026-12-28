'use strict';
// Page wiring. Transactions live only in memory; localStorage holds only
// account labels and category-area overrides, and every access may fail.
(function () {
  const STORAGE_KEY = 'daily-spend:settings:v1';
  const ACCOUNT_TYPES = ['ch', 'cc', 'exclude'];
  const AREA_IDS = AREAS.map((a) => a.id);
  const $ = (id) => document.getElementById(id);

  let data = null; // { transactions, malformed, dataRows, accounts, categories, first, last }
  const settings = loadSettings();

  function loadSettings() {
    const clean = { accountLabels: Object.create(null), categoryAreas: Object.create(null) };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
      for (const [k, v] of Object.entries(saved.accountLabels || {})) if (ACCOUNT_TYPES.includes(v)) clean.accountLabels[k] = v;
      for (const [k, v] of Object.entries(saved.categoryAreas || {})) if (AREA_IDS.includes(v)) clean.categoryAreas[k] = v;
    } catch (e) {
      // Storage unavailable or corrupt: start with no labels.
    }
    return clean;
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (e) {
      // Storage unavailable: settings last until the tab closes.
    }
  }

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function row(cells) {
    const tr = el('tr');
    for (const c of cells) tr.append(c instanceof Node ? c : el('td', c));
    return tr;
  }

  function num(text) {
    return el('td', text, 'num');
  }

  function select(label, options, value, onChange) {
    const s = el('select');
    s.setAttribute('aria-label', label);
    for (const [v, text] of options) {
      const o = el('option', text);
      o.value = v;
      s.append(o);
    }
    s.value = value;
    s.addEventListener('change', () => onChange(s.value));
    return s;
  }

  function barCell(cents, total) {
    const td = el('td', undefined, 'bar-cell');
    const pct = total > 0 ? Math.max(0, Math.min(100, (cents / total) * 100)) : 0;
    const track = el('span', undefined, 'bar-track');
    track.setAttribute('aria-hidden', 'true');
    const bar = el('span', undefined, 'bar');
    bar.style.width = pct + '%';
    track.append(bar);
    td.append(track, total > 0 ? formatPercent(Math.round(pct)) : '–');
    return td;
  }

  function showError(message) {
    $('error').textContent = message;
  }

  async function onFile() {
    const file = $('file').files[0];
    showError('');
    data = null;
    $('report').hidden = true;
    if (!file) return;
    let read;
    try {
      read = readTransactions(parseCsv(await file.text()));
    } catch (e) {
      showError(`Could not read the CSV: ${e.message}`);
      return;
    }
    if (read.missing.length) {
      showError(`Missing required column(s): ${read.missing.join(', ')}. Headers found: ${read.headers.join(', ') || '(none)'}.`);
      return;
    }
    if (!read.transactions.length) {
      const rows = read.malformed.map((m) => `row ${m.row}: ${m.reason}`).join('; ');
      showError(`No usable transactions found.${rows ? ` Malformed ${rows}.` : ''}`);
      return;
    }
    const days = read.transactions.map((t) => t.day);
    data = {
      ...read,
      accounts: [...new Set(read.transactions.map((t) => t.account))].sort(),
      categories: [...new Set(read.transactions.map((t) => t.category))].sort(),
      first: days.reduce((a, b) => Math.min(a, b)),
      last: days.reduce((a, b) => Math.max(a, b)),
    };
    $('start').value = formatDate(data.first);
    $('end').value = formatDate(data.last);
    $('report').hidden = false;
    render();
  }

  function render() {
    if (!data) return;
    const start = parseDate($('start').value);
    const end = parseDate($('end').value);
    if (start === null || end === null || end < start) {
      $('period-warning').textContent = 'Pick a start date on or before the end date.';
      return;
    }
    const categoryAreas = Object.assign(Object.create(null), DEFAULT_CATEGORY_AREAS, settings.categoryAreas);
    const s = summarize(data.transactions, { start, end, accountLabels: settings.accountLabels, categoryAreas });
    const perDay = (cents) => `${formatMoney(cents / s.days)}/day`;
    const withSplit = (sp) => (sp.parts.length ? ` (${formatSplit(sp)})` : '');

    $('period-summary').textContent = `${formatDate(start)} to ${formatDate(end)}: ${s.days} day${s.days === 1 ? '' : 's'}, counting both ends. File covers ${formatDate(data.first)} to ${formatDate(data.last)}.`;
    $('period-warning').textContent =
      start < data.first || end > data.last
        ? 'Warning: this period extends beyond the dates in the file, so days with no data count as zero spend.'
        : '';

    $('overall').textContent = perDay(s.overall.cents) + withSplit(s.overall.split);
    $('balance-error').textContent = s.balanced
      ? ''
      : `Error: the areas add up to ${formatMoney(s.areaSum)}, but Overall is ${formatMoney(s.overall.cents)}. Check the category areas below.`;

    $('areas').replaceChildren(
      ...s.areas.map((a) =>
        row([el('th', a.label), num(perDay(a.cents)), a.split.parts.length ? formatSplit(a.split) : '–', num(formatMoney(a.cents)), barCell(a.cents, s.overall.cents)])
      )
    );
    for (const th of $('areas').querySelectorAll('th')) th.scope = 'row';

    const other = s.areas.find((a) => a.id === 'other');
    $('other').replaceChildren(
      ...(other.categories.length
        ? other.categories.map((c) => row([c.category, num(formatMoney(c.cents)), barCell(c.cents, other.cents)]))
        : [row(['No spending here in this period.', '', ''])])
    );

    renderAttention(s);
    renderAccounts();
    renderCategories(s);
  }

  function renderAttention(s) {
    const items = [];
    if (data.dataRows >= ROW_LIMIT) {
      items.push(`The file has ${data.dataRows.toLocaleString('en-US')} rows. Monarch reportedly limits downloads to ${ROW_LIMIT.toLocaleString('en-US')}, so it may be cut off. Check the dates covered.`);
    }
    const unlabeled = data.accounts.filter((a) => !settings.accountLabels[a]);
    if (unlabeled.length) items.push(`Unlabeled account(s): ${unlabeled.join(', ')}. Label them under Accounts.`);
    for (const c of s.unknown) {
      const where = c.area === 'other' ? 'counted in Everything else' : 'excluded';
      const kind = c.cents < 0 ? `${formatMoney(-c.cents)} net spending` : `${formatMoney(c.cents)} net income or refunds`;
      items.push(`Category not in mapping: ${c.category}, ${kind}, ${where}.`);
    }
    for (const m of data.malformed) items.push(`Malformed row ${m.row}: ${m.reason}. Not counted.`);
    if (!items.length) items.push('Nothing needs attention.');
    $('attention').replaceChildren(...items.map((t) => el('li', t)));
  }

  function renderAccounts() {
    const options = [['', 'Unlabeled'], ['ch', 'ch (checking)'], ['cc', 'cc (credit card)'], ['exclude', 'Exclude']];
    $('accounts').replaceChildren(
      ...data.accounts.map((name) =>
        row([
          name,
          wrap(select(`Type for account ${name}`, options, settings.accountLabels[name] || '', (v) => {
            if (v) settings.accountLabels[name] = v;
            else delete settings.accountLabels[name];
            saveSettings();
            render();
          })),
        ])
      )
    );
  }

  function renderCategories(s) {
    const net = new Map(s.categories.map((c) => [c.category, c.cents]));
    const areaOptions = AREAS.map((a) => [a.id, a.label]);
    $('categories').replaceChildren(
      ...data.categories.map((name) => {
        const known = Object.hasOwn(settings.categoryAreas, name) || Object.hasOwn(DEFAULT_CATEGORY_AREAS, name);
        const value = settings.categoryAreas[name] || (Object.hasOwn(DEFAULT_CATEGORY_AREAS, name) ? DEFAULT_CATEGORY_AREAS[name] : '');
        const options = known && Object.hasOwn(DEFAULT_CATEGORY_AREAS, name) ? areaOptions : [['', 'Automatic (not in mapping)'], ...areaOptions];
        const nameCell = el('td', name);
        if (!known) nameCell.append(' ', el('span', '(not in mapping)', 'tag'));
        return row([
          nameCell,
          num(formatMoney(net.get(name) || 0)),
          wrap(select(`Area for category ${name}`, options, value, (v) => {
            if (v && v !== DEFAULT_CATEGORY_AREAS[name]) settings.categoryAreas[name] = v;
            else delete settings.categoryAreas[name];
            saveSettings();
            render();
          })),
        ]);
      })
    );
  }

  function wrap(node) {
    const td = el('td');
    td.append(node);
    return td;
  }

  $('file').addEventListener('change', onFile);
  $('start').addEventListener('change', render);
  $('end').addEventListener('change', render);
})();
