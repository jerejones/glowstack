// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The first-load budget (plan 3.4, "Lazy loading"): the phone's first load,
// everything the built index.html makes the browser fetch before the page
// runs, must stay under 200 kB gzipped. That is the entry script, the
// modules Vite lists to preload with it (its static imports) and the
// stylesheets. Chunks loaded with import() (the studio, the show editor,
// three.js) are not in index.html and do not count.
//
//   node tools/first-load.ts [path/to/index.html]
//
// Run by scripts/check.sh after the build.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';

/** The budget, in gzipped bytes. */
export const BUDGET = 200_000;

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
  for (const f of files) total += gzipSize(readFileSync(join(dirname(index), f)));
  const kb = (n: number) => (n / 1000).toFixed(1) + ' kB';
  const line = `first load: ${kb(total)} gzipped of ${kb(BUDGET)} (index.html and ${files.length} file${files.length === 1 ? '' : 's'})`;
  if (total > BUDGET) {
    console.error(line + ': over budget. Load more of it with lazy() or import().');
    return 1;
  }
  console.log(line);
  return 0;
}

if (import.meta.main) {
  process.exitCode = main(process.argv[2] ?? join(import.meta.dirname, '../../internal/uiapi/static/app/index.html'));
}
