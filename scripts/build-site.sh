#!/bin/sh
# Assemble the hosted page into <outdir> from an explicit list of files, then check
# that <outdir> holds exactly those files. With --check, only check.
#   sh scripts/build-site.sh _site
#   sh scripts/build-site.sh --check _site
set -eu

FILES='app.js fixture.csv index.html logic.js style.css'

usage() { echo "usage: $0 [--check] <outdir>" >&2; exit 2; }

check() {
  expected=$(printf '%s\n' $FILES | sort)
  actual=$(cd "$1" && find . -mindepth 1 | sed 's|^\./||' | sort)
  if [ "$actual" != "$expected" ]; then
    printf '%s does not hold exactly the allowed files.\nExpected:\n%s\nFound:\n%s\n' "$1" "$expected" "$actual" >&2
    exit 1
  fi
  # The upload follows symlinks, so a link named like an allowed file could publish anything.
  odd=$(cd "$1" && find . -mindepth 1 ! -type f)
  if [ -n "$odd" ]; then
    printf '%s holds entries that are not regular files:\n%s\n' "$1" "$odd" >&2
    exit 1
  fi
  echo "$1 holds exactly: $FILES"
}

only_check=no
if [ "${1-}" = --check ]; then only_check=yes; shift; fi
[ $# -eq 1 ] && [ -n "$1" ] || usage
case $1 in /*) out=$1 ;; *) out=$PWD/$1 ;; esac

if [ "$only_check" = yes ]; then check "$out"; exit; fi

root=$(cd "$(dirname "$0")/.." && pwd -P)
if [ -d "$out" ]; then
  real=$(cd "$out" && pwd -P)
  case $real in /|"$HOME"|"$root") echo "refusing to clear $real" >&2; exit 1 ;; esac
fi
rm -rf "$out"
mkdir -p "$out"
cd "$root"
for f in $FILES; do cp "$f" "$out/$f"; done

# Version the script and style URLs so a deploy never pairs a new index.html with
# a cached old logic.js or app.js. Only the copy changes; index.html stays as is.
v=$(cat style.css logic.js app.js | cksum | cut -d ' ' -f 1)
sed -e "s|href=\"style.css\"|href=\"style.css?v=$v\"|" \
    -e "s|src=\"logic.js\"|src=\"logic.js?v=$v\"|" \
    -e "s|src=\"app.js\"|src=\"app.js?v=$v\"|" index.html > "$out/index.html"
if [ "$(grep -c "?v=$v\"" "$out/index.html")" -ne 3 ]; then
  echo "could not version the 3 asset URLs in index.html" >&2
  exit 1
fi

check "$out"
