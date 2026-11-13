# The shipped fonts

The new UI draws all its text with two families, served by Glowstack itself.
No page asks any other host for a font, and no rule names a font installed on
the device (`local()`), so every screen draws the same letters.

| File | Family, weight | From | What was done to it |
|---|---|---|---|
| `Inter-Regular-latin.woff2` | Inter 400 | Inter 4.1, `web/Inter-Regular.woff2` | Subset: the characters an English page uses (see below) |
| `Inter-Regular-rest.woff2` | Inter 400 | the same file | Subset: every other character in the font |
| `Inter-SemiBold-latin.woff2` | Inter 600 | Inter 4.1, `web/Inter-SemiBold.woff2` | As Regular |
| `Inter-SemiBold-rest.woff2` | Inter 600 | the same file | As Regular |
| `RedHatDisplay-Bold.woff2` | Red Hat Display 700 | Red Hat Font 5.0.0, `fonts/Proportional/RedHatDisplay/webfonts/RedHatDisplay-Bold.woff2` | Nothing: byte for byte as released |
| `Inter-LICENSE.txt` | | Inter 4.1, `LICENSE.txt` | Nothing |
| `RedHat-OFL.txt`, `RedHat-LICENSE.txt` | | Red Hat Font 5.0.0, `OFL.txt` and `LICENSE` | Nothing. The two differ only in their copyright line; `LICENSE` names the Reserved Font Name |

## Sources

| Release | URL | SHA-256 of the download |
|---|---|---|
| Inter 4.1 (2024-11-16) | <https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip> | `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e` |
| Red Hat Font 5.0.0 (2025-03-06) | <https://github.com/RedHatOfficial/RedHatFont/archive/refs/tags/5.0.0.zip> (the release is the tagged tree; it has no attached files) | `0f1da064fbef1f927b55dd38ad92b721532e8da9340daa3141defaf851e81311` |

Both are under the SIL Open Font License 1.1, whose text is beside the files.

## Why Inter is split, and why that is allowed

The first load of the phone page has a budget of 300 kB gzipped, and the
fonts it fetches count against it (`ui/tools/first-load.ts`). The released
Inter files are about 112 kB per weight. Split, the part an English page
fetches is about 22 kB per weight; a page fetches the rest file of a weight
only when it shows a character in it (a Greek or Cyrillic letter, say), as
each file's `unicode-range` in `ui/src/styles/fonts.css` tells the browser.

The OFL allows modified versions. A modified version may not use a
Reserved Font Name. Inter's license reserves none, so the split files keep
the name Inter. Red Hat's `LICENSE` reserves "Red Hat", so its file is
shipped unmodified, and it is small enough not to need it.

The "latin" set is Basic Latin and Latin-1, the general punctuation block,
arrows (U+2190 to U+2199), the euro, the trademark sign, the minus and a few
spacing marks, plus the symbols the design's screens show: the check and
cross (U+2713, U+2717), the warning sign (U+26A0), the stars (U+2605,
U+2606), the keys a desktop shortcut names (⌘ U+2318, ⇧ U+21E7, ⌥ U+2325,
⌃ U+2303, ⏎ U+23CE, ↵ U+21B5, ⌫ U+232B, ⎋ U+238B), and the triangles and
circles of a list or a status (U+25B2, U+25BC, U+25B6, U+25C0, U+25CF,
U+25CB). A character outside it costs the first load the whole rest file
(about 82 kB), so a screen that needs another symbol adds it here and runs
the script again; the end-to-end tests fail when a first load fetches a rest
file (`ui/e2e/harness.mjs`, `restFonts`).

Both halves keep fontTools' default OpenType features (kerning, contextual
forms, fractions) plus `tnum` (tabular numbers), `cv11` (the single-storey
a) and `case`, and every name record, copyright and license included. No
character of the release is lost: the two halves hold all 2,852 of them
(311 and 2,541), with no overlap. What is dropped is the glyphs reached
only through the other features: the stylistic sets `ss01` to `ss08`, the
character variants `cv01` to `cv14` other than `cv11`, the slashed `zero`,
proportional numbers (`pnum`), superiors and inferiors (`sups`, `subs`,
`sinf`), ordinals (`ordn`), capital spacing (`cpsp`), and `dlig`, `salt`, `aalt`. Turning one of those on draws nothing
different until the script keeps it (`FEATURES` in `ui/tools/fonts.py`).

The UI uses three weights: Inter at 400 and 600 for text, and Red Hat
Display at 700 for titles and numbers (`ui/src/styles/tokens.css`).

## Updating

`python3 ui/tools/fonts.py` downloads both releases, checks the hashes above,
and writes every file here and `ui/src/styles/fonts.css`. It needs
`fonttools` and `brotli` from pip; nothing in the build needs them. To move to
a new release, change the URL and hash at the top of the script and update
this file.
