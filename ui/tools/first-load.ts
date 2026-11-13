// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The first-load budget (plan 3.4, "Lazy loading"): the phone's first load,
// everything the built index.html makes the browser fetch before the page
// runs, must stay under 300 kB gzipped. The number is a loose alarm for a
// large accidental jump, not a measured target: the app is served on the
// house's own network, and what keeps the first load small is the chunk
// check below, which fails on the mistake itself (a screen that should
// load later pulled into the first load). That is the entry script, the
// modules Vite lists to preload with it (its static imports), the
// stylesheets, and the fonts those stylesheets give for Latin text: every
// @font-face whose unicode-range takes "A", counted at its size on disk
// (WOFF2 is compressed already). That is every face an English page can
// fetch; a face for other scripts is fetched only for a character in it.
// Chunks loaded with import() (the studio, the show editor, three.js) are
// not in index.html and do not count; that they stay out of the first
// load, and three.js in the house's own chunk, is tools/chunks.ts's,
// checked here too.
//
//   node tools/first-load.ts [path/to/index.html]
//
// Run by scripts/check.sh after the build.
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chunkProblems, readChunks, readScripts, scriptProblems } from './chunks.ts';

/** The budget, in gzipped bytes: a loose alarm, see above. */
export const BUDGET = 300_000;

/** firstLoadFiles lists the scripts and stylesheets index.html loads up front. */
export function firstLoadFiles(html: string): string[] {
  const files: string[] = [];
  const tag = /<(script|link)\b[^>]*>/gi;
  for (const [el] of html.matchAll(tag)) {
    const attr = (name: string) => new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(el)?.[1];
    const isScript = /^<script/i.test(el) && attr('type') === 'module';
    const rel = attr('rel');
    const url = isScript ? attr('src') : rel === 'modulepreload' || rel === 'stylesheet' ? attr('href') : undefined;
    if (url && !/^[a-z]+:|^\/\//i.test(url) && !files.includes(url)) files.push(url);
  }
  return files;
}

/** inRange says whether a CSS unicode-range (absent: everything) takes a code point. */
export function inRange(range: string | undefined, point: number): boolean {
  if (range === undefined) return true;
  return range.split(',').some((part) => {
    const m = /^\s*U\+([0-9a-f?]+)(?:-([0-9a-f]+))?\s*$/i.exec(part);
    if (!m?.[1]) return false;
    const lo = parseInt(m[1].replaceAll('?', '0'), 16);
    const hi = parseInt(m[2] ?? m[1].replaceAll('?', 'f'), 16);
    return point >= lo && point <= hi;
  });
}

/** latinFonts lists the font files a stylesheet's @font-face rules give for the letter A, once each. */
export function latinFonts(css: string): string[] {
  const files: string[] = [];
  for (const [, body] of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    const range = /unicode-range\s*:\s*([^;]+)/i.exec(body ?? '')?.[1];
    if (!inRange(range, 0x41)) continue;
    for (const [, , url] of (body ?? '').matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
      if (url && !/^[a-z]+:|^\/\//i.test(url) && !files.includes(url)) files.push(url);
    }
  }
  return files;
}

/** gzipSize is the size of data at gzip's highest level. */
export function gzipSize(data: Uint8Array | string): number {
  return gzipSync(data, { level: 9 }).length;
}

function main(index: string): number {
  const html = readFileSync(index, 'utf8');
  const files = firstLoadFiles(html);
  if (!files.some((f) => f.endsWith('.js'))) {
    console.error(`first load: no module script in ${index}`);
    return 1;
  }
  let total = gzipSize(html);
  let fonts = 0;
  for (const f of files) {
    const path = join(dirname(index), f);
    total += gzipSize(readFileSync(path));
    if (!f.endsWith('.css')) continue;
    for (const font of latinFonts(readFileSync(path, 'utf8'))) {
      total += statSync(join(dirname(path), font)).size;
      fonts++;
    }
  }
  const kb = (n: number) => (n / 1000).toFixed(1) + ' kB';
  const line = `first load: ${kb(total)} gzipped of ${kb(BUDGET)} (index.html, ${files.length} file${files.length === 1 ? '' : 's'} and ${fonts} font${fonts === 1 ? '' : 's'})`;
  const over = total > BUDGET;
  if (over) console.error(line + ': over budget. Load more of it with lazy() or import().');
  else console.log(line);
  const chunks = [...scriptProblems(readScripts(index)), ...chunkProblems(readChunks(index), html)];
  if (chunks.length) console.error('chunks:\n  ' + chunks.join('\n  '));
  else console.log('chunks: the desktop, the show editor, the Workshop, /kit and the house load only when used; three.js only in the house\'s chunk');
  return over || chunks.length ? 1 : 0;
}

if (import.meta.main) {
  process.exitCode = main(process.argv[2] ?? join(import.meta.dirname, '../../internal/uiapi/static/app/index.html'));
}
