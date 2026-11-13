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
// per file under ui/src), and each instrument's own statements under
// OUT/node and OUT/browser, and prints the totals.
//
//   node ui/tools/coverage.mjs --compare BEFORE_OUT AFTER_OUT [--since REV]
//
// lists every statement either instrument ran in BEFORE_OUT that neither
// runs in AFTER_OUT, and exits 1 if there is one. The two instruments see a
// file through different statement maps (Node's from the file itself, the
// page's through the bundle's source map, with fewer statements), so their
// percentages cannot be compared when a file moves from one to the other;
// a statement is matched by where it starts instead (by its line, where
// no statement starts at its column now). --since REV is the
// commit BEFORE_OUT was measured at: its files' lines are matched to the
// working tree's by a line diff, and a statement on a line changed since
// is not compared.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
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
export function browserEntries(dir) {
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
  const out = { node: [], browser: [], compare: null, since: null, dest: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--node') out.node.push(argv[++i]);
    else if (argv[i] === '--browser') out.browser.push(argv[++i]);
    else if (argv[i] === '--compare') out.compare = [argv[++i], argv[++i]];
    else if (argv[i] === '--since') out.since = argv[++i];
    else out.dest = argv[i];
  }
  return out;
}

/** ran reads an OUT folder's statements, per file under ui/src: where each starts ("line:column"), and whether either instrument ran it. */
function ran(out) {
  const files = new Map();
  for (const part of ['node', 'browser']) {
    let r;
    try {
      r = JSON.parse(readFileSync(join(out, part, 'coverage-final.json'), 'utf8'));
    } catch {
      continue; // that instrument was not measured
    }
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
  return files;
}

/** lineMap matches the lines of before to those of now that a longest common subsequence keeps (1-based; a line changed has none). */
export function lineMap(before, now) {
  const a = before.split('\n');
  const b = now.split('\n');
  const L = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const map = new Map();
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) map.set(++i, ++j);
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  return map;
}

/**
 * compare lists the statements reached before that nothing reaches after:
 * before and after are ran()'s, source(file) gives a file's text then and
 * now ({ before, now }, null for a file that is gone or unchanged).
 */
export function compare(before, after, source = () => null) {
  const lost = [];
  for (const [file, seen] of before) {
    const now = after.get(file) ?? new Map();
    const text = source(file);
    const map = text ? lineMap(text.before, text.now) : null;
    if (text?.now === null) {
      if ([...seen.values()].some(Boolean)) lost.push(`${file}: gone`);
      continue;
    }
    for (const [key, hit] of seen) {
      if (!hit) continue;
      const [line, col] = key.split(':').map(Number);
      const to = map ? map.get(line) : line;
      if (to === undefined) continue; // the line changed since: not comparable
      // The same start, or (where the map now starts no statement there: a rewritten file maps its
      // build differently) any statement starting on that line.
      const reached = now.has(`${to}:${col}`) ? now.get(`${to}:${col}`) : [...now].some(([k, h]) => h && k.startsWith(`${to}:`));
      if (!reached) lost.push(`${file}:${to}:${col}${text ? ' | ' + text.now.split('\n')[to - 1].trim() : ''}`);
    }
  }
  return lost;
}

async function main() {
  const a = args(process.argv.slice(2));
  if (a.compare) {
    const [b, n] = a.compare.map(ran);
    const root = resolve(UI, '..');
    const source = (file) => {
      let now = null;
      try {
        now = readFileSync(join(root, file), 'utf8');
      } catch {}
      if (!a.since) return now === null ? { before: '', now } : { before: now, now };
      const before = execFileSync('git', ['show', `${a.since}:${file}`], { cwd: root, encoding: 'utf8' });
      return { before, now };
    };
    const lost = compare(b, n, source);
    for (const l of lost) console.log('not reached now: ' + l);
    const total = (m) => [...m.values()].reduce((t, s) => t + [...s.values()].filter(Boolean).length, 0);
    console.log(`statements reached: ${total(b)} before, ${total(n)} after (each instrument's map); ${lost.length} reached before and not now`);
    return lost.length ? 1 : 0;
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
export async function istanbul(out, sets) {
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
