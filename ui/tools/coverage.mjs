// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Statement coverage of ui/src under the whole test set: the unit tests
// (Node's V8 coverage) and the browser tests (Chrome's, through
// launch.mjs), merged per source file. It measures; scripts/check.sh does
// not run it.
//
//   node ui/tools/coverage.mjs OUT [--node DIR]… [--browser DIR]…
//
// --node DIR     what NODE_V8_COVERAGE=DIR wrote while the unit tests ran
// --browser DIR  what GLOWSTACK_JS_COVERAGE=DIR wrote while the end-to-end
//                tests ran, against a binary whose page was built with
//                inline source maps (vite build --sourcemap inline)
//
// It writes OUT/coverage-summary.json (istanbul's json-summary, one entry
// per file under ui/src) and prints the totals. Compare two summaries
// with --compare BEFORE.json AFTER.json: every file whose statement
// coverage went down is listed, and the exit code is 1 if any did.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { createHash } from 'node:crypto';
import { CoverageReport } from 'monocart-coverage-reports';

const UI = resolve(import.meta.dirname, '..');
const SRC = join(UI, 'src') + '/';

/** inSrc says whether a path is product code under ui/src (not a test). */
const inSrc = (p) => /(^|\/)ui\/src\//.test(p) && !/\.test\.tsx?$/.test(p) && !/\.gen\.ts$/.test(p);

/** nodeEntries reads a NODE_V8_COVERAGE folder, keeping ui/src's files, with their sources as Node ran them (types stripped in place). */
function nodeEntries(dir) {
  const out = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    for (const r of JSON.parse(readFileSync(join(dir, f), 'utf8')).result) {
      if (!r.url.startsWith('file://')) continue;
      const path = fileURLToPath(r.url);
      if (!path.startsWith(SRC) || !inSrc(path)) continue;
      const text = readFileSync(path, 'utf8');
      // Node strips types by blanking them, so offsets stay the file's own; .tsx it cannot run.
      const source = path.endsWith('.ts') ? stripTypeScriptTypes(text, { mode: 'strip' }) : text;
      out.push({ url: r.url, scriptId: r.scriptId, source, functions: r.functions, type: 'js' });
    }
  }
  return out;
}

/** paint puts one page's V8 ranges for a script on a byte map: outermost first, so an inner range's count overrides its parent's, as V8 means it. */
function paint(map, functions) {
  const ranges = functions.flatMap((f) => f.ranges).sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  for (const r of ranges) map.fill(r.count > 0 ? 1 : 0, r.startOffset, Math.min(r.endOffset, map.length));
}

/**
 * browserEntries reads a GLOWSTACK_JS_COVERAGE folder and unites every
 * page's counts per script: a byte run on any page counts. V8 reports
 * only the functions a page compiled, so a function no page reported stays
 * out (the report counts it as never run), and each function reported is
 * given back with its own never-run stretches, outside the functions
 * nested in it.
 */
function browserEntries(dir) {
  const sources = new Map();
  const scripts = new Map(); // key → { map, fns: Map<"s-e", {s, e, hit}> }
  const sourceOf = (e) => e.source ?? readFileSync(join(dir, `source-${createHash('sha1').update(e.url).digest('hex')}.js`), 'utf8');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    for (const e of JSON.parse(readFileSync(join(dir, f), 'utf8'))) {
      // the same build at another port or prefix is the same script
      const key = new URL(e.url).pathname.replace(/^.*\/assets\//, 'assets/');
      if (!sources.has(key)) sources.set(key, sourceOf(e));
      let sc = scripts.get(key);
      if (!sc) scripts.set(key, (sc = { map: new Uint8Array(sources.get(key).length), fns: new Map() }));
      const one = new Uint8Array(sc.map.length);
      paint(one, e.functions);
      for (const fn of e.functions) {
        const r = fn.ranges[0];
        const id = `${r.startOffset}-${r.endOffset}`;
        const known = sc.fns.get(id);
        if (known) known.hit ||= r.count > 0;
        else sc.fns.set(id, { s: r.startOffset, e: r.endOffset, hit: r.count > 0, name: fn.functionName });
        // only bytes inside a reported function carry its page's counts
        for (let i = r.startOffset; i < r.endOffset; i++) if (one[i]) sc.map[i] = 1;
      }
    }
  }
  const out = [];
  for (const [key, sc] of scripts) {
    const fns = [...sc.fns.values()].sort((a, b) => a.s - b.s || b.e - a.e);
    const owner = new Int32Array(sc.map.length).fill(-1);
    fns.forEach((f, i) => owner.fill(i, f.s, Math.min(f.e, owner.length)));
    const functions = fns.map((f, i) => {
      const ranges = [{ startOffset: f.s, endOffset: f.e, count: f.hit ? 1 : 0 }];
      if (f.hit) {
        for (let j = f.s; j < f.e; ) {
          if (owner[j] !== i || sc.map[j]) { j++; continue; }
          let k = j;
          while (k < f.e && owner[k] === i && !sc.map[k]) k++;
          ranges.push({ startOffset: j, endOffset: k, count: 0 });
          j = k;
        }
      }
      return { functionName: f.name, isBlockCoverage: true, ranges };
    });
    out.push({ url: 'http://glowstack.test/v2/' + key, source: sources.get(key), type: 'js', functions });
  }
  return out;
}

