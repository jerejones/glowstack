#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

# Runs an example site for working on the UI: fake controllers on loopback,
# Glowstack sending to them, and Vite serving the new page with hot reload.
# Prints the URLs and runs until Ctrl-C, then stops everything it started.
# Started in the background from a script, it cannot catch SIGINT (bash
# ignores it there), so stop it with SIGTERM (`kill PID`) instead.
#
#   scripts/dev.sh [--built] [--practice] [--dark] [--busy] [SITE]
#
#   SITE        a folder under examples/ with config/ (and usually data/);
#               default examples/fictional-large
#   --built     no Vite: build the page, embed it and serve it from the
#               binary at /v2/, as reviewers and measure.js see it
#   --practice  no fake controllers and no output (--output none)
#   --dark      start with every zone at 0%
#   --busy      put the site's standard looks on with its busy.sh
#
# A site's fake/fakewled.flags, when it has one, is passed to fakewled
# (the large site leaves three controllers unstarted and lets one stop on
# request: kill -USR1 the fakewled PID printed below, -USR2 to restart it).
#
# Glowstack runs on a copy of the site's data folder in a temporary
# directory, never on the committed one, so a run leaves the tree clean.
# Every port is picked free at start, so several runs can share a machine.
# Nothing here can reach a real controller: only sites under examples/ are
# accepted, and output goes to the fakes on 127.0.0.1 or nowhere.

set -euo pipefail

usage() { sed -n '/^#   scripts\/dev.sh/,/^#   --busy/p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2; }

root=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
built='' practice='' dark='' busy='' site=''
for arg in "$@"; do
  case $arg in
    --built) built=1 ;;
    --practice) practice=1 ;;
    --dark) dark=1 ;;
    --busy) busy=1 ;;
    -h | --help | -*) usage ;;
    *) [[ -z $site ]] || usage; site=$arg ;;
  esac
done
site=$(realpath -e -- "${site:-$root/examples/fictional-large}")
case $site/ in
  "$root"/examples/?*/) ;;
  *) echo "dev.sh: $site is not under $root/examples/; only example sites are run here" >&2; exit 2 ;;
esac
[[ -d $site/config ]] || { echo "dev.sh: $site has no config/ folder" >&2; exit 2; }
[[ -z $busy || -x $site/busy.sh ]] || { echo "dev.sh: --busy: $site has no busy.sh" >&2; exit 2; }

tmp=$(mktemp -d -t glowstack-dev.XXXXXX)
pids=()
cleanup() {
  trap - EXIT INT TERM
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

mkdir -p "$tmp/data" "$tmp/bin"
[[ -d $site/data ]] && cp -R "$site/data/." "$tmp/data/"

# free_block N: a port P with P..P+N-1 all free for TCP and UDP on loopback.
free_block() {
  local n=$1 p used
  used=$(ss -Htuan | awk '{print $5}' | sed 's/.*://' | sort -u)
  for _ in $(seq 200); do
    p=$((20000 + RANDOM % 40000))
    if ! seq "$p" $((p + n - 1)) | grep -qxF -f <(echo "$used"); then
      echo "$p"
      return
    fi
  done
  echo "dev.sh: no free ports found" >&2
  exit 1
}

cd "$root"
[[ -d ui/node_modules ]] || npm --prefix ui ci --no-audit --no-fund
if [[ -n $built ]]; then
  echo "dev.sh: building the page"
  npm --prefix ui run --silent build -- --logLevel warn
fi
go build -o "$tmp/bin/" ./cmd/glowstack ./cmd/glowctl ./cmd/fakewled

out=(--output none)
output='none (practice)'
if [[ -z $practice ]]; then
  # One port per controller; 64 is more than any example has.
  fakes=$(free_block 64)
  flags=()
  [[ -f $site/fake/fakewled.flags ]] && read -r -a flags <"$site/fake/fakewled.flags"
  "$tmp/bin/fakewled" --from-config "$site/config" --base-port "$fakes" --stats 0 "${flags[@]}" >"$tmp/fakewled.log" 2>&1 &
  pids+=($!)
  out=(--loopback "$fakes")
  output="fake controllers on 127.0.0.1 from port $fakes (fakewled PID $!${flags[*]:+; ${flags[*]}})"
fi

"$tmp/bin/glowstack" --config "$site/config" --data "$tmp/data" --http 127.0.0.1:0 \
  --wled-bind 127.0.0.1:0 "${out[@]}" >"$tmp/glowstack.out" 2>"$tmp/glowstack.log" &
pids+=($!)
addr=''
for _ in $(seq 300); do
  addr=$(sed -n 's/.*msg="http listening" addr=\([^ ]*\).*/\1/p' "$tmp/glowstack.log" | head -n 1)
  [[ -n $addr ]] && break
  kill -0 "${pids[-1]}" 2>/dev/null || { cat "$tmp/glowstack.log" >&2; exit 1; }
  sleep 0.1
done
[[ -n $addr ]] || { echo "dev.sh: glowstack did not start" >&2; cat "$tmp/glowstack.log" >&2; exit 1; }
server=http://$addr

if [[ -n $dark ]]; then
  for zone in $("$tmp/bin/glowctl" --server "$server" --json zones |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).zones.map(z=>z.id).join("\n")))'); do
    "$tmp/bin/glowctl" --server "$server" bri "$zone" 0 >/dev/null
  done
fi

if [[ -n $busy ]]; then
  GLOWCTL=$tmp/bin/glowctl GLOWSTACK_URL=$server "$site/busy.sh"
fi

page=$server/v2/
if [[ -z $built ]]; then
  vite=$(free_block 1)
  (cd ui && GLOWSTACK_URL=$server exec node_modules/.bin/vite --host 127.0.0.1 --port "$vite" --strictPort \
    --clearScreen false >"$tmp/vite.log" 2>&1) &
  pids+=($!)
  for _ in $(seq 300); do
    grep -q "127.0.0.1:$vite" "$tmp/vite.log" && break
    kill -0 "${pids[-1]}" 2>/dev/null || { cat "$tmp/vite.log" >&2; exit 1; }
    sleep 0.1
  done
  page=http://127.0.0.1:$vite/v2/
fi

cat <<EOF

  Site:      ${site#"$root"/} (data copied to $tmp/data)
  Output:    $output
  New page:  $page${built:+ (the embedded build)}
  Old page:  $server/
  API:       $server/api/v1/   (GLOWSTACK_URL=$server glowctl …)
  Logs:      $tmp/*.log

  Ctrl-C stops everything and deletes $tmp.
EOF
status=0
wait -n "${pids[@]}" || status=$?
echo "dev.sh: a process stopped (exit $status); see the logs above" >&2
for f in "$tmp"/*.log; do echo "== $f" >&2; tail -n 20 "$f" >&2; done
exit "${status:-1}"
