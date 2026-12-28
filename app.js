'use strict';
// Page wiring. Transactions live only in memory; localStorage holds only
// account labels, category-area overrides and shelter entries, and every access may fail.
(function () {
  const STORAGE_KEY = 'daily-spend:settings:v1';
  const ACCOUNT_TYPES = ['ch', 'cc', 'exclude'];
  const AREA_IDS = AREAS.map((a) => a.id);
  const SHELTER_AREA_IDS = SHELTER_AREAS.map((a) => a.id);
  const LABEL_MAX = 100;
  const AMOUNT_MAX = 20;
  const $ = (id) => document.getElementById(id);

  let data = null; // { transactions, malformed, dataRows, accounts, categories, first, last }
  const settings = loadSettings();

  function loadSettings() {
    const clean = { accountLabels: Object.create(null), categoryAreas: Object.create(null), shelter: [] };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
      for (const [k, v] of Object.entries(saved.accountLabels || {})) if (ACCOUNT_TYPES.includes(v)) clean.accountLabels[k] = v;
      for (const [k, v] of Object.entries(saved.categoryAreas || {})) if (AREA_IDS.includes(v)) clean.categoryAreas[k] = v;
      for (const e of Array.isArray(saved.shelter) ? saved.shelter : []) {
        if (e && typeof e.label === 'string' && e.label.length <= LABEL_MAX && typeof e.amount === 'string' &&
          e.amount.length <= AMOUNT_MAX && SHELTER_AREA_IDS.includes(e.area)) clean.shelter.push({ label: e.label, amount: e.amount, area: e.area });
      }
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
    render();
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
    renderShelter(data ? renderReport() : null);
  }

  // Returns the summary, or null when the period is invalid.
  function renderReport() {
    const start = parseDate($('start').value);
    const end = parseDate($('end').value);
    if (start === null || end === null || end < start) {
      $('period-warning').textContent = 'Pick a start date on or before the end date.';
      return null;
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
    return s;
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

  function wrap(...nodes) {
    const td = el('td');
    td.append(...nodes);
    return td;
  }

  // Shelter costs. Entries keep the raw amount text so a bad one is shown, never dropped.
  let cleared = null; // entries removed by the last Clear, until Undo or Add
  const touched = new WeakSet(); // entries whose blank amount should now be flagged

  function entryName(e, i) {
    return e.label.trim() || `Entry ${i + 1}`;
  }

  function changed() {
    saveSettings();
    render();
  }

  function renderShelterEntries() {
    const options = SHELTER_AREAS.map((a) => [a.id, a.label]);
    $('shelter-entries').replaceChildren(
      ...settings.shelter.map((e, i) => {
        const label = el('input');
        label.type = 'text';
        label.maxLength = LABEL_MAX;
        label.value = e.label;
        label.setAttribute('aria-label', `Label for entry ${i + 1}`);
        const amount = el('input');
        amount.type = 'text';
        amount.inputMode = 'decimal';
        amount.maxLength = AMOUNT_MAX;
        amount.placeholder = '1200.00';
        amount.value = e.amount;
        amount.id = `shelter-amount-${i}`;
        amount.setAttribute('aria-describedby', `shelter-error-${i}`);
        const error = el('span', undefined, 'field-error');
        error.id = `shelter-error-${i}`;
        const area = select('', options, e.area, (v) => {
          e.area = v;
          changed();
        });
        const remove = el('button', 'Remove');
        remove.type = 'button';
        const name = () => {
          amount.setAttribute('aria-label', `Monthly amount for ${entryName(e, i)}`);
          area.setAttribute('aria-label', `Compare ${entryName(e, i)} with`);
          remove.setAttribute('aria-label', `Remove ${entryName(e, i)}`);
        };
        name();
        label.addEventListener('input', () => {
          e.label = label.value;
          name();
          changed();
        });
        amount.addEventListener('blur', () => {
          touched.add(e);
          render();
        });
        amount.addEventListener('input', () => {
          e.amount = amount.value;
          changed();
        });
        remove.addEventListener('click', () => {
          settings.shelter.splice(i, 1);
          renderShelterEntries();
          changed();
          $('shelter-add').focus();
        });
        return row([wrap(label), wrap(amount, error), wrap(area), wrap(remove)]);
      })
    );
  }

  function showUndo() {
    if (!cleared) {
      $('shelter-undo-wrap').replaceChildren();
      return;
    }
    const undo = el('button', 'Undo');
    undo.type = 'button';
    undo.addEventListener('click', () => {
      settings.shelter = cleared;
      cleared = null;
      showUndo();
      renderShelterEntries();
      changed();
      $('shelter-clear').focus();
    });
    const n = cleared.length;
    $('shelter-undo-wrap').replaceChildren(`Cleared ${n} saved entr${n === 1 ? 'y' : 'ies'}. `, undo);
    undo.focus();
  }

  function renderShelter(report) {
    const [startInput, endInput] = [$('shelter-start'), $('shelter-end')];
    if (data) {
      startInput.value = $('start').value;
      endInput.value = $('end').value;
    }
    startInput.disabled = endInput.disabled = !!data;
    $('shelter-clear').disabled = !settings.shelter.length;

    const valid = [];
    const bad = [];
    settings.shelter.forEach((e, i) => {
      const r = parseShelterAmount(e.amount);
      // A blank amount is still being filled in until its field loses focus or Add is clicked again.
      const show = r.error && (e.amount.trim() !== '' || touched.has(e));
      $(`shelter-error-${i}`).textContent = show ? `${entryName(e, i)}: amount ${r.error}.` : '';
      $(`shelter-amount-${i}`).setAttribute('aria-invalid', String(!!show));
      if (show) bad.push(entryName(e, i));
      else if (!r.error) valid.push({ label: entryName(e, i), cents: r.cents, area: e.area });
    });

    const start = parseDate(startInput.value);
    const end = parseDate(endInput.value);
    const results = ['shelter-by-entry', 'shelter-by-area', 'shelter-compare'];
    if (start === null || end === null || end < start) {
      $('shelter-warning').textContent = 'Pick a start date on or before the end date.';
      $('shelter-period').textContent = $('shelter-total').textContent = '';
      for (const id of results) $(id).replaceChildren();
      $('shelter-reconcile').hidden = true;
      return;
    }
    $('shelter-warning').textContent = bad.length ? `Not counted until the amount is fixed: ${bad.join(', ')}.` : '';

    const sh = summarizeShelter(valid, start, end);
    const perDay = (cents) => `${formatMoney(cents / sh.days)}/day`;
    $('shelter-period').textContent = `${data ? 'Using the report period: ' : ''}${formatDate(start)} to ${formatDate(end)}: ${sh.days} day${sh.days === 1 ? '' : 's'}, counting both ends.`;
    $('shelter-total').textContent = `${perDay(sh.cents)} (${formatMoney(sh.cents)} over the period)`;

    $('shelter-by-entry').replaceChildren(
      ...(sh.entries.length
        ? sh.entries.map((e) => row([el('th', e.label), num(perDay(e.cents)), num(formatMoney(e.cents)), barCell(e.cents, sh.cents)]))
        : [row(['No counted entries yet. Use Add entry.', '', '', ''])])
    );
    $('shelter-by-area').replaceChildren(
      ...sh.areas.map((a) =>
        row([el('th', `${a.label} (${a.count} entr${a.count === 1 ? 'y' : 'ies'})`), num(formatMoney(a.monthlyCents)), num(perDay(a.cents)), num(formatMoney(a.cents)), barCell(a.cents, sh.cents)])
      )
    );
    for (const th of document.querySelectorAll('#shelter-by-entry th, #shelter-by-area th')) th.scope = 'row';

    $('shelter-reconcile').hidden = !report;
    if (!report) return;
    $('shelter-compare').replaceChildren(
      ...reconcileShelter(sh, report).map((r) => {
        const diff = Math.abs(r.differenceCents);
        const text = {
          both: r.differenceCents === 0
            ? 'Transactions match what you entered.'
            : `Transactions are ${formatMoney(diff / sh.days)}/day ${r.differenceCents < 0 ? 'lower' : 'higher'} than entered (${formatMoney(diff)} over the period).`,
          'no-transactions': `No ${r.label} transactions in this period, so nothing to compare.`,
          'no-entries': `No ${r.label} entries, so nothing to compare.`,
          neither: 'No entries and no transactions.',
        }[r.status];
        const th = el('th', r.label);
        th.scope = 'row';
        return row([th, num(r.status === 'both' || r.status === 'no-transactions' ? perDay(r.enteredCents) : '–'), num(perDay(r.transactionCents)), text]);
      })
    );
  }

  function monthBounds() {
    const now = new Date();
    const [y, m] = [now.getFullYear(), now.getMonth()];
    return [Date.UTC(y, m, 1) / 86400000, Date.UTC(y, m + 1, 0) / 86400000];
  }

  $('shelter-add').addEventListener('click', () => {
    cleared = null;
    showUndo();
    for (const e of settings.shelter) touched.add(e);
    settings.shelter.push({ label: '', amount: '', area: 'housing' });
    renderShelterEntries();
    changed();
    $('shelter-entries').querySelector('tr:last-child input').focus();
  });
  $('shelter-clear').addEventListener('click', () => {
    cleared = settings.shelter;
    settings.shelter = [];
    renderShelterEntries();
    changed();
    showUndo();
  });
  [$('shelter-start').value, $('shelter-end').value] = monthBounds().map(formatDate);
  $('shelter-start').addEventListener('change', render);
  $('shelter-end').addEventListener('change', render);
  renderShelterEntries();
  render();

  $('file').addEventListener('change', onFile);
  $('start').addEventListener('change', render);
  $('end').addEventListener('change', render);
})();
