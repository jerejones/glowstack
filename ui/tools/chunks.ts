// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What loads only when used (plan 3.4, "Lazy loading"), read from the
// built chunks: the first load is the entry script and everything it
// imports statically; a chunk asked for with import() is fetched only when
// the code that asks for it runs. So, from the chunk graph:
//
//  - the first load holds no stack pane (pages/Desk.tsx, the wide screen's),
//    no show editor, no Workshop, no dashboard card, no picture of the
//    house and no three.js;
//  - three.js is in the house's own chunk and nowhere else;
//  - the stack pane and the dashboard card (/card) do not bring the show
//    editor or the Workshop with them, nor three.js; the show editor
//    brings no three.js.
//
// What it cannot see is when an import() runs: one called as a module
// loads would fetch its chunk at once, so keep each import() in src/ the
// body of a function (lazy(() => import(…)), later(…), or an await
// inside one).
//
// Run by tools/first-load.ts after the build (scripts/check.sh).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { firstLoadFiles } from './first-load.ts';

/** basename is a path's last part. */
const basename = (p: string) => p.split('/').pop() ?? p;

/** imports lists a built chunk's imports by file name: static (import … from, import "…") and dynamic (import()). */
export function imports(js: string): { static: string[]; dynamic: string[] } {
  const stat = [...js.matchAll(/(?:\bfrom|\bimport)\s*["'`](\.\/[^"'`]+\.js)["'`]/g)].map((m) => basename(m[1] ?? ''));
  const dyn = [...js.matchAll(/\bimport\(\s*["'`](\.\/[^"'`]+\.js)["'`]\s*\)/g)].map((m) => basename(m[1] ?? ''));
  return { static: [...new Set(stat)], dynamic: [...new Set(dyn)] };
}

/** closure is every chunk reached from roots by static imports, roots included. */
export function closure(chunks: Map<string, string>, roots: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const todo = [...roots];
  while (todo.length) {
    const c = todo.pop() as string;
    if (seen.has(c) || !chunks.has(c)) continue;
    seen.add(c);
    todo.push(...imports(chunks.get(c) ?? '').static);
  }
  return seen;
}

/** THREE says a chunk holds three.js: names only its renderer and geometry carry. */
const THREE = /\bisWebGLRenderer\b|\bisBufferGeometry\b/;

/** The chunks that load only when used, by the name Vite gives them (the module's file name). */
export const LATER = ['Desk', 'DashCard', 'ShowEditor', 'Workshop', 'house'] as const;

/** named says whether a chunk file was built from a module, by its name ("house" is house-<hash>.js). */
export const named = (file: string, module: string) => new RegExp(`^${module}-[\\w-]+\\.js$`).test(file);

/** chunkProblems checks the chunk graph of a build: chunks by file name, and the built index.html. */
export function chunkProblems(chunks: Map<string, string>, html: string): string[] {
  const problems: string[] = [];
  const roots = firstLoadFiles(html).filter((f) => f.endsWith('.js')).map((f) => basename(f));
  const first = closure(chunks, roots);
  const find = (module: string) => [...chunks.keys()].find((f) => named(f, module));
  for (const module of LATER) {
    const file = find(module);
    if (!file) problems.push(`no chunk of its own for ${module}: it is to load only when used, with import()`);
    else if (first.has(file)) problems.push(`${file} is in the first load: ${module} is to load only when used, with import()`);
  }
  const house = find('house');
  for (const [file, js] of chunks) {
    if (THREE.test(js) && file !== house) problems.push(`${file} holds three.js: three.js is to come only in the house's own chunk`);
  }
  for (const [from, without] of [['Desk', ['ShowEditor', 'Workshop', 'house']], ['DashCard', ['ShowEditor', 'Workshop', 'house']], ['ShowEditor', ['house']]] as const) {
    const file = find(from);
    if (!file) continue;
    const brings = closure(chunks, [file]);
    for (const module of without) {
      const other = find(module);
      if (other && brings.has(other)) problems.push(`${file} brings ${other} with it: ${module} is to load only when used`);
    }
  }
  return problems;
}

/** SCRIPT is a file a browser could run, by its extension: what the inventory reads, wherever it is. */
const SCRIPT = /\.(m?js|cjs)$/;

/** chunkPath is where the build puts its chunks, the one place a script is classified: assets/<name>-<hash>.js, no deeper. */
export const chunkPath = (path: string) => /^assets\/[^/]+\.js$/.test(path);

/**
 * threeHome is the one place the inventory allows three.js: the house's own chunk. scriptProblems holds that
 * every emitted script bearing three.js is there, so a request for a path threeHome does not accept bears none
 * (the sweep refuses a request it accepts on a page without the house).
 */
export const threeHome = (path: string) => chunkPath(path) && named(basename(path), 'house');

/**
 * readScripts is the build's inventory of scripts: every file with a script extension anywhere in the build's
 * folder (index.html's), at any depth, by its path from that folder (review 10, finding 3: a nested chunk was
 * not read).
 */
export function readScripts(index: string): Map<string, string> {
  const dir = join(index, '..');
  const files = readdirSync(dir, { recursive: true }).map(String).filter((f) => SCRIPT.test(f)).sort();
  return new Map(files.map((f) => [f.split('\\').join('/'), readFileSync(join(dir, f), 'utf8')]));
}

/**
 * scriptProblems fails closed on the inventory: a script anywhere but a chunk's place (chunkPath) is one the
 * chunk check, and the selection, cannot classify; and a script bearing three.js anywhere but its home
 * (threeHome), or no home at all, is a problem.
 */
export function scriptProblems(scripts: Map<string, string>): string[] {
  const problems: string[] = [];
  for (const path of scripts.keys()) if (!chunkPath(path)) problems.push(`${path}: a script where the chunk check cannot classify it (only assets/<name>-<hash>.js)`);
  for (const [path, js] of scripts) if (THREE.test(js) && !threeHome(path)) problems.push(`${path} holds three.js: three.js is to come only in the house's own chunk`);
  if (![...scripts.keys()].some(threeHome)) problems.push('no house chunk: three.js has no home');
  return problems;
}

/** readChunks reads a build's chunks: the inventory's scripts in the chunks' place, by file name. */
export function readChunks(index: string): Map<string, string> {
  return new Map([...readScripts(index)].filter(([path]) => chunkPath(path)).map(([path, js]) => [basename(path), js]));
}
