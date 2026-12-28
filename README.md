# daily-spend

A local, no-AI page that shows your average daily spend by area from a Monarch
Money transactions CSV, split by checking (`ch`) and credit card (`cc`).
It has no server, no build step and makes no network requests.

built with ai

## Use it

1. Download or clone this folder and double-click `index.html`.
2. Pick your Monarch transactions CSV. It is read in the tab and kept only in memory.
3. Under **Accounts**, label each account `ch`, `cc` or `exclude`.
4. Check **Needs attention**, and assign any unknown categories an area under **Categories**.
5. Change the start and end dates if you want a different period.

Only your account labels and category changes are saved, in `localStorage`. If
storage is blocked, the page still works and simply forgets them when you close it.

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

### Tip: sort transactions with Monarch rules

The page groups by Monarch category, so the cleanest fix for a miscategorized
merchant is a rule in Monarch (Settings → Rules) before you export. For example,
"merchant name contains starbuck → Coffee Shops" sends those transactions to the
Coffee shops area.

![Monarch rules recategorizing merchants to Coffee Shops, Groceries, Fitness and Gas & Electric](docs/monarch-rules.png)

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
