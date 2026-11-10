#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

# Every check the repo has, in one run. It must pass on every commit.
#
#   scripts/check.sh
#
# It runs, stopping at the first failure:
#
#   license headers, go vet, go test -race (python-wled included) and the
#   old page's Node tests.
#
# Its last line says what it skipped and, separately, what is not
# installed. Nothing should be skipped in a review run:
#
#   python-wled  python3 -m venv /tmp/pywled-venv && /tmp/pywled-venv/bin/pip install wled
#                (or GLOWSTACK_PYWLED_PYTHON, as internal/wled/pywled_test.go finds it)

set -Eeuo pipefail
cd "$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"

skipped=()
missing=()
step=''
trap 'echo "check.sh: FAILED at: $step" >&2' ERR
run() {
  step=$1
  shift
  echo "== $step"
  "$@"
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
run 'go vet' go vet ./...
have_pywled || skipped+=('python-wled (no python with python-wled; see the top of this script)')
run 'go test -race' go test -race ./...
if compgen -G 'internal/mapview/*_test.js' >/dev/null; then
  run 'old page: Node tests' node --test internal/mapview/*_test.js
fi

# join lists its arguments with "; ", or says "none".
join() {
  (($#)) || { echo none; return; }
  local out=$1
  shift
  for x in "$@"; do out+="; $x"; done
  echo "$out"
}
echo "check.sh: passed. Skipped: $(join "${skipped[@]}"). Not installed: $(join "${missing[@]}")."
