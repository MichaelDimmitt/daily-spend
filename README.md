# daily-spend

A local, no-AI page that shows your average daily spend by area from a Monarch
Money transactions CSV, split by checking (`ch`) and credit card (`cc`).
It has no server, no build step and makes no network requests.

built with ai

![Daily spend dashboard showing per-day spend by area and the top Everything else categories](docs/dashboard.png)

## Use it

1. Download or clone this folder and double-click `index.html`.
2. Pick your Monarch transactions CSV. It is read in the tab and kept only in memory.
3. Under **Accounts**, label each account `ch`, `cc` or `exclude`.
4. Check **Needs attention**, and assign any unknown categories an area under **Categories**.
5. Change the start and end dates if you want a different period.

Only your account labels, category changes, shelter cost entries and income boxes
are saved, in `localStorage`. If storage is blocked, the page still works and simply
forgets them when you close it. **Clear saved shelter costs** and **Clear saved
income** remove those (each with an Undo, until you change that section again).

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

## Input

Columns are matched by name. `Date`, `Category`, `Account` and `Amount` are
required. Dates must be `YYYY-MM-DD`, and amounts must look like `-12.34`
(spending negative). Rows that don't fit are listed by row number, never skipped silently.

## Privacy

A Content-Security-Policy meta tag (`default-src 'none'`, scripts and styles from
this folder only) blocks all network access. CSV values are inserted with
`textContent` only.

## Develop

```sh
node --test
```

No dependencies. `logic.js` holds the pure functions and loads both as a classic
browser script and as a Node module. `app.js` wires up the page.
