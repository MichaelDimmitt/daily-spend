'use strict';
// Page wiring. Transactions live only in memory; localStorage holds only
// account labels, category-area overrides, shelter entries and income boxes, and every access may fail.
// Export writes both to a file, only when the user clicks.
(function () {
  const STORAGE_KEY = 'daily-spend:settings:v1';
  const $ = (id) => document.getElementById(id);
  // A hosted copy doesn't publish MIGRATING.md, so link to the one GitHub renders.
  const MIGRATING_URL = location.protocol === 'file:' ? 'MIGRATING.md' : 'https://github.com/MichaelDimmitt/daily-spend/blob/main/MIGRATING.md';

  let data = null; // { transactions, malformed, dataRows, accounts, categories, first, last }
  const settings = loadSettings();

  function loadSettings() {
    try {
      return cleanSettings(JSON.parse(localStorage.getItem(STORAGE_KEY)));
    } catch (e) {
      // Storage unavailable or corrupt: start with no labels.
      return emptySettings();
    }
  }

  function saveSettings() {
    offerUndo('transfer-undo-wrap', ''); // a later change ends the chance to undo an import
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

  // Opens the section holding node and every section around it, so a closed section never hides a problem.
  function reveal(node) {
    for (let d = node.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  }

  // Sets a message, opening its section only when the message is new: the user can close it again.
  function say(node, text) {
    if (text && text !== node.textContent) reveal(node);
    node.textContent = text;
  }

  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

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
    offerUndo('transfer-undo-wrap', '');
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
    showData(read);
  }

  // readTransactions result (or the same from an import) -> data, shown for its whole date range.
  function showData(read) {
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

  const REPORT_ROLLUPS = ['overall', 'other-rollup', 'attention-rollup', 'accounts-rollup', 'categories-rollup'];

  function render() {
    for (const id of REPORT_ROLLUPS) $(id).textContent = ''; // empty with no data or no valid period
    renderShelter(data ? renderReport() : null);
  }

  // Returns the summary, or null when the period is invalid.
  function renderReport() {
    const start = parseDate($('start').value);
    const end = parseDate($('end').value);
    if (start === null || end === null || end < start) {
      say($('period-warning'), 'Pick a start date on or before the end date.');
      return null;
    }
    const categoryAreas = Object.assign(Object.create(null), DEFAULT_CATEGORY_AREAS, settings.categoryAreas);
    const s = summarize(data.transactions, { start, end, accountLabels: settings.accountLabels, categoryAreas });
    const perDay = (cents) => `${formatMoney(cents / s.days)}/day`;
    const withSplit = (sp) => (sp.parts.length ? ` (${formatSplit(sp)})` : '');

    $('period-summary').textContent = `${formatDate(start)} to ${formatDate(end)}: ${s.days} day${s.days === 1 ? '' : 's'}, counting both ends. File covers ${formatDate(data.first)} to ${formatDate(data.last)}.`;
    say(
      $('period-warning'),
      start < data.first || end > data.last
        ? 'Warning: this period extends beyond the dates in the file, so days with no data count as zero spend.'
        : ''
    );

    $('overall').textContent = perDay(s.overall.cents) + withSplit(s.overall.split);
    say(
      $('balance-error'),
      s.balanced ? '' : `Error: the areas add up to ${formatMoney(s.areaSum)}, but Overall is ${formatMoney(s.overall.cents)}. Check the category areas below.`
    );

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
    const top = other.categories[0];
    $('other-rollup').textContent = top ? `${top.category} ${formatMoney(top.cents)}` : '';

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
    if (items.length && items.join('') !== $('attention').textContent) reveal($('attention'));
    $('attention-rollup').textContent = items.length ? count(items.length, 'item', 'items') : 'All clear';
    if (!items.length) items.push('Nothing needs attention.');
    $('attention').replaceChildren(...items.map((t) => el('li', t)));
  }

  function renderAccounts() {
    const options = [['', 'Unlabeled'], ['ch', 'ch (checking)'], ['cc', 'cc (credit card)'], ['exclude', 'Exclude']];
    const unlabeled = data.accounts.filter((a) => !settings.accountLabels[a]).length;
    const labeled = data.accounts.length - unlabeled;
    $('accounts-rollup').textContent = `${labeled} labeled${unlabeled ? `, ${unlabeled} unlabeled` : ''}`;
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
    let automatic = 0;
    $('categories').replaceChildren(
      ...data.categories.map((name) => {
        const known = Object.hasOwn(settings.categoryAreas, name) || Object.hasOwn(DEFAULT_CATEGORY_AREAS, name);
        const value = settings.categoryAreas[name] || (Object.hasOwn(DEFAULT_CATEGORY_AREAS, name) ? DEFAULT_CATEGORY_AREAS[name] : '');
        const options = known && Object.hasOwn(DEFAULT_CATEGORY_AREAS, name) ? areaOptions : [['', 'Automatic (not in mapping)'], ...areaOptions];
        const nameCell = el('td', name);
        if (!known) {
          nameCell.append(' ', el('span', '(not in mapping)', 'tag'));
          automatic++;
        }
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
    $('categories-rollup').textContent = automatic ? `${automatic} automatic` : '';
  }

  function wrap(...nodes) {
    const td = el('td');
    td.append(...nodes);
    return td;
  }

  // Shelter costs. Entries keep the raw amount text so a bad one is shown, never dropped.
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

  // Shows "<text> [Undo]" in wrapId, or removes the offer when text is empty.
  function offerUndo(wrapId, text, onUndo) {
    if (!text) {
      $(wrapId).replaceChildren();
      return;
    }
    const undo = el('button', 'Undo');
    undo.type = 'button';
    undo.addEventListener('click', () => {
      $(wrapId).replaceChildren();
      onUndo();
    });
    $(wrapId).replaceChildren(`${text} `, undo);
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
      say($(`shelter-error-${i}`), show ? `${entryName(e, i)}: amount ${r.error}.` : '');
      $(`shelter-amount-${i}`).setAttribute('aria-invalid', String(!!show));
      if (show) bad.push(entryName(e, i));
      else if (!r.error) valid.push({ label: entryName(e, i), cents: r.cents, area: e.area });
    });

    const start = parseDate(startInput.value);
    const end = parseDate(endInput.value);
    const results = ['shelter-by-entry', 'shelter-by-area', 'shelter-compare'];
    if (start === null || end === null || end < start) {
      say($('shelter-warning'), 'Pick a start date on or before the end date.');
      $('shelter-period').textContent = $('shelter-total').textContent = $('shelter-rollup').textContent = '';
      for (const id of results) $(id).replaceChildren();
      $('shelter-reconcile').hidden = true;
      return;
    }
    say($('shelter-warning'), bad.length ? `Not counted until the amount is fixed: ${bad.join(', ')}.` : '');

    const sh = summarizeShelter(valid, start, end);
    const perDay = (cents) => `${formatMoney(cents / sh.days)}/day`;
    $('shelter-period').textContent = `${data ? 'Using the report period: ' : ''}${formatDate(start)} to ${formatDate(end)}: ${sh.days} day${sh.days === 1 ? '' : 's'}, counting both ends.`;
    // A year counts 365 days and a month a twelfth of that, as in Income.
    const year = (sh.cents / sh.days) * 365;
    $('shelter-total').textContent = `${formatMoney(year)}/year, ${formatMoney(year / 12)}/month, ${perDay(sh.cents)}`;
    $('shelter-rollup').textContent = sh.entries.length ? `${formatMoney(year)}/year` : '';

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

  // Export and import: one CSV of settings and any loaded transactions.
  function onExport() {
    const now = new Date();
    const today = formatDate(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    const name = `daily-spend-export-${today}.csv`;
    const csv = serializeExport(settings, data, { exportedAt: now.toISOString() });
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = el('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('export-status').textContent = `Saved ${name} with your settings and ${data ? count(data.transactions.length, 'transaction', 'transactions') : 'no transactions (none loaded)'}.`;
  }

  let pendingImport = null;

  function resetImport() {
    pendingImport = null;
    $('import-confirm').hidden = true;
    $('import-error').replaceChildren();
  }

  function importError(message, detail) {
    $('import-error').replaceChildren(el('p', message), ...(detail ? [detail] : []));
    reveal($('import-error'));
  }

  async function onImportFile() {
    const file = $('import-file').files[0];
    resetImport();
    if (!file) return;
    $('import-file').value = ''; // so picking the same file again (after fixing it) reads it again
    let parsed;
    try {
      parsed = parseExport(parseCsv(await file.text()));
    } catch (e) {
      importError(`Not imported. Could not read ${file.name}: ${e.message}`);
      return;
    }
    if (parsed.fatal) {
      importError(`Not imported. ${parsed.fatal}`);
      return;
    }
    const v = compareFormats(parsed.meta.format, EXPORT_FORMAT);
    if (!v.canImport) {
      const [f, p] = [parsed.meta.format, EXPORT_FORMAT];
      const what = {
        newer: `It uses export format ${f}, which is newer than this page's format ${p}. Update this copy of the code to a commit with format ${f} (Option A), then import again.`,
        older: `It uses export format ${f}, which is older than this page's format ${p}. Import it with the code that made it (Option A), or convert the file to format ${p} (Option B).`,
        different: `It uses export format ${f}, and this page uses format ${p}. Import it with the code that made it (Option A), or convert the file to format ${p} (Option B).`,
      }[v.format];
      const link = el('a', 'MIGRATING.md');
      link.href = MIGRATING_URL;
      const steps = el('div');
      steps.append(el('pre', migrationCommands(f)), el('p', 'The full steps, and a prompt for having an AI convert the file, are in '));
      steps.lastChild.append(link, '.');
      steps.append(el('p', 'On the hosted page? It runs only the latest code from main, so clone the repo to run these commands.'));
      importError(`Not imported. ${what} Run these in this page's folder to find that code:`, steps);
      return;
    }
    if (parsed.errors.length) {
      const shown = parsed.errors.slice(0, 100);
      const list = el('ul');
      list.append(...shown.map((e) => el('li', `${e.row === null ? 'File' : `Row ${e.row}`}: ${e.reason}.`)));
      if (parsed.errors.length > shown.length) list.append(el('li', `…and ${parsed.errors.length - shown.length} more.`));
      importError(`Not imported. ${file.name} has ${count(parsed.errors.length, 'problem', 'problems')}. Fix ${parsed.errors.length === 1 ? 'it' : 'them'} and pick the file again:`, list);
      return;
    }
    pendingImport = { name: file.name, ...parsed };
    const s = parsed.settings;
    const t = parsed.transactions;
    const days = t ? t.map((x) => x.day) : [];
    $('import-summary').textContent =
      `${file.name} will replace your saved settings with its ${count(Object.keys(s.accountLabels).length, 'account label', 'account labels')}, ` +
      `${count(Object.keys(s.categoryAreas).length, 'category change', 'category changes')}, ` +
      `${count(s.shelter.length, 'shelter entry', 'shelter entries')} and ${count(Object.keys(s.income).length, 'income box', 'income boxes')}. ` +
      (t
        ? `It will also ${data ? 'replace the loaded transactions with' : 'load'} its ${count(t.length, 'transaction', 'transactions')}, ` +
          `${formatDate(Math.min(...days))} to ${formatDate(Math.max(...days))}.`
        : `It has no transactions, so ${data ? 'the ones loaded now are kept' : 'none are loaded'}.`);
    $('import-confirm').hidden = false;
    reveal($('import-apply'));
    $('import-apply').focus();
  }

  function applySettings(s) {
    Object.assign(settings, s);
    saveSettings();
    renderShelterEntries();
    setIncomeInputs(settings.income);
    renderIncome();
  }

  function applyImport() {
    const p = pendingImport;
    resetImport();
    offerUndo('shelter-undo-wrap', '');
    offerUndo('income-undo-wrap', '');
    const before = {
      settings: { ...settings },
      data,
      dates: ['start', 'end', 'shelter-start', 'shelter-end'].map((id) => $(id).value),
    };
    applySettings(p.settings);
    if (p.transactions) {
      $('file').value = '';
      showError('');
      const { transactions, malformed } = p;
      showData({ transactions, malformed, dataRows: transactions.length + malformed.length });
    } else {
      render();
    }
    offerUndo('transfer-undo-wrap', `Imported ${p.name}.`, () => {
      applySettings(before.settings);
      data = before.data;
      ['start', 'end', 'shelter-start', 'shelter-end'].forEach((id, i) => ($(id).value = before.dates[i]));
      $('report').hidden = !data;
      render();
      $('import-file').focus();
    });
  }

  document.querySelectorAll('a[href="MIGRATING.md"]').forEach((a) => (a.href = MIGRATING_URL));
  $('page-version').textContent = `This page makes export format ${EXPORT_FORMAT}.`;
  $('export').addEventListener('click', onExport);
  $('import-file').addEventListener('change', onImportFile);
  $('import-apply').addEventListener('click', applyImport);
  $('import-cancel').addEventListener('click', () => {
    resetImport();
    $('import-file').focus();
  });

  // Income boxes are saved as typed, so a bad value comes back with its message.
  const INCOME_ITEMS = [{ id: 'gross', label: 'Gross pay' }, ...INCOME_DEDUCTIONS];

  function buildIncomeInputs() {
    $('income-inputs').replaceChildren(
      ...INCOME_ITEMS.map((item) => {
        const input = el('input');
        input.type = 'text';
        input.id = `income-${item.id}`;
        input.inputMode = 'decimal';
        input.maxLength = 20;
        input.placeholder = item.id === 'gross' ? '80,000' : 'optional';
        input.setAttribute('aria-describedby', `income-${item.id}-error`);
        input.addEventListener('input', onIncomeInput);
        const label = el('label', item.label);
        label.htmlFor = input.id;
        const th = el('th');
        th.scope = 'row';
        th.append(label);
        const error = el('span', undefined, 'field-error');
        error.id = `income-${item.id}-error`;
        return row([th, wrap(input, error)]);
      })
    );
  }

  function onIncomeInput() {
    offerUndo('income-undo-wrap', '');
    for (const k of INCOME_FIELDS) {
      const v = $(`income-${k}`).value;
      if (v.trim() === '' || (k === 'hours' && v.trim() === '40')) delete settings.income[k];
      else settings.income[k] = v;
    }
    saveSettings();
    renderIncome();
  }

  function setIncomeInputs(values) {
    for (const k of INCOME_FIELDS) $(`income-${k}`).value = Object.hasOwn(values, k) ? values[k] : k === 'hours' ? '40' : '';
  }

  function renderIncome() {
    $('income-clear').disabled = !Object.keys(settings.income).length;
    const amounts = Object.create(null);
    let invalid = false;
    for (const item of INCOME_ITEMS) {
      const text = $(`income-${item.id}`).value;
      const r = text.trim() === '' ? { cents: item.id === 'gross' ? null : 0 } : parseYearlyPay(text);
      say($(`income-${item.id}-error`), r.error ? `${item.label} ${r.error}.` : '');
      $(`income-${item.id}`).setAttribute('aria-invalid', String(!!r.error));
      if (r.error) invalid = true;
      amounts[item.id] = r.cents;
    }
    const hours = parseHoursPerWeek($('income-hours').value);
    say($('income-hours-error'), hours.error ? `Hours per week ${hours.error}.` : '');
    $('income-hours').setAttribute('aria-invalid', String(!!hours.error));

    const ready = !invalid && !hours.error && amounts.gross !== null;
    $('income-results').hidden = !ready;
    $('income-rollup').textContent = '';
    if (!ready) {
      say($('income-warning'), '');
      return;
    }
    const gross = amounts.gross;
    const { deductionsCents, leftoverCents } = incomeLeftover(gross, amounts);
    say($('income-warning'), leftoverCents < 0 ? `The deductions add up to ${formatMoney(deductionsCents)}, more than gross pay of ${formatMoney(gross)}.` : '');
    const g = incomeRates(gross, hours.hours);
    const l = incomeRates(leftoverCents, hours.hours);
    $('income-leftover').textContent = `Left over: ${formatMoney(l.year)}/year, ${formatMoney(l.month)}/month, ${formatMoney(l.hour)}/hour`;
    $('income-rollup').textContent = `Left over: ${formatMoney(l.year)}/year, ${formatMoney(l.day)}/day`;
    $('income-rates').replaceChildren(
      ...[
        ['Year', 'year', 'yearly amounts'],
        ['Month', 'month', '12 months'],
        ['Day', 'day', '365 calendar days, counted like daily spend'],
        ['Hour', 'hour', `${hours.hours} hours × 52 weeks = ${(hours.hours * 52).toLocaleString('en-US')} hours`],
      ].map(([per, key, basis]) => {
        const th = el('th', per);
        th.scope = 'row';
        return row([th, num(formatMoney(g[key])), num(formatMoney(l[key])), basis]);
      })
    );
    $('income-breakdown').replaceChildren(
      ...[...INCOME_DEDUCTIONS.map((d) => [d.label, amounts[d.id]]), ['Left over', leftoverCents]].map(([label, cents]) => {
        const th = el('th', label);
        th.scope = 'row';
        return row([th, num(formatMoney(cents)), num(formatMoney(cents / 12)), barCell(cents, gross)]);
      })
    );
  }
  buildIncomeInputs();
  setIncomeInputs(settings.income); // also overrides the browser restoring old values on reload
  $('income-hours').addEventListener('input', onIncomeInput);
  $('income-clear').addEventListener('click', () => {
    const removed = settings.income;
    settings.income = Object.create(null);
    saveSettings();
    setIncomeInputs(settings.income);
    renderIncome();
    offerUndo('income-undo-wrap', 'Cleared saved income.', () => {
      settings.income = removed;
      saveSettings();
      setIncomeInputs(removed);
      renderIncome();
      $('income-clear').focus();
    });
  });
  renderIncome();

  $('shelter-add').addEventListener('click', () => {
    offerUndo('shelter-undo-wrap', '');
    for (const e of settings.shelter) touched.add(e);
    settings.shelter.push({ label: '', amount: '', area: 'housing' });
    renderShelterEntries();
    changed();
    $('shelter-entries').querySelector('tr:last-child input').focus();
  });
  $('shelter-clear').addEventListener('click', () => {
    const removed = settings.shelter;
    settings.shelter = [];
    renderShelterEntries();
    changed();
    const n = removed.length;
    offerUndo('shelter-undo-wrap', `Cleared ${n} saved entr${n === 1 ? 'y' : 'ies'}.`, () => {
      settings.shelter = removed;
      renderShelterEntries();
      changed();
      $('shelter-clear').focus();
    });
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
