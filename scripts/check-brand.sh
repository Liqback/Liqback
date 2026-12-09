#!/usr/bin/env bash
# The product was renamed from Airbag to Liqback on Dec 7 2026. This fails if the old name is anywhere in the
# tracked files except where scripts/brand-allowlist.txt says it stays, with a reason for each place.
#
#   bash scripts/check-brand.sh                    the whole repository
#   bash scripts/check-brand.sh src e2e tests      only these paths
#
# How a line is judged: every allowed pattern whose scope matches the file is cut out of the line; if the old name
# (air bag, air-bag, air_bag or airbag, any case) is still in what is left, the line is a hit and the check fails.
# So an allowed identifier never hides an old name beside it on the same line.
#
# Exit 0: no hits. Exit 1: hits (each printed as path:line:text), or the allowlist is malformed.
# An allowlist rule that matched nothing is reported as a note, not a failure: delete it when its code is gone.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
ALLOW="scripts/brand-allowlist.txt"
OLD='air[ _-]?bag'

if [ ! -f "$ALLOW" ]; then
  echo "check-brand: $ALLOW is missing" >&2
  exit 1
fi

paths=("$@")
if [ ${#paths[@]} -eq 0 ]; then paths=("."); fi

# Text files only (-I). The allowlist and this script name the old name by necessity, so they are not scanned.
hits="$(git grep -n -I -i -E "$OLD" -- "${paths[@]}" ":(exclude)$ALLOW" ":(exclude)scripts/check-brand.sh" || true)"

status=0
printf '%s\n' "$hits" | awk -v allow="$ALLOW" -v whole="$([ "${paths[*]}" = "." ] && echo 1 || echo 0)" '
  BEGIN {
    bad = 0; n = 0; reason = ""
    while ((getline line < allow) > 0) {
      row++
      sub(/\r$/, "", line)
      if (line ~ /^[ \t]*$/) { reason = ""; continue }
      if (line ~ /^##/) { reason = ""; continue }
      if (line ~ /^#/) { reason = line; continue }
      i = index(line, " :: ")
      if (i == 0) { printf "check-brand: %s line %d: expected \"scope :: pattern\"\n", allow, row > "/dev/stderr"; bad = 1; continue }
      if (reason == "") { printf "check-brand: %s line %d: no \"# reason\" line right above the rule\n", allow, row > "/dev/stderr"; bad = 1 }
      n++; scope[n] = substr(line, 1, i - 1); pat[n] = substr(line, i + 4); at[n] = row; used[n] = 0
      reason = ""
    }
    close(allow)
  }
  {
    line = $0
    sub(/\r$/, "", line)
    if (line == "") next
    p = index(line, ":"); file = substr(line, 1, p - 1); rest = substr(line, p + 1)
    q = index(rest, ":"); text = substr(rest, q + 1)
    for (k = 1; k <= n; k++) {
      if (scope[k] == "*" || file ~ scope[k]) {
        if (gsub(pat[k], " ", text) > 0) used[k]++
      }
    }
    if (tolower(text) ~ /air[ _-]?bag/) { print line; hits++ }
  }
  END {
    if (whole == 1) {
      for (k = 1; k <= n; k++) if (used[k] == 0) printf "check-brand: note: %s line %d matched nothing (%s :: %s)\n", allow, at[k], scope[k], pat[k] > "/dev/stderr"
    }
    if (hits > 0) printf "check-brand: %d line(s) still carry the old name. Rename them, or add a rule with its reason to %s.\n", hits, allow > "/dev/stderr"
    else if (bad == 0) printf "check-brand: no old name outside the allowlist (%d rules).\n", n > "/dev/stderr"
    exit (hits > 0 || bad) ? 1 : 0
  }
' || status=$?

# The old name's serial prefix, shown on every position card and on the share card PNG (S/N: AB-SOL-25X).
# Liqback's serial is LQ- (src/lib/format.ts serial()). Only the app's own source is checked, and only a serial
# as written: "S/N: AB-" or a template that builds one ("AB-${"). Tests that assert it is gone are not scanned.
serials="$(git grep -n -I -E 'S/N: AB-|AB-\$\{' -- "${paths[@]}" ":(exclude)scripts/check-brand.sh" | grep -E '^src/' || true)"
if [ -n "$serials" ]; then
  printf '%s\n' "$serials"
  echo "check-brand: an old AB- serial is still shown. Liqback's serials start LQ- (src/lib/format.ts serial())." >&2
  status=1
fi

exit "$status"