function args(argv) {
  const out = { node: [], browser: [], compare: null, dest: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--node') out.node.push(argv[++i]);
    else if (argv[i] === '--browser') out.browser.push(argv[++i]);
    else if (argv[i] === '--compare') out.compare = [argv[++i], argv[++i]];
    else out.dest = argv[i];
  }
  return out;
}

/** compare lists the files whose statement coverage went down from before to after. */
export function compare(before, after) {
  const down = [];
  for (const [file, b] of Object.entries(before)) {
    if (file === 'total') continue;
    const a = after[file];
    const was = b.statements.covered / (b.statements.total || 1);
    const now = a ? a.statements.covered / (a.statements.total || 1) : 0;
    if (now + 1e-9 < was) down.push(`${file}: ${(was * 100).toFixed(1)}% → ${(now * 100).toFixed(1)}%`);
  }
  return down;
}

async function main() {
  const a = args(process.argv.slice(2));
  if (a.compare) {
    const [b, n] = a.compare.map((f) => JSON.parse(readFileSync(f, 'utf8')));
    const down = compare(b, n);
    for (const d of down) console.log('down: ' + d);
    console.log(`statements: ${b.total.statements.pct}% before, ${n.total.statements.pct}% after; ${down.length} files down`);
    return down.length ? 1 : 0;
  }
  if (!a.dest) throw new Error('usage: coverage.mjs OUT [--node DIR]… [--browser DIR]…');
  // Each instrument is reported on its own, then united per statement:
  // Node's counts are on the file as written, the page's on its build,
  // mapped back; a statement either one ran is covered.
  const parts = [];
  if (a.node.length) parts.push(await istanbul(join(a.dest, 'node'), a.node.map(nodeEntries)));
  if (a.browser.length) parts.push(await istanbul(join(a.dest, 'browser'), a.browser.map(browserEntries)));
  const summary = unite(parts);
  writeFileSync(join(a.dest, 'coverage-summary.json'), JSON.stringify(summary, null, 1));
  const t = summary.total.statements;
  console.log(`statements ${t.covered}/${t.total} (${t.pct}%), files ${Object.keys(summary).length - 1}`);
  return 0;
}

/** istanbul reports a set of V8 entries as istanbul's per-file data (coverage-final.json). */
async function istanbul(out, sets) {
  const mcr = new CoverageReport({
    name: 'ui/src',
    outputDir: out,
    reports: ['json'],
    cleanCache: true,
    sourceFilter: (p) => inSrc(p),
    // The page's maps name sources from the build's folder (internal/uiapi/static/app); Node's are paths.
    sourcePath: (p) => {
      const m = /(?:^|\/)(ui\/src\/.*)$/.exec(p.replace(/\\/g, '/')) ?? /(?:^|\/)src\/(.*)$/.exec(p);
      return m ? (m[1].startsWith('ui/src/') ? m[1] : 'ui/src/' + m[1]) : p;
    },
  });
  for (const entries of sets) await mcr.add(entries);
  await mcr.generate();
  return JSON.parse(readFileSync(join(out, 'coverage-final.json'), 'utf8'));
}

/** unite makes one json-summary of several istanbul reports: per file, the statements (by where they start) any of them ran. */
export function unite(reports) {
  const files = new Map();
  for (const r of reports) {
    for (const [path, d] of Object.entries(r)) {
      const name = (/(ui\/src\/.*)$/.exec(path) ?? [path, path])[1];
      const seen = files.get(name) ?? new Map();
      files.set(name, seen);
      for (const [id, loc] of Object.entries(d.statementMap)) {
        const key = `${loc.start.line}:${loc.start.column}`;
        seen.set(key, (seen.get(key) ?? false) || d.s[id] > 0);
      }
    }
  }
  const pct = (c, t) => (t ? Math.round((c / t) * 10000) / 100 : 100);
  const out = { total: { statements: { total: 0, covered: 0, skipped: 0, pct: 100 } } };
  for (const [name, seen] of [...files].sort()) {
    const total = seen.size;
    const covered = [...seen.values()].filter(Boolean).length;
    out[name] = { statements: { total, covered, skipped: 0, pct: pct(covered, total) } };
    out.total.statements.total += total;
    out.total.statements.covered += covered;
  }
  out.total.statements.pct = pct(out.total.statements.covered, out.total.statements.total);
  return out;
}

if (import.meta.main) process.exitCode = await main();
