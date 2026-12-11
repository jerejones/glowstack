#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

# Screenshots of every screen before and after a slice, and which changed
# (plan section 1, rule 6: "Nothing else moved").
#
#   scripts/shots.sh BASE..TIP OUT       the slice: OUT/before (BASE), OUT/after
#                                        (TIP, default HEAD) and OUT/changes.md
#   scripts/shots.sh REV OUT             one set, of a commit
#   scripts/shots.sh --url URL OUT       one set, of a running instance
#   scripts/shots.sh --compare BEFORE AFTER OUT
#                                        which screens of two sets changed
#
# A set is every path scripts/routes.sh lists, at 390, 768, 1024 and
# 1440 px, at 100% text with reduced motion, full page, one PNG each, with
# shots.json listing them. changes.md lists the changed screens first,
# each with the share of pixels that moved and a picture of the change,
# then the new, gone and unchanged ones: account for every changed screen
# outside the slice's scope.
#
# Each commit is built in a throwaway clone (the working tree, its
# branches and worktrees are never touched) and run on its own
# examples/fictional-large with the standard looks on (busy.sh), with no
# output and on a free loopback port. The route table is this checkout's,
# so a route the older commit lacks shows its not-found screen there; the
# ids in each path come from each commit's own instance, so a row whose
# chosen id differs shows as one path gone and one new (docs/architecture.md,
# F4c.5). Each set holds at most eight pages open at once (F4c.3). Needs
# PLAYWRIGHT, as scripts/check.sh does, and Go and Node.

set -euo pipefail
root=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
cli=$root/ui/e2e/shots/cli.mjs

usage() { sed -n '/^#   scripts\/shots.sh BASE/,/^#  *which screens/p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2; }
[[ -n ${PLAYWRIGHT:-} ]] || { echo "shots.sh: set PLAYWRIGHT to the Playwright package (see scripts/check.sh)" >&2; exit 2; }

if [[ ${1:-} == --compare ]]; then
  (($# == 4)) || usage
  mkdir -p "$4"
  exec node "$cli" compare "$2" "$3" "$4"
fi
if [[ ${1:-} == --url ]]; then
  (($# == 3)) || usage
  exec node "$cli" take "$3" --url "$2"
fi
(($# == 2)) || usage

tmp=$(mktemp -d -t glowstack-shots.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
clone=$tmp/repo

# safe_rm_out refuses to delete /, ., .., $HOME, or the repo root.
safe_rm_out() {
  local target=$1 resolved
  if [[ -z $target || $target == / || $target == . || $target == .. ]]; then
    echo "shots.sh: refusing to remove unsafe output path: $target" >&2
    exit 2
  fi
  resolved=$(realpath -m -- "$target")
  if [[ $resolved == / || $resolved == "${HOME:-/}" || $resolved == "$root" ]]; then
    echo "shots.sh: refusing to remove unsafe output path: $target ($resolved)" >&2
    exit 2
  fi
  rm -rf -- "$target"
}

# shoot REV OUT: build REV in the clone and take a set of it into OUT.
shoot() {
  local rev=$1 out=$2 sha mount
  sha=$(git -C "$root" rev-parse --verify "$rev^{commit}")
  [[ -d $clone ]] || git clone --quiet --shared --no-checkout "$root" "$clone"
  git -C "$clone" checkout --quiet --force --detach "$sha"
  echo "== shots: building $(git -C "$root" log -1 --format='%h %s' "$sha")"
  # The front end's packages: this checkout's when the lockfile is the
  # same, else installed from the commit's lockfile.
  rm -rf "$clone/ui/node_modules"
  if cmp -s "$clone/ui/package-lock.json" "$root/ui/package-lock.json" && [[ -d $root/ui/node_modules ]]; then
    ln -s "$root/ui/node_modules" "$clone/ui/node_modules"
  else
    npm --prefix "$clone/ui" ci --no-audit --no-fund >/dev/null
  fi
  npm --prefix "$clone/ui" run --silent build -- --logLevel warn
  (cd "$clone" && go build -o "$tmp/glowstack" ./cmd/glowstack && go build -o "$tmp/glowctl" ./cmd/glowctl)
  # Where that commit serves the page: internal/uiapi's PagePath (/v2/)
  # before the cutover, / once internal/httpapi/static.go serves it.
  mount=/
  if [[ -f $clone/internal/uiapi/uiapi.go ]]; then
    mount=$(sed -nE 's/.*PagePath += "(.*)".*/\1/p' "$clone/internal/uiapi/uiapi.go")
  fi
  safe_rm_out "$out"
  node "$cli" take "$out" --bin "$tmp/glowstack" --ctl "$tmp/glowctl" \
    --site "$clone/examples/fictional-large" --mount "${mount:-/}" --label "$(git -C "$root" log -1 --format='%h %s' "$sha")"
}

if [[ $1 == *..* ]]; then
  base=${1%%..*} tip=${1#*..}
  out=$2
  mkdir -p "$out"
  shoot "$base" "$out/before"
  shoot "${tip:-HEAD}" "$out/after"
  node "$cli" compare "$out/before" "$out/after" "$out"
else
  shoot "$1" "$2"
fi
