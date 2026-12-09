#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

# Checks that every source file carries Mozilla's exact Exhibit A MPL-2.0
# notice near the top, with only allowed preamble lines before it, and (in Go)
# a blank line before the `package` statement so it never attaches as a package
# doc comment.
#
#   scripts/check-license-headers.sh          check files staged for commit
#   scripts/check-license-headers.sh --all    check every tracked file and every
#                                             untracked one git doesn't ignore (CI)
#   scripts/check-license-headers.sh --files f1 [f2 ...]   check explicit paths
#
# Run by .githooks/pre-commit and scripts/check.sh.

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

HEAD_LINES = 18
LINE1 = "This Source Code Form is subject to the terms of the Mozilla Public"
LINE2 = "License, v. 2.0. If a copy of the MPL was not distributed with this"
LINE3 = "file, You can obtain one at https://mozilla.org/MPL/2.0/."

SOURCE_EXT = re.compile(r"\.(?:go|sh|bash|css|html|py|js|mjs|cjs|jsx|ts|mts|cts|tsx)$")
SOURCE_SPECIAL = re.compile(r"(?:^|/)(?:Dockerfile(?:\..+)?|Makefile)$")
EXEMPT_DIR = re.compile(r"(?:^|/)(?:vendor|third_party|testdata)/")
GENERATED = re.compile(r"Code generated .* DO NOT EDIT\.")

def is_source(path: str) -> bool:
    if EXEMPT_DIR.search(path):
        return False
    return bool(
        SOURCE_EXT.search(path)
        or SOURCE_SPECIAL.search(path)
        or path.startswith(".githooks/")
    )

def allowed_preamble(trimmed: str) -> bool:
    if not trimmed:
        return True
    if trimmed.startswith(("#!", "//go:build", "// +build")):
        return True
    if "SPDX-License-Identifier" in trimmed:
        return True
    if trimmed in ("/*", "<!--") or trimmed.lower() == "<!doctype html>":
        return True
    return False

problems = []
for f in files:
    if not is_source(f):
        continue
    if mode == "staged":
        try:
            raw = subprocess.check_output(["git", "show", f":{f}"])
        except subprocess.CalledProcessError:
            continue
        lines = raw.decode("utf-8", errors="replace").splitlines()[:HEAD_LINES]
    else:
        try:
            with open(f, "r", encoding="utf-8", errors="replace") as fh:
                lines = []
                for _ in range(HEAD_LINES):
                    ln = fh.readline()
                    if not ln:
                        break
                    lines.append(ln.rstrip("\r\n"))
        except OSError:
            continue

    content = "\n".join(lines)
    if GENERATED.search(content):
        continue

    if LINE1 not in content or LINE2 not in content or LINE3 not in content:
        problems.append(f"{f}: missing or altered MPL-2.0 Exhibit A notice in first {HEAD_LINES} lines")
        continue

    l1_idx = next(i for i, l in enumerate(lines) if LINE1 in l)
    l3_idx = next(i for i, l in enumerate(lines) if LINE3 in l)
    for pre in lines[:l1_idx]:
        trimmed = pre.strip()
        if not allowed_preamble(trimmed):
            problems.append(f"{f}: unexpected preamble before MPL-2.0 notice: {trimmed}")
            break

    if f.endswith(".go"):
        pkg_idx = next((i for i, l in enumerate(lines) if re.match(r"^\s*package\s+", l)), None)
        if pkg_idx is not None and pkg_idx == l3_idx + 1:
            problems.append(
                f"{f}: leave a blank line between the MPL-2.0 notice and 'package' "
                f"(otherwise it becomes the package doc)"
            )

if problems:
    sys.stderr.write(
        "License header check failed. Every source file must start with Mozilla's exact Exhibit A notice:\n\n"
        "  // This Source Code Form is subject to the terms of the Mozilla Public\n"
        "  // License, v. 2.0. If a copy of the MPL was not distributed with this\n"
        "  // file, You can obtain one at https://mozilla.org/MPL/2.0/.\n\n"
        "(Use `#` for shell/Python/Dockerfile/Makefile, `<!-- ... -->` for HTML, `/* ... */` or `//` for CSS/JS/TS. "
        "In Go, leave a blank line before `package`.)\n\n"
        "Failures:\n"
    )
    for p in problems:
        sys.stderr.write(f"  {p}\n")
    sys.exit(1)
PY
