# Importing an export from a different version

Every export records a `format` ID, such as `2026-12-27-i8fn`, which is the
`EXPORT_FORMAT` line in `logic.js` of the code that made it. A file with the same ID
as the page imports normally. Otherwise the page refuses the file and shows the
commands below with the file's ID filled in. Run them in the page's folder (a git
clone). You then have two options.

On the hosted page? It runs only the latest code from `main`, so clone the repo
(`git clone https://github.com/MichaelDimmitt/daily-spend.git`) and run the
commands there.

## Find the code for the file's format

```sh
git fetch --all
git log --all --reverse --format='%h %ad %s' --date=short -S "EXPORT_FORMAT = '<file format>'" -- logic.js
```

This lists the commit that added that ID and, if there is one, the commit that
replaced it. The format was in use from the first one up to, but not including, the
second. The commands below use the first one.

## Option A: import with the code that made the file

```sh
git checkout $(git log --all --reverse --format=%H -S "EXPORT_FORMAT = '<file format>'" -- logic.js | head -n 1)
# open index.html, import the file, check it looks right, then come back:
git switch -
```

The settings are now in this browser's `localStorage`, and the newer code reads
them from there. If a newer version stores settings differently, export again from
the old version after checking it, then import that file into the newer one.
Transactions are kept in memory only, so after switching back, load your
transactions CSV again (or import an export made by the current code).

If the file is newer than your code, Option A is just updating: `git pull`, or the
`git checkout` above.

## Option B: convert the file to the current format

1. See how the format changed between the file's code and yours:

   ```sh
   git diff $(git log --all --reverse --format=%H -S "EXPORT_FORMAT = '<file format>'" -- logic.js | head -n 1) HEAD -- logic.js app.js
   ```

   The parts that matter are `EXPORT_FORMAT`, `EXPORT_COLUMNS`, `EXPORT_RECORDS`,
   `serializeExport` and `parseExport` in `logic.js`, plus the settings rules above
   them (`accountLabelError`, `shelterEntryError`, …). The README's "File format"
   section describes the current format.

2. Convert the file yourself, or give an AI assistant this prompt:

   > Here is the header and a few rows of a daily-spend export file, the `git diff`
   > of the export format between the code that made the file and the current code,
   > and the current format spec from the README. Write a small script (or list the
   > exact edits) that converts the whole file to the current format, including
   > changing the `meta,format` row to the current ID. Keep every value exactly as
   > it is unless the diff says its meaning changed, and keep the leading `'` rule
   > for text fields.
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

The `$(…)` commands work in bash and zsh. In another shell, run the `git log`
command first and paste the first SHA it lists in place of the `$(…)` part.

## Changing the format (for developers)

When a change alters the columns, record types or the meaning of a value, give
`EXPORT_FORMAT` in `logic.js` a new ID (today's date plus 4 random lowercase letters
or digits), update the README's "File format" section and its example, and add
tests. Make the new ID with:

```sh
node -e "console.log(new Date().toISOString().slice(0, 10) + '-' + crypto.randomUUID().slice(0, 4))"
```

Keep the `record_type`, `key` and `value` columns and the `app` and `format` meta
rows in every format, so older pages can still recognize a newer file and show
these steps.
