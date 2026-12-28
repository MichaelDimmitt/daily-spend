#!/bin/sh
# Writes build-info.js (gitignored) with the checked-out commit SHA, so exports
# record which code made them. Run once after cloning; the hooks in .githooks
# rerun it after every checkout, commit, merge and rebase.
set -e
root=$(git rev-parse --show-toplevel)
sha=$(git rev-parse HEAD)
printf "window.BUILD_INFO = { commit: '%s' };\n" "$sha" > "$root/build-info.js.tmp"
mv "$root/build-info.js.tmp" "$root/build-info.js"
