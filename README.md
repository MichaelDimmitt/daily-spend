# daily-spend

A local, no-AI page that shows your average daily spend by area from a Monarch
Money transactions CSV, split by checking (`ch`) and credit card (`cc`).
It has no server, no build step and makes no network requests.

Use it at <https://michaeldimmitt.github.io/daily-spend/>, or download it and open
`index.html`. The download is the most private option: it runs code you can read,
while the hosted page runs whatever was last deployed from `main`. Either way your
CSV is read in the browser and never uploaded.

built with ai

![Daily spend dashboard: the overall per-day figure beside the Daily spend heading, the By area table, and Needs attention with its count, plus closed Everything else, Accounts and Categories sections showing their figures](docs/dashboard.png)

## Use it

1. Download or clone this folder and double-click `index.html`, or open the
   [hosted page](https://michaeldimmitt.github.io/daily-spend/).
2. Pick your Monarch transactions CSV. It is read in the tab and kept only in memory.
3. Under **Needs attention**, open **Accounts** and label each account `ch`, `cc` or `exclude`.
4. Read the **Needs attention** list, and assign any unknown categories an area under **Categories**.
5. Change the start and end dates if you want a different period.

Click a section's heading to collapse or expand it. A collapsed section opens by
itself when it has a new warning or error to show. The report opens to a short
summary: **Daily spend** holds By area and Everything else, **Needs attention**
holds Accounts and Categories, and each heading shows its key figure even when
the section is closed.

Only your account labels, category changes, shelter cost entries and income boxes
are saved, in `localStorage`. If storage is blocked, the page still works and simply
forgets them when you close it. **Clear saved shelter costs** and **Clear saved
income** remove those (each with an Undo, until you change that section again).

Saved settings belong to the site they were made on, so the downloaded page and
the hosted page each keep their own. Use **Export** and **Import** to move them.

To try it with fake data, pick `fixture.csv`.

## How it calculates

- Daily spend = net spend in the period ÷ calendar days, counting both the start
  and end dates and days with no spending.
- Refunds (positive amounts) reduce spend in their category. All math uses integer cents.
- Categories not in the mapping count as Everything else if their net is spending,
  and are excluded if it is positive.
- The ch/cc split is each type's share of net spend. If a share is negative or the
  total is zero or less, dollar amounts are shown instead of percentages.

| Area | Monarch categories |
|---|---|
| Gas + electric | Gas & Electric |
| Housing | Rent, Mortgage |
| Shopping | Shopping |
| Coffee shops | Coffee Shops |
| Auto maintenance | Auto Maintenance |
| Excluded | Transfer, Credit Card Payment, Balance Adjustments, Paychecks, Interest, Business Income, Other Income |
| Everything else | Monarch's other standard spending categories (Groceries, Restaurants & Bars, Gas, Medical, …; see `logic.js`) |

Categories not in the mapping, including Uncategorized and Travel & Vacation, are
flagged under **Needs attention** so you can choose their area in the page.

## Shelter costs

![Shelter costs and Income sections filled in with made-up numbers: two rents, electric and a trash fee compared with fixture.csv, and an $80,000 gross pay with taxes, benefits and retirement](docs/shelter-income.png)

Transactions are a poor record of rent: payments land on odd dates, get split, or go
through Venmo or Zelle. Under **Shelter costs**, type in what you actually pay each
month (rent, a second rent, electricity, trash, amenities, …) and choose what each
entry is compared with: Housing, Gas + electric, or Not reconciled.

- It works without a CSV, using its own dates (default: the current month). Once a
  CSV is loaded, it uses the report's period, and the dates follow the Period section.
- Each calendar month in the period adds `monthly amount × (period days in that month)
  ÷ (days in that month)`. For example, $2,000 over 2026-01-01 to 2026-01-10 is
  2000 × 10/31 = $645.16, or $64.52/day. A whole month is exactly the monthly amount.
- Each entry's period total is rounded once to the nearest cent (half a cent rounds
  up); area and overall totals are sums of those.
