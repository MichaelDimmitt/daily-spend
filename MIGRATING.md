# Importing an export from a different version

Every export records a `format_version` and the `commit` (SHA) of the code that
made it. If the format matches this page, the file imports normally, even when the
commits differ. If the format doesn't match, the page refuses the file and shows
both SHAs and the commands below, filled in. You then have two options.

In the commands, `<file sha>` is the file's `meta,commit` row and `<page sha>` is
the commit this page shows at the bottom of **Move to another computer** (or
`git rev-parse HEAD`).

## Option A: import with the code that made the file

```sh
git fetch
git checkout <file sha>
# open index.html, import the file, check it looks right, then come back:
git switch -
```

The settings are now in this browser's `localStorage`, and the newer code reads
them from there. If a newer version stores settings differently, export again from
the old version after checking it, then import that file into the newer one.
Transactions are kept in memory only, so after switching back, load your
transactions CSV again (or import an export made by the current code).

If the file is newer than your code, Option A is just updating: `git pull`, or
`git fetch` and `git checkout <file sha>`.

## Option B: convert the file to the current format

1. See how the format changed between the two commits:

   ```sh
   git diff <file sha>..<page sha> -- logic.js app.js
   ```

   The parts that matter are `EXPORT_FORMAT_VERSION`, `EXPORT_COLUMNS`,
   `EXPORT_RECORDS`, `serializeExport` and `parseExport` in `logic.js`, plus the
   settings rules above them (`accountLabelError`, `shelterEntryError`, …). The
   README's "File format" section describes the current format.

2. Convert the file yourself, or give an AI assistant this prompt:

   > Here is the header and a few rows of a daily-spend export file, the `git diff`
   > of the export format between the commit that made the file and the current
   > commit, and the current format spec from the README. Write a small script (or
   > list the exact edits) that converts the whole file to the current
   > format_version, including changing the `meta,format_version` row. Keep every
   > value exactly as it is unless the diff says its meaning changed, and keep the
   > leading `'` rule for text fields.
   >
   > File sample: (paste the header and 5–10 rows)
   >
   > Diff: (paste the output of the `git diff` command above)
   >
   > Current format: (paste the README's "File format" section)

   The file holds real amounts and account names. Before sharing a sample, replace
   them with made-up values, or make a fake export: open the page, load
   `fixture.csv`, add a made-up shelter entry and income, and export.

3. Run the conversion on your real file locally, then import the result. The page
   checks every row and lists any problem by row number, so a bad conversion is
   refused rather than half-imported.

## If a commit is `unknown`

The code that made the file had no `build-info.js` (for example a ZIP download, or a
clone without the README's setup step). Find a commit with the file's format version:

```sh
git log --format='%H %ad %s' --date=short -S 'EXPORT_FORMAT_VERSION = 1;' -- logic.js
```

This lists the commits that added or removed that line. The format was in use from
the one that added it up to, but not including, the one that removed it. Use the
adding commit (or any commit in between) as `<file sha>`. Replace `1` with the
file's `format_version`.

## Changing the format (for developers)

When a change alters the columns, record types or the meaning of a value, bump
`EXPORT_FORMAT_VERSION` in `logic.js`, update the README's "File format" section,
and add tests. Keep the `record_type`, `key` and `value` columns and the `app` and
`format_version` meta rows in every version, so older pages can still recognize a
newer file and show these steps.
