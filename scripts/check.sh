#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

# Run once on the finished change. Use --ui for UI source and asset changes.
#
#   scripts/check.sh --ui     UI rules, typecheck, unit tests and production build
#   scripts/check.sh          repository-wide check
#
# It installs the front end's dependencies when they are missing or stale,
# then runs, stopping at the first failure:
#
#   license headers, the front end's dependency limit (exactly the four
#   runtime and seven dev dependencies, nothing else imported), type check,
#   style rules (colors and font sizes only from tokens.css, no faded text),
#   unit tests, the sweep's own tests (its thresholds against measure.js's),
#   build, the first-load size (printed; past 300 kB gzipped a note in
#   the last line that it is worth a look, never a failure: decision 23)
#   and the chunk check (what loads only when used, which fails), go
#   vet, go test -race (python-wled included), the compatibility test
#   against v1-ui-final (always uncached),
#   and the old page's Node tests.
#
# The end-to-end tests (Playwright: ui/e2e, the sweep included) run only on
# request, before a cutover or a push, not on every change:
#
#   GLOWSTACK_E2E=1 scripts/check.sh       the files the selection picks
#   GLOWSTACK_E2E_ALL=1 scripts/check.sh   every file
#
# With GLOWSTACK_E2E=1 a file, and each route of the sweep, is skipped
# while everything it recorded when it last passed is as it was
# (ui/e2e/select/run.mjs), and runs where the selection cannot tell; the
# last line says what ran and what was skipped.
#
# For the inner loop, the sweep runs on some routes alone:
#
#   SWEEP_ROUTES=looks,look/* PLAYWRIGHT=… GLOWSTACK_BIN=… node --test ui/e2e/sweep.test.mjs
#   PLAYWRIGHT=… node ui/e2e/sweep/cli.mjs http://127.0.0.1:PORT --routes looks,look/*
#
# Its last line says what it skipped and, separately, what is not
# installed. Without the end-to-end tests asked for, its first words are
# "check.sh: passed the fast check"; with them, "check.sh: passed". With a
# step skipped they are "check.sh: passed WITHOUT" what it left out ("the
# end-to-end tests" when asked for and PLAYWRIGHT is unset, "the
# python-wled tests", "the compatibility test"). Nothing should be skipped
# in a review run:
#
#   PLAYWRIGHT   path to the Playwright package, for the end-to-end tests
#                (e.g. /usr/local/lib/node_modules/@playwright/cli/node_modules/playwright)
#   python-wled  python3 -m venv /tmp/pywled-venv && /tmp/pywled-venv/bin/pip install wled
#                (or GLOWSTACK_PYWLED_PYTHON, as internal/wled/pywled_test.go finds it)
#   v1-ui-final  the git tag internal/compat builds the last release from
#                (git fetch --tags); with it, the test is required
#                (GLOWSTACK_REQUIRE_COMPAT=1), so it can't skip quietly
#
# WebKit is optional: where Playwright has it installed, the end-to-end
# tests run a smoke test in it too.

set -Eeuo pipefail
cd "$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"

ui_only=false
case "$#:${1:-}" in
  0:) ;;
  1:--ui) ui_only=true ;;
  *) echo 'usage: scripts/check.sh [--ui]' >&2; exit 2 ;;
esac
if "$ui_only" && [[ -n ${GLOWSTACK_E2E:-}${GLOWSTACK_E2E_ALL:-} ]]; then
  echo 'Use scripts/check.sh without --ui when requesting browser tests.' >&2
  exit 2
fi

skipped=()
# What a skip leaves out, as the last line's first words say it (passed WITHOUT …).
without=()
missing=()
notes=()
e2e=''
step=''
# A stall (the end-to-end runner's watchdog ended a file at its ceiling: ui/e2e/select/run.mjs, stallWords) and a
# slot left unclean (a file's processes alive after its cleanup) are results of their own, said as such, with the
# runner's words; any other failure is FAILED.
said_e2e() { [ -n "${summary:-}" ] && [ -s "$summary" ] && grep -Eq '^end-to-end: (STALLED|NOT CLEAN):' "$summary"; }
trap 'if said_e2e; then echo "check.sh: $(sed -nE "1s/^end-to-end: (STALLED|NOT CLEAN):.*/\1/p" "$summary") at: $step. $(tr "\n" " " <"$summary" | sed "s/  */ /g")" >&2; else echo "check.sh: FAILED at: $step" >&2; fi' ERR
run() {
  step=$1
  shift
  echo "== $step"
  "$@"
}

# The front end's dependencies, installed exactly from the lockfile when
# node_modules is missing or was installed from another lockfile.
ui_deps() {
  local want have=''
  want=$(sha256sum ui/package-lock.json | cut -d' ' -f1)
  [[ -f ui/node_modules/.lock-sha256 ]] && have=$(<ui/node_modules/.lock-sha256)
  if [[ $want != "$have" ]]; then
    npm --prefix ui ci --no-audit --no-fund
    echo "$want" >ui/node_modules/.lock-sha256
  fi
}

