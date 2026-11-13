#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Make the shipped fonts from the fonts' own releases.

    python3 ui/tools/fonts.py

Downloads the two releases named below, checks their SHA-256, and writes
into ui/third_party/fonts/:

  - Inter 4.1, Regular and SemiBold, each split in two: a "latin" file
    with the characters an English page uses, which is what a first load
    fetches, and a "rest" file with every other character in the font,
    fetched only by a page that shows one. Inter's license reserves no
    font name, so the OFL lets us subset it and keep its name.
  - Red Hat Display 5.0.0 Bold, exactly as released. Its license reserves
    the name "Red Hat", so a modified copy could not keep the name; it is
    not subset.
  - Both license texts, as released.

and writes ui/src/styles/fonts.css, the @font-face rules with each
file's unicode-range, and ui/third_party/fonts/coverage.json, each
shipped file's SHA-256 and the code points its cmap holds, which
tools/fonts.test.ts checks against the files and fonts.css. Nothing is
fetched at run time: the page loads only these files, from the host that
serves it.

    python3 ui/tools/fonts.py --coverage

writes coverage.json alone, from the files as they are, fetching nothing.

Needs fontTools with brotli (pip install fonttools brotli). It is a tool
for whoever updates the fonts, not a dependency of the build. Run it from
any directory; it finds the repo from its own path.
"""

import hashlib
import io
import json
import os
import sys
import urllib.request
import zipfile

from fontTools import subset
from fontTools.ttLib import TTFont

INTER = {
    'url': 'https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip',
    'sha256': '9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e',
}
RED_HAT = {
    'url': 'https://github.com/RedHatOfficial/RedHatFont/archive/refs/tags/5.0.0.zip',
    'sha256': '0f1da064fbef1f927b55dd38ad92b721532e8da9340daa3141defaf851e81311',
}

# What an English page uses: Basic Latin and Latin-1, the punctuation
# block (dashes, quotes, the ellipsis, bullets), arrows, the euro, the
# minus and a few spacing marks. The same set the common web "latin"
# subset uses, plus the arrows and the symbols the design's screens show:
# the check and cross, the warning sign, the stars, the keys a desktop
# shortcut names (command, shift, option, control, return, delete,
# escape), and the triangles and circles of a list or a status.
LATIN = (
    [(0x0000, 0x00FF), (0x0131, 0x0131), (0x0152, 0x0153), (0x02BB, 0x02BC),
     (0x02C6, 0x02C6), (0x02DA, 0x02DA), (0x02DC, 0x02DC), (0x0304, 0x0304),
     (0x0308, 0x0308), (0x0329, 0x0329), (0x2000, 0x206F), (0x20AC, 0x20AC),
     (0x2122, 0x2122), (0x2190, 0x2199), (0x2212, 0x2212), (0x2215, 0x2215),
     (0xFEFF, 0xFEFF), (0xFFFD, 0xFFFD)]
    + [(c, c) for c in (
        0x2713, 0x2717,          # check, cross
        0x26A0,                  # warning sign
        0x2605, 0x2606,          # stars
        0x2318, 0x21E7, 0x2325,  # command, shift, option
        0x2303, 0x23CE, 0x21B5,  # control, return
        0x232B, 0x238B,          # delete, escape
        0x25B2, 0x25BC, 0x25B6, 0x25C0,  # triangles
        0x25CF, 0x25CB,          # circles
    )]
)

# OpenType features kept besides fontTools' defaults (kerning, ligatures,
# marks, contextual forms): tabular numbers and the single-storey a, which
# the body text turns on, and case-sensitive forms.
FEATURES = ['tnum', 'cv11', 'case']

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'ui', 'third_party', 'fonts')
CSS = os.path.join(ROOT, 'ui', 'src', 'styles', 'fonts.css')


def fetch(release):
    with urllib.request.urlopen(release['url']) as r:
        data = r.read()
    got = hashlib.sha256(data).hexdigest()
    if got != release['sha256']:
        sys.exit(f"{release['url']}: sha256 {got}, want {release['sha256']}")
    return zipfile.ZipFile(io.BytesIO(data))


def codepoints(ranges):
    return {c for lo, hi in ranges for c in range(lo, hi + 1)}


def ranges_of(points):
    """ranges_of writes a set of code points as a CSS unicode-range."""
    out, run = [], None
    for c in sorted(points):
        if run and c == run[1] + 1:
            run[1] = c
        else:
            if run:
                out.append(run)
            run = [c, c]
    if run:
        out.append(run)
    return ', '.join(f'U+{lo:04X}' if lo == hi else f'U+{lo:04X}-{hi:04X}' for lo, hi in out)


def make_subset(data, points, path):
    """make_subset writes the glyphs for points from a font file, as WOFF2, and returns the code points it holds."""
    font = TTFont(io.BytesIO(data))
    opts = subset.Options()
    opts.flavor = 'woff2'
    opts.layout_features = opts.layout_features + FEATURES
    opts.name_IDs = ['*']  # keep the copyright and license records
    opts.name_languages = ['*']
    opts.notdef_outline = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=points)
    sub.subset(font)
    font.flavor = 'woff2'
    font.save(path)
    return set(TTFont(path).getBestCmap())


def write_coverage():
    """write_coverage records each shipped font file's SHA-256 and the code points its cmap holds."""
    files = {}
    for name in sorted(os.listdir(OUT)):
        if not name.endswith('.woff2'):
            continue
        path = os.path.join(OUT, name)
        with open(path, 'rb') as f:
            digest = hashlib.sha256(f.read()).hexdigest()
        files[name] = {'sha256': digest, 'codepoints': ranges_of(set(TTFont(path).getBestCmap()))}
    with open(os.path.join(OUT, 'coverage.json'), 'w') as f:
        json.dump({'generated': 'ui/tools/fonts.py', 'files': files}, f, indent=1)
        f.write('\n')