- With a CSV loaded, **Entered vs transactions** shows, for Housing and Gas + electric,
  the per-day difference and the difference over the period. Not reconciled entries
  count in the shelter total only; on the transaction side, trash, water, internet and
  similar costs are in Everything else.
- Amounts are numbers like `1200`, `1,200` or `1,200.00`, from 0 up to $1,000,000 a
  month. Commas only go between thousands, so `1,20` is rejected rather than read as 120. Entries with a bad amount stay in the list with a message and aren't counted.

## Income

Under **Income**, type your yearly gross pay and, optionally, yearly Taxes,
Benefits, Retirement and Other deductions, as on a pay stub (commas allowed). The
page shows gross and what's left over per year, month (÷ 12), day (÷ 365 calendar
days) and hour (÷ hours per week × 52; 40 by default), plus where gross goes.
Blank deductions count as $0. Items a pay stub lists only for information, such as
Gtl or an employer 401(k) match, aren't taken from pay and aren't included.
The boxes are saved in this browser; **Clear saved income** removes them.

## Export and import

Under **Move to another computer**, **Export** saves one CSV file
(`daily-spend-export-YYYY-MM-DD.csv`) with your account labels, category changes,
shelter entries, income boxes and, if a transactions CSV is loaded, those
transactions. **The file includes your transactions and amounts, so keep it
private.** It is written only when you click, and never sent anywhere.

