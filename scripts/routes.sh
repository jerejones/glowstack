#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

# Every screen of the new UI as a path, for a running instance: each row
# of the route table (ui/src/app/routes.ts) with real ids, every view,
# /?tools=off and /device?tools=off, and one unknown path. The sweep and
# scripts/shots.sh visit these; reviewers hand them to measure.js.
#
#   scripts/routes.sh URL [--mount /v2/] [--csv]
#
#   URL      the server, e.g. http://127.0.0.1:5171 (from scripts/dev.sh)
#   --mount  where the page is mounted (default /v2/; / after cutover)
#   --csv    one comma-separated line, for measure.js's --routes
#
# Where each id comes from is in ui/tools/routes.ts. Start the server with
# --busy so the look routes name a look that is on.

set -euo pipefail
root=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
exec node "$root/ui/tools/routes.ts" "$@"
