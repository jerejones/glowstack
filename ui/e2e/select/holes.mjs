// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Holes in run.mjs's map: a source file a browser test file ran that its
// recorded pass does not list as an input, or lists too weakly. It reads
// a coverage of each test file, taken with a separate instrument
// (Chrome's block coverage through launch.mjs, statements mapped by
// tools/coverage.mjs; Node's own for the test's processes), and checks:
//
//   - a statement that ran inside one of a file's functions: the pass
//     lists the whole file (file:);
//   - a statement that ran at a file's top level: the pass lists the
//     file whole or by its top level (file: or top:);
//   - a script the test's own processes ran: the pass lists it (file:).
//
// The sweep is checked per route, against each route's pass.
//
//   node ui/e2e/select/holes.mjs COVERAGE
//
// COVERAGE holds a folder per test file, named as the file is without
// .test.mjs ("kit"), each with browser/ (what GLOWSTACK_JS_COVERAGE wrote,
// against a page built with inline source maps) and node/ (what
// NODE_V8_COVERAGE wrote). Passes are read from the store run.mjs uses
// ($GLOWSTACK_E2E_CACHE). Exits 1 if there is a hole.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserEntries, istanbul } from '../../tools/coverage.mjs';
import { ROOT, functions, langOf, lineStarts } from './frontend.mjs';
import { SWEEP, store } from './run.mjs';

/** newest is a slot's newest pass. */
function newest(dir) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return files.length ? JSON.parse(readFileSync(files[0], 'utf8')) : null;
}

/** passesBy reads the store: the newest pass of each file, and of each sweep route, by name. */
function passesBy(root) {
  const files = new Map();
  const routes = new Map();
  for (const kind of ['files', 'routes']) {
    const base = join(root, kind);
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base)) {
      const r = newest(join(base, d));
      if (r) (kind === 'files' ? files : routes).set(kind === 'files' ? r.file : r.route, r);
    }
  }
  return { files, routes };
}

const fnCache = new Map();
/** ranInside lists, for each source file under ui/src a coverage ran, whether a statement that ran is inside one of its functions. */
async function sourcesRan(final) {
  const out = new Map();
  for (const [path, d] of Object.entries(final)) {
    const name = (/(ui\/src\/.*)$/.exec(path) ?? [])[1];
    if (!name) continue;
    const abs = join(ROOT, name);
    if (!existsSync(abs)) continue;
    let f = fnCache.get(name);
    if (!f) {
      const text = readFileSync(abs, 'utf8');
      f = { starts: lineStarts(text), list: langOf(name) ? await functions(text, langOf(name)) : [] };
      fnCache.set(name, f);
    }
    for (const [id, loc] of Object.entries(d.statementMap)) {
      if (!(d.s[id] > 0)) continue;
      const pos = (f.starts[loc.start.line - 1] ?? Infinity) + loc.start.column;
      const inside = f.list.some((fn) => fn.inside.some(([s, e]) => pos >= s && pos < e));
      out.set(name, (out.get(name) ?? false) || inside);
    }
  }
  return out;
}

/** holesIn checks what ran against one pass's inputs. */
function holesIn(ran, inputs, scripts) {
  const holes = [];
  for (const [name, inside] of ran) {
    if (inputs['file:' + name] !== undefined) continue;
    if (inside) holes.push(`${name}: code inside its functions ran, and the pass has ${inputs['top:' + name] !== undefined ? 'only its top level' : 'nothing of it'}`);
    else if (inputs['top:' + name] === undefined) holes.push(`${name}: its top level ran, and the pass has nothing of it`);
  }
  for (const s of scripts) if (inputs['file:' + s] === undefined) holes.push(`${s}: the test's own process ran it, and the pass has nothing of it`);
  return holes;
}

/** nodeScripts lists the repo's scripts a NODE_V8_COVERAGE folder says ran. */
function nodeScripts(dir) {
  const out = new Set();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    for (const r of JSON.parse(readFileSync(join(dir, f), 'utf8')).result) {
      if (!r.url.startsWith('file:')) continue;
      const rel = relative(ROOT, fileURLToPath(r.url));
      if (rel.startsWith('..') || rel.split('/').includes('node_modules')) continue;
      if (r.functions.some((fn) => fn.ranges.some((x) => x.count > 0))) out.add(rel);
    }
  }
  return out;
}

/** coverageOf maps a GLOWSTACK_JS_COVERAGE folder (or some of its files) to istanbul's per-file data. */
async function coverageOf(dir, only = null) {
  const work = mkdtempSync(join(tmpdir(), 'holes-'));
  try {
    let from = dir;
    if (only) {
      from = join(work, 'in');
      mkdirSync(from);
      for (const f of readdirSync(dir)) {
        if (f.startsWith('source-') || only.has(f)) writeFileSync(join(from, f), readFileSync(join(dir, f)));
      }
    }
    return await istanbul(join(work, 'out'), [browserEntries(from)]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function main() {
  const cov = process.argv[2];
  if (!cov) throw new Error('usage: holes.mjs COVERAGE');
  const { files, routes } = passesBy(store());
  let total = 0;
  for (const name of readdirSync(cov).sort()) {
    const file = `ui/e2e/${name}.test.mjs`;
    const pass = files.get(file);
    const bdir = join(cov, name, 'browser');
    const scripts = nodeScripts(join(cov, name, 'node'));
    if (!pass) { console.log(`${name}: no recorded pass to check`); total++; continue; }
    const hasBrowser = existsSync(bdir) && readdirSync(bdir).some((f) => !f.startsWith('source-'));
    if (file !== SWEEP) {
      const ran = hasBrowser ? await sourcesRan(await coverageOf(bdir)) : new Map();
      const holes = holesIn(ran, pass.inputs, scripts);
      console.log(`${name}: ${ran.size} sources ran, ${scripts.size} scripts of its own; ${holes.length ? holes.length + ' holes' : 'no hole'}`);
      for (const h of holes) console.log('  hole: ' + h);
      total += holes.length;
      continue;
    }
    // The sweep: each route's pages against that route's pass.
    const byRoute = new Map();
    for (const f of readdirSync(bdir).filter((f) => !f.startsWith('source-') && f.endsWith('.json'))) {
      const entries = JSON.parse(readFileSync(join(bdir, f), 'utf8'));
      const u = entries[0]?.page ? new URL(entries[0].page) : null;
      const r = u ? u.pathname + u.search : null;
      byRoute.set(r, new Set([...(byRoute.get(r) ?? []), f]));
    }
    let n = 0;
    for (const [r, set] of byRoute) {
      const rp = routes.get(r);
      if (!rp) { console.log(`sweep ${r}: no recorded pass for this route`); total++; continue; }
      const ran = await sourcesRan(await coverageOf(bdir, set));
      const holes = holesIn(ran, rp.inputs, scripts);
      n++;
      if (holes.length) console.log(`sweep ${r}: ${ran.size} sources ran; ${holes.length} holes`);
      for (const h of holes) console.log('  hole: ' + h);
      total += holes.length;
    }
    console.log(`sweep: ${n} routes checked, each against its own pass`);
  }
  console.log(`holes: ${total}`);
  return total ? 1 : 0;
}

if (import.meta.main) process.exitCode = await main();
