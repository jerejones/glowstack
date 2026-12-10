// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The shipped fonts' subsetting (tools/fonts.py), held without a browser
// and without a font decoder: fonts.py records beside the fonts each
// file's SHA-256 and the code points its cmap holds (coverage.json).
// Here: the record is the files' (each digest matches the file on disk,
// and every shipped file is recorded); each @font-face's unicode-range in
// fonts.css is exactly what its file holds, and Inter's latin and rest
// ranges do not overlap, so a page fetches a rest file only for a
// character in it; the design's symbols are in the latin files, and a
// Greek word is in the rest files. That Chrome honours unicode-range is
// the browser's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readCss, type CssItem } from './tokens.ts';

type CssBlock = Extract<CssItem, { kind: 'block' }>;
type CssDecl = Extract<CssItem, { kind: 'decl' }>;

const UI = join(import.meta.dirname, '..');
const FONTS = join(UI, 'third_party/fonts');
const coverage = JSON.parse(readFileSync(join(FONTS, 'coverage.json'), 'utf8')) as { files: Record<string, { sha256: string; codepoints: string }> };

/** points reads a CSS unicode-range (as fonts.py writes it) as a set of code points. */
function points(range: string): Set<number> {
  const out = new Set<number>();
  for (const part of range.split(',')) {
    const m = /^\s*U\+([0-9A-F]+)(?:-([0-9A-F]+))?\s*$/i.exec(part);
    assert.ok(m, `a range: ${part}`);
    const lo = parseInt(m[1]!, 16);
    const hi = m[2] ? parseInt(m[2], 16) : lo;
    for (let c = lo; c <= hi; c++) out.add(c);
  }
  return out;
}

/** The faces in fonts.css (readCss): each file and its unicode-range, if it has one. Each face declares src once, as one url(), and the range at most once. */
const faces = readCss(readFileSync(join(UI, 'src/styles/fonts.css'), 'utf8')).filter((it): it is CssBlock => it.kind === 'block' && it.prelude === '@font-face').map((b) => {
  const decl = (name: string) => {
    const all = b.items.filter((d): d is CssDecl => d.kind === 'decl' && d.name === name);
    assert.ok(all.length <= 1, `an @font-face: ${name} declared ${all.length} times`);
    return all[0]?.value ?? null;
  };
  return {
    file: /^url\('\.\.\/\.\.\/third_party\/fonts\/([^']+)'\) format\('woff2'\)$/.exec(decl('src') ?? '')?.[1] ?? '',
    range: decl('unicode-range'),
  };
});

const SYMBOLS = '✓ ✗ ⚠ ★ ☆ ⌘K ⇧ ⌥ ⌃ ⏎ ↵ ⌫ ⎋ ▲ ▼ ▶ ◀ ● ○';
const GREEK = 'Ωραία φώτα';
const of = (s: string) => [...s].filter((c) => c.trim()).map((c) => c.codePointAt(0)!);

test('the record is the files\': every shipped font recorded, each digest the file\'s', () => {
  const shipped = readdirSync(FONTS).filter((f) => f.endsWith('.woff2')).sort();
  assert.deepEqual(Object.keys(coverage.files).sort(), shipped);
  for (const f of shipped) assert.equal(createHash('sha256').update(readFileSync(join(FONTS, f))).digest('hex'), coverage.files[f]!.sha256, `${f}: run python3 ui/tools/fonts.py --coverage`);
});

test('each face\'s unicode-range is what its file holds; latin and rest do not overlap', () => {
  assert.equal(faces.length, 5);
  for (const f of faces) {
    assert.ok(coverage.files[f.file], `${f.file} is recorded`);
    if (f.range === null) continue; // Red Hat Display, as released: no range
    assert.deepEqual([...points(f.range)].sort((a, b) => a - b), [...points(coverage.files[f.file]!.codepoints)].sort((a, b) => a - b), `${f.file}: its unicode-range is its cmap`);
  }
  for (const w of ['Regular', 'SemiBold']) {
    const latin = points(coverage.files[`Inter-${w}-latin.woff2`]!.codepoints);
    for (const c of points(coverage.files[`Inter-${w}-rest.woff2`]!.codepoints)) assert.ok(!latin.has(c), `U+${c.toString(16)} in both of Inter ${w}'s files`);
  }
});

test('the design\'s symbols are in the latin files; a Greek word is in the rest files', () => {
  for (const w of ['Regular', 'SemiBold']) {
    const latin = points(coverage.files[`Inter-${w}-latin.woff2`]!.codepoints);
    const rest = points(coverage.files[`Inter-${w}-rest.woff2`]!.codepoints);
    for (const c of of(SYMBOLS + 'Put on the house')) assert.ok(latin.has(c), `${String.fromCodePoint(c)} in Inter ${w}'s latin file`);
    for (const c of of(GREEK)) assert.ok(rest.has(c) && !latin.has(c), `${String.fromCodePoint(c)} in Inter ${w}'s rest file`);
  }
});
