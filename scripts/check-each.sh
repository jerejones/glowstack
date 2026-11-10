#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

# Runs scripts/check.sh on every commit after BASE up to HEAD, oldest
# first, each in a clean checkout, and stops at the first that fails.
#
#   scripts/check-each.sh BASE
#
# The checkouts are in a throwaway clone in a temporary directory, so the
# working tree, its branches and its worktrees are never touched. Set
# PLAYWRIGHT (and have python-wled) as for check.sh, or each commit's run
# skips what check.sh skips. KEEP=1 leaves the clone for a look.

set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "usage: scripts/check-each.sh BASE" >&2
  exit 2
fi
root=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
base=$(git -C "$root" rev-parse --verify "$1^{commit}")
mapfile -t commits < <(git -C "$root" rev-list --reverse "$base..HEAD")
if ((${#commits[@]} == 0)); then
  echo "check-each.sh: no commits after $1" >&2
  exit 1
fi

tmp=$(mktemp -d -t glowstack-check-each.XXXXXX)
if [[ -z ${KEEP:-} ]]; then
  trap 'rm -rf "$tmp"' EXIT
fi
git clone --quiet --shared --no-checkout "$root" "$tmp/repo"

results=()
for c in "${commits[@]}"; do
  subject=$(git -C "$root" log -1 --format='%h %s' "$c")
  echo "=== $subject"
  git -C "$tmp/repo" checkout --quiet --detach "$c"
  # node_modules is kept between commits; check.sh reinstalls it when the
  # lockfile differs.
  git -C "$tmp/repo" clean --quiet -fdx -e ui/node_modules
  if [[ ! -x $tmp/repo/scripts/check.sh ]]; then
    echo "check-each.sh: $subject has no scripts/check.sh" >&2
    exit 1
  fi
  # Through a file, not tee /dev/stderr: that reopens the path and, when
  # stderr is redirected to a file, truncates it.
  if ! "$tmp/repo/scripts/check.sh" 2>&1 | tee "$tmp/check.log"; then
    echo "check-each.sh: FAILED at $subject" >&2
    exit 1
  fi
  results+=("$subject: $(tail -n 1 "$tmp/check.log")")
done

echo "=== check-each.sh: ${#commits[@]} commits passed"
printf '%s\n' "${results[@]}"