# Whether a python with python-wled is there, found the way the Go test
# finds it.
have_pywled() {
  local py
  for py in "${GLOWSTACK_PYWLED_PYTHON:-}" /tmp/pywled-venv/bin/python python3; do
    [[ -n $py ]] && command -v "$py" >/dev/null && "$py" -I -c 'import wled, aiohttp' 2>/dev/null && return 0
  done
  return 1
}

run 'license headers' scripts/check-license-headers.sh --all
run 'no site data' scripts/check-no-site-data.sh --all
run 'front end: dependencies' ui_deps
run 'front end: dependency limit' node ui/tools/deps.ts
run 'front end: type check' npm --prefix ui run --silent typecheck
run 'front end: style rules' node ui/tools/style.ts
run 'front end: unit tests' npm --prefix ui run --silent test
run 'front end: build' npm --prefix ui run --silent build -- --logLevel warn
first_load() {
  local out
  out=$(node ui/tools/first-load.ts) || { echo "$out"; return 1; }
  echo "$out"
  grep -q '^first load: past 300 kB' <<<"$out" && notes+=("$(grep '^first load: past 300 kB' <<<"$out")")
  return 0
}
run 'front end: first-load size and chunks' first_load
if "$ui_only"; then
  echo "check.sh: passed the UI check (headers, dependencies, types, styles, unit tests and production build).${notes[*]:+ ${notes[*]}}"
  exit 0
fi
run "end-to-end: a test's page loads go through leave" node ui/tools/navigation.ts
run "the sweep's own tests, and the end-to-end step's" node --test ui/e2e/sweep/*.test.mjs ui/e2e/select/*.test.mjs ui/e2e/unit/*.test.mjs
run 'go vet' go vet ./...
have_pywled || { skipped+=('python-wled (no python with python-wled; see the top of this script)'); without+=('the python-wled tests'); }
# internal/compat's OldTag.
if git rev-parse --quiet --verify refs/tags/v1-ui-final >/dev/null; then
  export GLOWSTACK_REQUIRE_COMPAT=1
else
  skipped+=('compatibility test (no v1-ui-final tag; git fetch --tags)')
  without+=('the compatibility test')
fi
# internal/compat builds both binaries in a subprocess, so Go's test cache
# can't see a change to the code it tests: it always runs uncached.
all_pkgs=$(go list ./...)
mapfile -t pkgs < <(grep -v '/internal/compat$' <<<"$all_pkgs")
run 'go test -race' go test -race "${pkgs[@]}"
run 'compatibility test' go test -race -count=1 ./internal/compat
if compgen -G 'internal/mapview/*_test.js' >/dev/null; then
  run 'old page: Node tests' node --test internal/mapview/*_test.js
fi

fast=''
if [[ -z ${GLOWSTACK_E2E:-} && -z ${GLOWSTACK_E2E_ALL:-} ]]; then
  fast=1
elif [[ -z ${PLAYWRIGHT:-} ]]; then
  skipped+=('end-to-end tests (PLAYWRIGHT is not set)')
  without+=('the end-to-end tests')
else
  if ! node -e 'process.exit(require("fs").existsSync(require(process.env.PLAYWRIGHT).webkit.executablePath()) ? 0 : 1)'; then
    missing+=('WebKit (Playwright has none, so the WebKit smoke test did not run)')
  fi
  summary=$(mktemp)
  trap 'rm -f "$summary"' EXIT
  # It builds glowstack, glowctl and fakewled itself, after checking that
  # the page they embed is this tree's.
  run 'end-to-end tests and the sweep' node ui/e2e/select/run.mjs --summary "$summary"
  e2e=$(<"$summary")
fi

# join lists its arguments with "; ", or says "none".
join() {
  (($#)) || { echo none; return; }
  local out=$1
  shift
  for x in "$@"; do out+="; $x"; done
  echo "$out"
}
# "passed" alone is the whole check with the end-to-end tests asked for (the selector's files unchanged since they
# passed are part of it); without them asked for, "passed the fast check"; a step skipped adds WITHOUT what it left
# out, in the first words (WP7 review 7, N2).
verdict=passed
[[ -n $fast ]] && verdict='passed the fast check'
((${#without[@]})) && verdict+=" WITHOUT $(join "${without[@]}" | sed 's/; / and /g')"
[[ -n $fast ]] && verdict+='; the end-to-end tests run on request (GLOWSTACK_E2E=1, or GLOWSTACK_E2E_ALL=1 for every file)'
echo "check.sh: ${verdict}. ${e2e:+${e2e^}. }${notes:+$(join "${notes[@]}"). }Skipped: $(join "${skipped[@]}"). Not installed: $(join "${missing[@]}")."