def main():
    if sys.argv[1:] == ['--coverage']:
        write_coverage()
        return
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(os.path.dirname(CSS), exist_ok=True)
    inter = fetch(INTER)
    red_hat = fetch(RED_HAT)

    faces = []
    latin = codepoints(LATIN)
    for weight, name in ((400, 'Regular'), (600, 'SemiBold')):
        data = inter.read(f'web/Inter-{name}.woff2')
        everything = set(TTFont(io.BytesIO(data)).getBestCmap())
        first = make_subset(data, latin & everything, os.path.join(OUT, f'Inter-{name}-latin.woff2'))
        rest = make_subset(data, everything - first, os.path.join(OUT, f'Inter-{name}-rest.woff2'))
        # The two ranges do not overlap, so a page fetches the rest file only for a character in it.
        faces.append(('Inter', weight, f'Inter-{name}-rest.woff2', ranges_of(rest)))
        faces.append(('Inter', weight, f'Inter-{name}-latin.woff2', ranges_of(first)))
    with open(os.path.join(OUT, 'Inter-LICENSE.txt'), 'wb') as f:
        f.write(inter.read('LICENSE.txt'))

    base = 'RedHatFont-5.0.0/'
    with open(os.path.join(OUT, 'RedHatDisplay-Bold.woff2'), 'wb') as f:
        f.write(red_hat.read(base + 'fonts/Proportional/RedHatDisplay/webfonts/RedHatDisplay-Bold.woff2'))
    faces.append(('Red Hat Display', 700, 'RedHatDisplay-Bold.woff2', None))
    for src, dst in (('OFL.txt', 'RedHat-OFL.txt'), ('LICENSE', 'RedHat-LICENSE.txt')):
        with open(os.path.join(OUT, dst), 'wb') as f:
            f.write(red_hat.read(base + src))

    rules = []
    for family, weight, file, urange in faces:
        lines = [
            '@font-face {',
            f"  font-family: '{family}';",
            '  font-style: normal;',
            f'  font-weight: {weight};',
            '  font-display: swap;',
            f"  src: url('../../third_party/fonts/{file}') format('woff2');",
        ]
        if urange:
            lines.append(f'  unicode-range: {urange};')
        lines.append('}')
        rules.append('\n'.join(lines))
    with open(CSS, 'w') as f:
        f.write(
            '/* This Source Code Form is subject to the terms of the Mozilla Public\n'
            ' * License, v. 2.0. If a copy of the MPL was not distributed with this\n'
            ' * file, You can obtain one at https://mozilla.org/MPL/2.0/. */\n\n'
            '/* Code generated by ui/tools/fonts.py. DO NOT EDIT.\n'
            ' * The shipped fonts (ui/third_party/fonts/README.md). Only url() sources:\n'
            ' * never local(), so every screen draws the same letters. */\n\n'
            + '\n\n'.join(rules) + '\n'
        )
    write_coverage()
    for name in sorted(os.listdir(OUT)):
        print(f'{os.path.getsize(os.path.join(OUT, name)):>8}  {name}')


if __name__ == '__main__':
    main()
