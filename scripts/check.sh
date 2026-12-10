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
#   license headers, no site data, lint (Biome), type check, unit tests,
#   build, the first-load size (printed; past 300 kB gzipped a note in the
#   last line that it is worth a look, never a failure: decision 23) and
#   the chunk check (what loads only when used, which fails), and the
#   architecture check (layers and import cycles). The repository-wide
#   check adds the end-to-end helpers' unit tests, go vet and go test -race
#   (python-wled included).
#
# The end-to-end tests (Playwright: ui/e2e, the smoke check included) run
# only on request, before a cutover or a push, not on every change:
#
#   GLOWSTACK_E2E=1 scripts/check.sh
#
# For the inner loop, the smoke check runs on some routes alone:
#
#   SMOKE_ROUTES=looks,look/* PLAYWRIGHT=… node --test ui/e2e/smoke.test.mjs
#
# Without the end-to-end tests asked for, the last line's first words are
# "check.sh: passed the fast check"; with them, "check.sh: passed". With a
# step skipped they are "check.sh: passed WITHOUT" what it left out ("the
# end-to-end tests" when asked for and PLAYWRIGHT is unset, "the
# python-wled tests"). Nothing should be skipped in a review run:
#
#   PLAYWRIGHT   path to the Playwright package, for the end-to-end tests
#                (e.g. /usr/local/lib/node_modules/@playwright/cli/node_modules/playwright)
#   python-wled  python3 -m venv /tmp/pywled-venv && /tmp/pywled-venv/bin/pip install wled
#                (or GLOWSTACK_PYWLED_PYTHON, as internal/wled/pywled_test.go finds it)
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
if "$ui_only" && [[ -n ${GLOWSTACK_E2E:-} ]]; then
  echo 'Use scripts/check.sh without --ui when requesting browser tests.' >&2
  exit 2
fi

skipped=()
# What a skip leaves out, as the last line's first words say it (passed WITHOUT …).
without=()
missing=()
notes=()
step=''
trap 'echo "check.sh: FAILED at: $step" >&2' ERR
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
run 'front end: lint' npm --prefix ui run --silent lint
run 'front end: type check' npm --prefix ui run --silent typecheck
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
run 'front end: architecture' node ui/tools/arch.ts
if "$ui_only"; then
  echo "check.sh: passed the UI check (headers, site data, lint, types, unit tests, production build, first load and architecture).${notes[*]:+ ${notes[*]}}"
  exit 0
fi
run "end-to-end helpers' unit tests" node --test ui/e2e/unit/*.test.mjs
run 'go vet' go vet ./...
have_pywled || { skipped+=('python-wled (no python with python-wled; see the top of this script)'); without+=('the python-wled tests'); }
run 'go test -race' go test -race ./...

fast=''
if [[ -z ${GLOWSTACK_E2E:-} ]]; then
  fast=1
elif [[ -z ${PLAYWRIGHT:-} ]]; then
  skipped+=('end-to-end tests (PLAYWRIGHT is not set)')
  without+=('the end-to-end tests')
else
  if ! node -e 'process.exit(require("fs").existsSync(require(process.env.PLAYWRIGHT).webkit.executablePath()) ? 0 : 1)'; then
    missing+=('WebKit (Playwright has none, so the WebKit smoke test did not run)')
  fi
  # The binaries built once from this tree (after the build above, so they embed this page), for every spec.
  bin=$(mktemp -d)
  trap 'rm -rf "$bin"' EXIT
  run 'end-to-end: build glowstack, glowctl and fakewled' go build -o "$bin/" ./cmd/glowstack ./cmd/glowctl ./cmd/fakewled
  export GLOWSTACK_BIN="$bin/glowstack" GLOWCTL_BIN="$bin/glowctl"
  run 'end-to-end tests' node --test ui/e2e/*.test.mjs
fi

# join lists its arguments with "; ", or says "none".
join() {
  (($#)) || { echo none; return; }
  local out=$1
  shift
  for x in "$@"; do out+="; $x"; done
  echo "$out"
}
# "passed" alone is the whole check with the end-to-end tests asked for; without them asked for, "passed the fast
# check"; a step skipped adds WITHOUT what it left out, in the first words (WP7 review 7, N2).
verdict=passed
[[ -n $fast ]] && verdict='passed the fast check'
((${#without[@]})) && verdict+=" WITHOUT $(join "${without[@]}" | sed 's/; / and /g')"
[[ -n $fast ]] && verdict+='; the end-to-end tests run on request (GLOWSTACK_E2E=1)'
echo "check.sh: ${verdict}. ${notes:+$(join "${notes[@]}"). }Skipped: $(join "${skipped[@]}"). Not installed: $(join "${missing[@]}")."
