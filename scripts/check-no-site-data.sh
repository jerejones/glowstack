#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

# Public-repo guardrail: rejects real/private LAN IPv4 addresses (RFC 1918:
# 10/8, 172.16/12, 192.168/16) and globally-administered MAC addresses in
# tracked or staged files. Use RFC 5737 documentation IPs (192.0.2.0/24,
# 198.51.100.0/24, 203.0.113.0/24), loopback (127.0.0.0/8), and locally
# administered MACs (02:00:00:...).
#
#   scripts/check-no-site-data.sh                check staged files
#   scripts/check-no-site-data.sh --all          check tracked + untracked non-ignored files
#   scripts/check-no-site-data.sh --files f...   check explicit paths

set -euo pipefail

mode=staged
files=()
if [[ "${1:-}" == "--all" ]]; then
  mode=all
  mapfile -t files < <(git ls-files --cached --others --exclude-standard)
elif [[ "${1:-}" == "--files" ]]; then
  mode=files
  shift
  files=("$@")
else
  mapfile -t files < <(git diff --cached --name-only --diff-filter=ACMR)
fi

if ((${#files[@]} == 0)); then
  exit 0
fi

python3 - "$mode" "${files[@]}" <<'PY'
import re
import subprocess
import sys

mode = sys.argv[1]
files = sys.argv[2:]

SKIP_EXT = (
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2",
    ".ttf", ".otf", ".glb", ".bin", ".pdf", ".zip", ".gz", ".sum",
)
PRIVATE_IP = re.compile(
    r"(?<![\d.])(?:10\.(?:\d{1,3}\.){2}\d{1,3}"
    r"|192\.168\.\d{1,3}\.\d{1,3}"
    r"|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?![\d.])"
)
MAC_ADDR = re.compile(r"(?<![0-9a-fA-F:])(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}(?![0-9a-fA-F:])")

def valid_ipv4(ip: str) -> bool:
    parts = ip.split(".")
    return len(parts) == 4 and all(0 <= int(p) <= 255 for p in parts)

def should_skip(path: str) -> bool:
    if path == "scripts/check-no-site-data.sh":
        return True
    if "/third_party/" in path or path.startswith("third_party/") or "/vendor/" in path or path.startswith("vendor/"):
        return True
    if path.endswith("package-lock.json") or path.endswith(SKIP_EXT):
        return True
    return False

problems = []
for f in files:
    if should_skip(f):
        continue
    if mode == "staged":
        try:
            raw = subprocess.check_output(["git", "show", f":{f}"])
        except subprocess.CalledProcessError:
            continue
    else:
        try:
            with open(f, "rb") as fh:
                raw = fh.read()
        except OSError:
            continue
    if b"\x00" in raw[:8192]:
        continue
    text = raw.decode("utf-8", errors="replace")
    for lineno, line in enumerate(text.splitlines(), 1):
        for m in PRIVATE_IP.finditer(line):
            ip = m.group(0)
            if valid_ipv4(ip):
                problems.append(
                    f"{f}:{lineno}: private LAN IP {ip} is forbidden in this public repo "
                    f"(use RFC 5737 192.0.2.0/24 or loopback 127.0.0.1)"
                )
        for m in MAC_ADDR.finditer(line):
            mac = m.group(0).lower()
            if mac in ("00:00:00:00:00:00", "ff:ff:ff:ff:ff:ff"):
                continue
            first_byte = int(mac[:2], 16)
            if (first_byte & 0x02) == 0:
                problems.append(
                    f"{f}:{lineno}: globally-administered MAC {mac} is forbidden in this public repo "
                    f"(use a locally administered 02:… sample MAC)"
                )

if problems:
    sys.stderr.write("Site-data check failed (this repo is public):\n")
    for p in problems:
        sys.stderr.write(f"  {p}\n")
    sys.exit(1)
PY