On the other computer, pick the file under **Import a daily-spend export**. The page
checks every row, then says what it will replace (for example "2 account labels, 1
category change, 2 shelter entries and 3 income boxes … 16 transactions") and
changes nothing until you click **Replace with the file's data**. **Undo** puts back
what you had, until you change anything else. A file with any bad row is not
imported; each problem is listed by row number with the reason. A file with no
transactions keeps the transactions already loaded.

### Format ID

Each file records a `format` ID, such as `2026-12-27-i8fn`: the date the format was
made plus 4 random letters or digits. It's the `EXPORT_FORMAT` line in `logic.js`
and changes only when the file format changes, so no setup or build step is needed,
and a ZIP download works the same as a clone. Only a file with the same ID imports.

When the IDs differ, the page refuses the file, says whether it's older or newer,
and shows ready-to-copy git commands that find the code for the file's ID with
`git log -S`. The random part keeps two branches from picking the same ID. See
[MIGRATING.md](MIGRATING.md). The hosted page runs only the latest code from
`main`, so to use an older format, clone the repo and run the commands there.

### File format (2026-12-27-i8fn)

One header row, then one row per item. `record_type` says what each row is, and each
type uses only some columns; the rest must be blank.

| record_type | Columns used | Meaning |
|---|---|---|
| `meta` | `key`, `value` | `app` (`daily-spend`), `format` (the ID above), `exported_at` (ISO time), `transactions_included` (`yes`/`no`), `transaction_count` |
| `account_label` | `account`, `value` | `ch`, `cc` or `exclude` |
| `category_area` | `category`, `area` | a category moved from its default area: `gas`, `housing`, `shopping`, `coffee`, `auto`, `other` or `excluded` |
| `shelter_entry` | `label`, `value`, `area` | label and monthly amount exactly as typed (even if invalid), and `housing`, `gas` or `unreconciled`; in on-page order |
| `income` | `key`, `value` | `gross`, `taxes`, `benefits`, `retirement`, `other` or `hours`, as typed |
| `transaction` | `row`, `date`, `category`, `account`, `amount` | row number in the original CSV, `YYYY-MM-DD`, and amount in dollars like `-12.34` |
| `malformed_row` | `row`, `value` | a row of the original CSV that wasn't counted, and why, so **Needs attention** matches |

Fields are quoted when they contain `,`, `"` or a line break (inner quotes doubled),
and lines end in CRLF. So that a spreadsheet never runs a label as a formula, a text
field that starts with `=`, `+`, `-`, `@`, a tab, a line break or `'` gets one extra
`'` in front, which import removes. Dates, amounts and row numbers are never changed,
so `-1500.00` stays a number. An example with made-up data:

```csv
record_type,key,value,label,area,date,category,account,amount,row
meta,app,daily-spend,,,,,,,
meta,format,2026-12-27-i8fn,,,,,,,
meta,exported_at,2026-12-27T18:00:00.000Z,,,,,,,
meta,transactions_included,yes,,,,,,,
meta,transaction_count,2,,,,,,,
account_label,,ch,,,,,Chase Checking,,
category_area,,,,shopping,,Llama Rental,,,
shelter_entry,,"1,500.00","Rent, main unit",housing,,,,,
shelter_entry,,'-5,Electric,gas,,,,,
income,gross,"80,000",,,,,,,
transaction,,,,,2026-01-01,Rent,Chase Checking,-1500.00,2
transaction,,,,,2026-01-09,Llama Rental,Amex Gold,-25.00,15
malformed_row,,"amount ""N/A"" is not a number like -12.34",,,,,,,13
```

## Input

Columns are matched by name. `Date`, `Category`, `Account` and `Amount` are
required. Dates must be `YYYY-MM-DD`, and amounts must look like `-12.34`
(spending negative). Rows that don't fit are listed by row number, never skipped silently.

## Privacy

A Content-Security-Policy meta tag (`default-src 'none'`, scripts and styles only
from this folder, or from this site when hosted) blocks all other network access.
CSV values are inserted with `textContent` only. Transactions stay in memory unless you click **Export**, which
writes them to a file on your computer.

## Alternatives

Both do more than this page, and need more setup.

| Project | What it is | How it differs from daily-spend |
|---|---|---|
| [moneyflow](https://github.com/wesm/moneyflow) | Shows where your money goes and edits merchants and categories in bulk, in a browser, a terminal or through an AI assistant. | You install it. It connects to Monarch, YNAB and other sources, can write edits back to Monarch, and keeps your data in a local SQLite database. |
| [Bankr](https://github.com/jxmauricio/Bankr) (its README calls it Centsio) | An AI-first personal finance app with net worth, a goal and a chat agent. | You run its backend and a Postgres database yourself. It links bank accounts through Plaid instead of reading a CSV, and uses an LLM. |

Both also group their categories the way Monarch does.

To investigate:

- [Actual Budget](https://github.com/actualbudget/actual)
- [FisaMatrix](https://github.com/Raais/fm)
- [Ledgerly](https://github.com/lamalytics/ledgerly)
- [Transact](https://github.com/dwipam/transact)
- [Firefly III](https://github.com/firefly-iii/firefly-iii)
- [Sure](https://github.com/we-promise/sure)
- [hledger](https://github.com/hledgerorg/hledger)
- [Fava](https://github.com/beancount/fava)

## Develop

```sh
node --test
```

No dependencies. `logic.js` holds the pure functions and loads both as a classic
browser script and as a Node module. `app.js` wires up the page.

## Deploy

Each push to `main` runs `.github/workflows/pages.yml`, which runs the tests and,
if they pass, publishes the page to GitHub Pages. Pull requests run the same tests
and build without publishing. Changes that touch only docs, such as `README.md` or
`AGENTS.md`, don't run the workflow, since they change nothing that's published. Only `index.html`, `style.css`,
`logic.js`, `app.js` and `fixture.csv` are published. `scripts/build-site.sh` copies
exactly those into a folder and fails if the folder then holds anything else, so
local CSVs, tests, docs and `.git` can't be published. To see what would be
published:

```sh
sh scripts/build-site.sh _site            # build, then check
sh scripts/build-site.sh --check _site    # check only
```

- GitHub Pages lets browsers cache files for 10 minutes. The build adds a version
  (`?v=…`, a checksum of the three files) to the script and stylesheet URLs in the
  published `index.html`, so a new page never runs with an old `logic.js` or
  `app.js`. The `index.html` in the repo is unchanged.
- `MIGRATING.md` isn't published; the hosted page links to it on GitHub instead.
- GitHub Pages can't send custom headers, so the hosted page has no
  `frame-ancestors` (clickjacking) or `X-Content-Type-Options` protection. Those
  can't be set from a meta tag, so the page doesn't pretend to.
