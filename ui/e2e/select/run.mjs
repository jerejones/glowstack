// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The end-to-end step of scripts/check.sh: runs each browser test file,
// and each route of the sweep, only when something it used when it last
// passed has changed since.
//
//   node ui/e2e/select/run.mjs [--all] [--plan] [--jobs N] [--summary FILE] [FILE…]
//
//   --all      run every file and every route, whatever passed before
//              (also GLOWSTACK_E2E_ALL=1): the run before a branch lands.
//              It refuses to start while anything would narrow it
//              (NARROWING, NODE_OPTIONS whatever it holds, FILE…),
//              naming it; and it fails unless every test of every file
//              ran, but for the one test ALLOWED_SKIPS names (by file,
//              kind, nesting, name and reason; never a suite), and the sweep measured every route the server
//              lists (account). "Ran" is what node reported: it is not
//              proof that a test reached its assertions
//   --plan     say what would run and why, and run nothing
//   --jobs N   test files run at once, longest first (by each one's last
//              pass); default JOBS, or GLOWSTACK_E2E_JOBS
//   --summary  also write the last line to FILE (check.sh's last line)
//   FILE…      only these test files (default: ui/e2e/*.test.mjs)
//
// Anything else on the command line, a value missing or malformed, or a
// FILE that is not a test file in ui/e2e, is refused (parseArgs). Any run
// fails when a file it queued was never started, reported nothing, or had
// no test that ran (only the entry node writes for a file whose every
// test was filtered out, or only skips), whatever the exit codes say.
//
// How a pass is recorded. Every file runs under a trace (trace.mjs for
// its Node processes, pages.mjs for its pages). When a file passes, the
// inputs it used are written down with each one's digest (digest.mjs),
// in the store: $GLOWSTACK_E2E_CACHE, else glowstack-e2e in the repo's
// git folder (shared by its worktrees, never committed). Its inputs are:
//
//   - every file of the repo its processes loaded, read, listed, copied
//     or ran (the test file, its helpers, launch.mjs, the example site,
//     busy.sh, the fonts the planted pages serve…);
//   - each Go program it started (glowstack, glowctl, fakewled), as the
//     sources it is built from;
//   - the app's source files its pages used, each as far as a change to
//     it could reach them (frontend.mjs: code that ran, top levels that
//     ran, CSS modules whose classes were on the page, stylesheets, fonts
//     and public files fetched), and the build's own configuration;
//   - the environment variables its scripts and programs read, node's,
//     Chrome's and Playwright's versions;
//   - the selector's own code (select:code), so a change to how inputs
//     are recorded runs everything again;
//   - what node is started with that the run did not set (node:env):
//     NODE_OPTIONS as inherited, other NODE_* variables. An inherited
//     option that loads code (--import, --require, …) matches nothing
//     later, so every file runs while it is set.
//
// A file is skipped when one of its recorded passes has every input's
// digest the same now, and holds every input that any pass of its
// generation (the same test file and selector code) holds: a pass from
// before a dependency was found does not stand for one after. Anything else runs: no pass recorded, an input
// changed, a page whose use could not be read (that counts the whole
// app). Only a pass is recorded: a failure, or a run that did not finish,
// records nothing, and the passes of the state it ran in were revoked
// before it ran (revokeAttempt), so it runs again while everything is as
// it was. The sweep (sweep.test.mjs) is recorded per route: a route is
// swept again when the sweep's own inputs changed, or that route's pages'
// did; the rest run under SWEEP_ROUTES. The sweep's own record holds the
// route list, which proves nothing about a route: each has its own pass.
// That list is the server's listing as the sweep reported it, and a page
// of the file at no listed address (its other tests') is an input of the
// sweep's own, never a route (sweepPages); a record without that listing
// runs the whole sweep.
//
// What backs the selection up: a full run (GLOWSTACK_E2E_ALL=1) is made
// once when a branch lands. A gap in the selection delays a failure until
// then; it does not let one through. The selection is not complete, so
// the landing run is required, not optional. Where an ordinary edit could
// slip past it, it widens: an input it cannot read is one no later run
// matches. What it cannot see, which only the landing run stands behind:
//
//   - outside the repository: the GPU driver, system fonts, the kernel,
//     TMPDIR, the clock; the Go toolchain beyond go env's fields; Chrome's
//     and Playwright's binaries beyond their versions;
//   - a browser's own reads of the environment it is handed (it has this
//     process's), and what a program does with an environment handed to
//     it (a Go program's or shell script's reads are read; nothing more);
//   - reach never taken: code reached only by a path no recorded run took
//     (an import() computed, a file read by a path built at run time); the
//     closure grows only from what was seen, over a slot's newest 8 passes;
//   - files a program reads by itself (a shell script's or a Go program's
//     reads not handed to it; the example sites are recorded whole);
//   - Go's environment, read lexically (os.Getenv and LookupEnv of a
//     literal; a computed name counts the project's prefixes; os.Environ
//     is not seen); shell scripts' lower-case variables, taken as their own;
//   - variables node itself reads that are not NODE_* (OPENSSL_CONF,
//     SSL_CERT_FILE, TZ, LANG, …), and a library's reads of the
//     environment inside node_modules: only the repo's own scripts' reads
//     are read;
//   - a build plugin's own reads (code in node_modules), beyond the
//     lockfile, the tools' variables, the environment its config hooks
//     read, and what Vite's resolveConfig for a build returns
//     (buildenv.mjs). Reading stops at the last config hook: what a
//     plugin's configResolved hook, or any later hook (transformIndexHtml,
//     transform, generateBundle, …), reads of the environment or of files
//     is not recorded (review 4: a configResolved that read a variable
//     into the page's title built two pages with one digest); and
//     a file Vite's config reads with fs rather than imports;
//   - a font a @font-face names by url(), until a page fetches it (no
//     other url() is in the stylesheets' grammar, tools/css.ts);
//   - concurrent runs: of two at the same state, the last record written
//     stands.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { BUILD_CONFIG, ROOT, Sources, WHOLE_APP, pageInputs, twin } from './frontend.mjs';
import { GO_PROGRAMS, RUN_ENV, digest, fileDigest, goInputs, jsEnvNames, shEnvNames } from './digest.mjs';

/**
 * Test files run at once by default. Measured on one change to a kit
 * control's stylesheet (12 files and 3 sweep routes run), CPU-s and wall
 * from a cgroup: 1 at once 306 and 113 s, 2 322 and 59 s, 3 343 and 43 s,
 * 4 361 and 35 s, 8 505 and 27 s. Every file: 2 at once 974 and 148 s, 4
 * 1,098 and 105 s, 8 1,377 and 111 s. Past 3, each second saved costs
 * two CPU-seconds or more, all of it contention.
 */
export const JOBS = 3;
/** Recorded passes kept per file or route: enough to go back and forth between a few branches. */
const KEEP = 8;
/**
 * The environment as the step was started, taken as this module loads:
 * every digest reads this one. Vite's build sets NODE_ENV in the process
 * that runs it (the twin build, here), so the environment after the build
 * is not the one the plan read; digested then, a record matched nothing.
 */
export const START_ENV = Object.freeze({ ...process.env });

/** What every record holds, whatever its file used. */
export const BASE = ['select:code', 'tool:node', 'node:env'];
/** The sweep: recorded per route. */
export const SWEEP = 'ui/e2e/sweep.test.mjs';
/** Variables the run sets to choose what runs: not inputs of a result. */
const CHOOSING = new Set(['SWEEP_ROUTES']);

const sha = (x) => createHash('sha256').update(x).digest('hex').slice(0, 20);
const short = (f) => f.replace(/^ui\/e2e\//, '').replace(/\.test\.mjs$/, '');

/** store is the folder passes are recorded in. */
export function store() {
  if (process.env.GLOWSTACK_E2E_CACHE) return resolve(process.env.GLOWSTACK_E2E_CACHE);
  const git = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' }).trim();
  return join(resolve(ROOT, git), 'glowstack-e2e');
}

/** Digests, each worked out once per run. */
export class Digests {
  constructor(env = START_ENV) {
    this.env = env;
    this.memo = new Map();
  }

  get(input) {
    let d = this.memo.get(input);
    if (!d) {
      d = digest(input, this.env);
      this.memo.set(input, d);
    }
    return d;
  }

  /** changed is the first input of a record whose digest is not the same now, or null when none. */
  async changed(record) {
    for (const [input, was] of Object.entries(record.inputs)) {
      if ((await this.get(input)) !== was) return input;
    }
    return null;
  }

  /** record digests a list of inputs into a record. */
  async record(inputs, extra = {}) {
    const sorted = [...new Set(inputs)].sort();
    const out = {};
    for (const i of sorted) out[i] = await this.get(i);
    return { ...extra, key: sha(JSON.stringify(out)), inputs: out };
  }
}

const slot = (kind, name) => join(kind, name.replace(/[^\w.-]+/g, '_') + '-' + sha(name).slice(0, 8));

/** The file system steps a slot's listing takes (tests put steps between them). */
export const IO = { readdirSync, statSync, readFileSync };

/**
 * entries lists a slot's files ending in ext, newest first. Another run
 * can prune a file, or the slot, at any moment: one gone between the
 * listing and its stat is left out, and a slot gone is empty.
 */
export function entries(dir, ext, io = IO) {
  let names;
  try {
    names = io.readdirSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const out = [];
  for (const n of names) {
    if (!n.endsWith(ext)) continue;
    let t;
    try {
      t = io.statSync(join(dir, n)).mtimeMs;
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw e;
    }
    out.push({ f: join(dir, n), t });
  }
  return out.sort((a, b) => b.t - a.t);
}

/**
 * passes lists the recorded passes in a slot, newest first. A record that
 * cannot be read or parsed, for any reason (pruned before it is read, or
 * not a record), is left out: a pass lost is a file that runs, never one
 * skipped. Only the listing's own errors other than a file gone throw
 * (entries).
 */
export function passes(dir, io = IO) {
  return entries(dir, '.json', io)
    .map(({ f }) => { try { return JSON.parse(io.readFileSync(f, 'utf8')); } catch { return null; } })
    .filter(Boolean);
}

/** keep writes a record into a slot (atomically) and drops all but the newest KEEP. */
export function keep(dir, record, io = IO) {
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${process.pid}-${record.key}.tmp`);
  writeFileSync(tmp, JSON.stringify(record));
  renameSync(tmp, join(dir, record.key + '.json'));
  for (const { f } of entries(dir, '.json', io).slice(KEEP)) rmSync(f, { force: true });
}

/**
 * revoke marks every pass in a slot that matches now as revoked, before its
 * file (or route) runs again: a run that fails, is interrupted, dies, or
 * passes without a record then leaves no pass of this state, and an
 * unchanged retry cannot pass by an older one. Only a new pass of the
 * state stands for it again. A revoked pass still counts toward what its
 * generation reached (closure); it is never taken as unchanged.
 */
export async function revoke(dir, digests, io = IO) {
  for (const { f } of entries(dir, '.json', io)) {
    let r;
    try { r = JSON.parse(io.readFileSync(f, 'utf8')); } catch { continue; }
    if (r.revoked || (await digests.changed(r))) continue;
    const tmp = `${f}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...r, revoked: true }));
    renameSync(tmp, f);
  }
}

/**
 * revokeAttempt revokes, before a run, the passes of the state now of
 * everything the run attempts: each file it runs, and the sweep's routes
 * it covers. Those are the plan's own list when the plan chose some
 * routes; otherwise (the whole sweep, or a SWEEP_ROUTES of your own, which
 * the sweep resolves against the routes the server lists, unknown here)
 * every route with a slot. So a full sweep that fails, or does not finish,
 * leaves no route pass of this state, and a later filtered success
 * restores only the routes it sweeps.
 */
export async function revokeAttempt(root, p, digests, io = IO) {
  for (const f of p.run) {
    await revoke(join(root, slot('files', f)), digests, io);
    if (f !== SWEEP) continue;
    if (p.routes) { for (const r of p.routes.run) await revoke(join(root, slot('routes', r)), digests, io); continue; }
    let all;
    try { all = io.readdirSync(join(root, 'routes')); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const d of all) await revoke(join(root, 'routes', d), digests, io);
  }
}

/** Why a file runs when its only matching pass was revoked. */
const REVOKED = 'it failed, or did not finish, when last run with every input as it is now';

/**
 * The inputs that make a record's generation: its test file and the
 * selector's code. Records of the same generation must agree on what the
 * file can reach; a changed test file, or a changed selector, starts
 * afresh.
 */
const generationOf = (self) => ['file:' + self, 'select:code'];

/** sameGeneration lists the records whose generation inputs have these digests (digest: input → digest). */
export async function sameGeneration(records, self, digest) {
  const out = [];
  for (const r of records) {
    let same = true;
    for (const i of generationOf(self)) if (r.inputs[i] === undefined || r.inputs[i] !== (await digest(i))) same = false;
    if (same) out.push(r);
  }
  return out;
}

/** strongest drops a top level or scoped rules where the whole file is there too. */
function strongest(set) {
  for (const i of [...set]) {
    const m = /^(top|css):(.*)$/.exec(i);
    if (m && set.has('file:' + m[2])) set.delete(i);
  }
  return set;
}

/** closure is every input any of the records holds, the stronger kind winning: what a pass of their generation must hold. */
export function closure(records) {
  const out = new Set();
  for (const r of records) for (const i of Object.keys(r.inputs)) out.add(i);
  return strongest(out);
}

/** covers says whether a record holds every input of required, a whole file standing for its top level or its scoped rules. */
export function covers(record, required) {
  for (const i of required) {
    if (record.inputs[i] !== undefined) continue;
    const m = /^(top|css):(.*)$/.exec(i);
    if (m && record.inputs['file:' + m[2]] !== undefined) continue;
    return false;
  }
  return true;
}

/**
 * merged adds to a new pass's inputs those of every recorded pass of its
 * generation (previous: those records): what a file reaches can depend on
 * timing (a frame from the server arriving before a page closes runs the
 * code that draws it), and a pass that happened not to reach something
 * must not forget that an earlier one did. A whole file outranks its top
 * level or its scoped rules.
 */
export function merged(inputs, previous) {
  const list = [previous ?? []].flat();
  if (!list.length) return inputs;
  const out = new Set(inputs);
  for (const i of closure(list)) out.add(i);
  return [...strongest(out)];
}

/**
 * unchanged finds a recorded pass whose every input is the same now; else
 * says why none is. Only a pass of the current generation counts, and only
 * one that holds every input any pass of that generation holds (closure):
 * an older pass recorded before a dependency was found is superseded.
 */
async function unchanged(digests, records, self) {
  if (!records.length) return { pass: null, why: 'no pass recorded' };
  const gen = await sameGeneration(records, self, (i) => digests.get(i));
  if (!gen.length) {
    const c = await digests.changed(records[0]);
    return { pass: null, why: `${c ?? generationOf(self).find((i) => records[0].inputs[i] === undefined) ?? 'its generation'} changed` };
  }
  const required = closure(gen);
  let why = null;
  let revoked = null;
  for (const r of gen) {
    if (!covers(r, required)) { why ??= 'a pass holding fewer inputs than another of its generation (superseded)'; continue; }
    const c = await digests.changed(r);
    if (!c && r.revoked) { revoked = REVOKED; continue; }
    if (!c) return { pass: r, why: null };
    why ??= c + ' changed';
  }
  return { pass: null, why: revoked ?? why };
}

/**
 * plan decides what runs: each file, and for the sweep each route. It
 * returns { run: [file], skip: [file], why: {file: reason}, routes: null |
 * { run: [route], skip: [route], all: [route] } } (routes null: the whole
 * sweep, when it runs).
 */
export async function plan(files, { all, digests, root }) {
  const out = { run: [], skip: [], why: {}, routes: null };
  for (const file of files) {
    if (all) { out.run.push(file); out.why[file] = 'everything asked for'; continue; }
    const { pass, why } = await unchanged(digests, passes(join(root, slot('files', file))), file);
    if (file !== SWEEP) {
      (pass ? out.skip : out.run).push(file);
      if (!pass) out.why[file] = why;
      continue;
    }
    // Only the server's listing, as the sweep reported it (sweepPages), chooses routes: a list made any other way
    // (before T-select, the first address of every page the file opened, its other tests' included) can name a
    // route the site does not list, which the sweep refuses (filterRoutes).
    const notListed = pass && !pass.listed && pass.routes ? 'its recorded route list is not the listing the sweep reported for this site, so every route runs' : null;
    if (!pass || !pass.listed) {
      out.run.push(file);
      out.why[file] = why ?? notListed ?? 'no route list recorded';
      continue;
    }
    // The sweep's own inputs are as they were, so its routes are too: each by its pages.
    const routes = { run: [], skip: [], all: pass.listed, why: {}, key: pass.key, passes: {} };
    for (const r of pass.listed) {
      // The closure is over every route record of the generation; a candidate must also name this sweep pass.
      const all = passes(join(root, slot('routes', r)));
      const gen = await sameGeneration(all, file, (i) => digests.get(i));
      const required = closure(gen);
      const u = await unchanged(digests, all.filter((x) => x.sweep === pass.key), file);
      const ok = u.pass && covers(u.pass, required);
      (ok ? routes.skip : routes.run).push(r);
      if (ok) routes.passes[r] = u.pass;
      else routes.why[r] = u.pass ? 'a pass holding fewer inputs than another of its generation (superseded)' : u.why;
    }
    out.routes = routes;
    if (routes.run.length) { out.run.push(file); out.why[file] = `${routes.run.length} of ${routes.all.length} routes changed`; } else out.skip.push(file);
  }
  // Longest first, by each file's last recorded pass, so the long ones do not start last.
  const ms = (f) => passes(join(root, slot('files', f)))[0]?.ms ?? Infinity;
  const order = new Map(out.run.map((f) => [f, ms(f)]));
  out.run.sort((a, b) => order.get(b) - order.get(a));
  return out;
}

/** traces reads a run's trace folder: each file's Node processes and pages, and the files with a process or page that did not finish. */
export function traces(dir) {
  const byFile = new Map();
  const broken = new Set();
  const of = (f) => {
    let t = byFile.get(f);
    if (!t) byFile.set(f, (t = { nodes: [], pages: [] }));
    return t;
  };
  const names = readdirSync(dir);
  for (const n of names) {
    const m = /^(node|page)-(.+)\.(start|json)$/.exec(n);
    if (!m) continue;
    if (m[3] === 'start') {
      if (!names.includes(`${m[1]}-${m[2]}.json`)) {
        const text = readFileSync(join(dir, n), 'utf8');
        broken.add(m[1] === 'node' ? JSON.parse(text).file : text);
      }
      continue;
    }
    const r = JSON.parse(readFileSync(join(dir, n), 'utf8'));
    (m[1] === 'node' ? of(r.file).nodes : of(r.file).pages).push(r);
  }
  return { byFile, broken };
}

/** firstUrl is a page's first address in the app, as the sweep names a route (path and query). */
const firstUrl = (page) => page.urls.find((u) => typeof u === 'string' && u.startsWith('/')) ?? null;

/**
 * sweepPages sorts the sweep file's pages by what they stand for. listed is
 * the server's listing as the sweep reported it, before any filter: the
 * only routes. byRoute: each listed route with a page at its address
 * (loaded), every route sharing an address holding its pages. own: the
 * pages at no listed address, which the file's other tests open (an Undo's
 * prepared state, a place behind a prefix proxy, ...): they run whenever the
 * file does, whatever routes are chosen, so they are the sweep's own
 * inputs, never a route (T-select: taken as routes, five such pages were
 * handed to the sweep, which refused them). loose: pages with no address
 * in the app, counted for every route.
 */
export function sweepPages(pages, listed) {
  const at = new Map();
  for (const r of listed) at.set(loaded(r), [...(at.get(loaded(r)) ?? []), r]);
  const byRoute = new Map();
  const own = [];
  const loose = [];
  for (const page of pages) {
    const u = firstUrl(page);
    if (u === null) { loose.push(page); continue; }
    const routes = at.get(u);
    if (!routes) { own.push(page); continue; }
    for (const r of routes) byRoute.set(r, [...(byRoute.get(r) ?? []), page]);
  }
  return { byRoute, own, loose };
}

/**
 * inputsOf lists one file's inputs from its trace (see the top of this
 * file). bins maps a program's path to its name. pages: the page records
 * to count (all of the file's, or one route's).
 */
export async function inputsOf(trace, pages, { bins, sources, skipEnv = new Set() }) {
  const inputs = new Set(BASE);
  const scripts = new Set();
  const go = new Set();
  for (const n of trace.nodes) {
    for (const m of n.modules) { inputs.add('file:' + m); scripts.add(m); }
    for (const r of n.reads) inputs.add('file:' + r);
    for (const run of n.runs) {
      if (bins.has(run)) go.add(bins.get(run));
      if (run === 'go' || /\/go$/.test(run)) for (const p of GO_PROGRAMS) go.add(p);
    }
    for (const r of n.reads) if (existsSync(join(ROOT, r)) && statSync(join(ROOT, r)).isFile()) scripts.add(r);
  }
  const env = new Set();
  for (const s of scripts) {
    if (!existsSync(join(ROOT, s)) || !statSync(join(ROOT, s)).isFile()) continue;
    const text = readFileSync(join(ROOT, s), 'utf8');
    if (/\.(m?js|ts)$/.test(s)) for (const e of await jsEnvNames(text, s.endsWith('.ts') ? 'ts' : 'js')) env.add(e);
    else if (/^#!.*\b(ba)?sh\b/.test(text)) for (const e of shEnvNames(text)) env.add(e);
  }
  for (const p of go) {
    inputs.add('go:' + p);
    const gi = goInputs(p);
    for (const e of gi.env) env.add(e);
    if (gi.anyEnv) env.add('*');
    if (p === 'glowstack') { for (const f of BUILD_CONFIG) inputs.add('file:' + f); inputs.add('build:app'); }
  }
  for (const e of env) if (!RUN_ENV.has(e) && !skipEnv.has(e)) inputs.add('env:' + e);
  if (pages.length || [...scripts].some((s) => s === 'ui/e2e/launch.mjs')) { inputs.add('tool:chrome'); inputs.add('tool:playwright'); }
  for (const page of pages) {
    for (const t of page.tools ?? []) inputs.add('tool:' + t);
    const u = await pageInputs(page, sources);
    if (u.whole) { for (const f of WHOLE_APP) inputs.add('file:' + f); inputs.add('build:app'); continue; }
    if (u.build) inputs.add('build:app');
    for (const f of [...u.ran, ...u.used, ...u.files]) inputs.add('file:' + f);
    for (const f of u.loaded) inputs.add('top:' + f);
    for (const f of u.present) inputs.add('css:' + f);
  }
  // The strongest kind of a path wins: a whole file holds its top level and its scoped rules.
  for (const i of [...inputs]) {
    const m = /^(top|css):(.*)$/.exec(i);
    if (m && inputs.has('file:' + m[2])) inputs.delete(i);
  }
  return [...inputs];
}

/** What the shipped build is built from, as far as a build can read: its key in the store's builds/. */
const BUILT_FROM = ['ui/src', 'ui/public', 'ui/third_party', ...BUILD_CONFIG];

/**
 * checkShipped makes sure the shipped build is this tree's, whether or not
 * anything runs: a skipped file's pass is of the page as this tree builds
 * it. The store keeps, for each state of what the build reads (BUILT_FROM
 * and build:app), the digest of the shipped build a twin build matched.
 * When it has this state's, and the shipped build is that, nothing is
 * built; otherwise build (twin) builds it again and throws if the shipped
 * build differs, and the match is kept. Returns the twin's result, or null
 * when none was built.
 */
export async function checkShipped({ root, digests, build, shipped = () => fileDigest('internal/uiapi/static/app') }) {
  const parts = [`build:app ${await digests.get('build:app')}`];
  for (const f of BUILT_FROM) parts.push(`${f} ${await digests.get('file:' + f)}`);
  const stamp = join(root, 'builds', sha(parts.join('\n')) + '.json');
  const now = shipped();
  let was = null;
  try { was = JSON.parse(readFileSync(stamp, 'utf8')).shipped; } catch {}
  if (was === now) return null;
  const out = await build();
  if (shipped() !== now) throw new Error('the shipped build changed while it was checked');
  mkdirSync(join(root, 'builds'), { recursive: true });
  const tmp = `${stamp}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ shipped: now }));
  renameSync(tmp, stamp);
  return out;
}

/**
 * The skips a forced full run accepts: each one test, named by its file,
 * its kind (a test, never a suite), its nesting, its name and its reason,
 * kept as separate fields and matched on all of them, with why it may
 * skip. The same reason on another test, in another file or on a suite is
 * refused: an explanation for one optional case is not leave for any
 * other. A todo, and a skipped suite whatever its reason, make a forced
 * full run fail: the landing run must show that every test ran.
 */
export const ALLOWED_SKIPS = Object.freeze([
  Object.freeze({
    file: 'ui/e2e/mount.test.mjs',
    kind: 'test',
    nesting: 0,
    name: 'the page loads in WebKit behind a proxy',
    why: 'Playwright has no WebKit installed',
    because: 'WebKit is optional (scripts/check.sh says when it is not installed); this test is the only one that needs it',
  }),
]);

/** allowedSkip says whether a skip ({ kind, nesting, name, why }) of file f is one the list allows: every field must match. */
export const allowedSkip = (f, s, allowed = ALLOWED_SKIPS) =>
  s.kind === 'test' && allowed.some((a) => a.file === f && a.kind === s.kind && a.nesting === s.nesting && a.name === s.name && a.why === s.why);

/**
 * account reads the reporter's lines (results.mjs) for the files queued,
 * and says which passed and what the run cannot show. A file passed only
 * if it was started (launched: file → { code, signal }, when given),
 * exited 0, reported at least one test that ran (not a suite, not the
 * entry node writes for a file in which no test ran, not a skip or a
 * todo), or a skip ALLOWED_SKIPS lists (mount.test.mjs's one WebKit
 * test, by its file, kind, nesting, name and reason), and none that
 * failed. A skip or a todo is
 * read before the event's kind, since node reports a skipped suite as one
 * event and none for the tests in it. "Ran" is what node reported: not
 * proof that a test's body reached its assertions. A line is the file's
 * whose lane wrote it (lanes adds queued), not node's file, which is
 * where test() was called (a helper's file, for a test a helper defines). Every other file queued is a problem: never
 * started, reported nothing, no test of it ran, or exited non-zero with no
 * failure reported. With full (a forced full run), a skipped suite
 * whatever its reason, a skipped test that ALLOWED_SKIPS does not name,
 * and any todo, are problems too. allowed replaces ALLOWED_SKIPS (for the
 * selector's own tests, whose scratch files are not mount.test.mjs). The sweep reports the routes
 * the server listed, those it chose and those it measured (sweep.test.mjs);
 * it must have measured every route it chose, the traced pages (traced: the
 * routes its pages were on, when given) must cover them, with full they
 * must be every route listed, and with chosen (the routes the plan chose)
 * exactly those. Returns { passed: [file], problems: [text], stalled: [text],
 * sweep: its report ({ listed, routes, measured }), or null }.
 */
export function account(lines, files, { launched = null, full = false, chosen = null, traced = null, allowed = ALLOWED_SKIPS } = {}) {
  const per = new Map(files.map((f) => [f, { events: 0, ran: 0, allowed: 0, failed: 0, skips: [], todo: 0, notes: [] }]));
  for (const text of lines.split('\n').filter(Boolean)) {
    const e = JSON.parse(text);
    const f = e.queued ?? (e.file && relative(ROOT, e.file)); // the lane's file (lanes), else node's
    const r = f && per.get(f);
    if (!r) continue;
    r.events++;
    if (e.type === 'test:diagnostic') { r.notes.push(e.message); continue; }
    if (e.type !== 'test:pass' && e.type !== 'test:fail') continue;
    // Skips and todos first, of a suite as of a test: a skipped suite's tests are never reported.
    if (e.todo) { r.todo++; continue; }
    if (e.type === 'test:fail') { r.failed++; continue; }
    if (e.skip) {
      const skip = { kind: e.kind, nesting: e.nesting, name: String(e.name), why: e.skip === true ? 'skipped' : String(e.skip) };
      skip.allowed = allowedSkip(f, skip, allowed);
      r.skips.push(skip);
      if (skip.allowed) r.allowed++;
      continue;
    }
    if (e.kind !== 'test') continue; // a suite that ran: what ran is its tests
    if (e.nesting === 0 && typeof e.name === 'string' && resolve(ROOT, e.name) === e.file) continue; // the file's own entry: no test ran
    r.ran++;
  }
  const passed = [];
  const problems = [];
  const stalled = [];
  let sweep = null;
  for (const [f, r] of per) {
    const mine = [];
    const run = launched?.get(f);
    if (launched && !run) mine.push('was never started');
    else if (!r.events) mine.push('reported nothing');
    else if (!r.ran && !r.allowed && !r.failed) mine.push(`no test of it ran${r.skips.length ? ` (skipped: ${r.skips.map(said).join('; ')})` : ''}`);
    if (run?.alive) problems.push(`${short(f)}: left ${run.alive.length} process(es) alive after SIGKILL: ${run.alive.join(', ')}`);
    if (run?.stalled) {
      stalled.push(`${short(f)}: ${stallWords(run.stalled)}`); // stalled: neither passed nor failed, said on its own
      continue;
    }
    if (run && !run.alive && (run.signal || run.code !== 0) && !r.failed) mine.push(`exited ${run.signal ?? run.code} with no failure reported`);
    if (full) {
      for (const s of r.skips) {
        if (s.kind === 'suite') mine.push(`skipped ${said(s)}: a full run refuses a skipped suite, whatever its reason`);
        else if (!s.allowed) mine.push(`skipped ${said(s)}, which a full run does not allow (ALLOWED_SKIPS names each test it allows)`);
      }
      if (r.todo) mine.push(`has ${r.todo} todo test(s), which a full run does not allow`);
    }
    if (f === SWEEP && r.ran) {
      mine.push(...sweepProblems(r.notes, { full, chosen, traced }));
      sweep = sweepReport(r.notes);
    }
    for (const m of mine) problems.push(`${short(f)}: ${m}`);
    if (!mine.length && (r.ran || r.allowed) && !r.failed) passed.push(f);
  }
  return { passed, problems, stalled, sweep };
}

/** uncleanWords says a slot left unclean (review 3, M3): the file, its survivors' pids, the files not started. */
export function uncleanWords(unclean, unstarted) {
  return `end-to-end: NOT CLEAN: ${short(unclean.file)} left ${unclean.alive.length} process(es) alive after SIGKILL (pids ${unclean.alive.join(', ')}); the machine's end-to-end slot is not clean; ${unstarted.length} file(s) not started (${unstarted.map(short).join(', ') || 'none'}); nothing recorded`;
}

/**
 * stallWords says a stall (WP20 review 3, M2: the ruling). The watchdog is a last-resort ceiling on a wedged run,
 * not a judge of correctness: a file it ends is stalled, a result of its own beside passed and failed, diagnosed as
 * a failure is and never run again blind. An operation with no checkpoint inside it cannot be told from a hang
 * before the ceiling, so the words name what was active as well as what last finished.
 */
export function stallWords(st) {
  const tests = st.inFlight?.length ? st.inFlight.map((n) => `"${n}"`).join(' › ') : 'no test';
  return `no advancement for ${st.seconds} s (the watchdog's ceiling) with ${tests} in flight; active: ${st.active ? `"${st.active}"` : 'no operation of the harness'}; last finished: ${st.last ? `"${st.last}"` : 'none'}. Ended; diagnose it as a failure, never run it again blind`;
}

/** said formats a skip ({ kind, name, why }) for printing only; account decides on its fields. */
const said = (s) => `${s.kind === 'suite' ? 'the suite ' : ''}${s.name}: ${s.why}`;

/**
 * loaded is the address a listed route's page is traced at: a route's fragment (#now=, the Schedule's fixed now
 * that the sweep gives its page; WP18b) is not in its address.
 */
const loaded = (r) => r.split('#')[0];

/** sweepReport is the sweep's one report of its routes ({ listed, routes, measured }; sweep.test.mjs), or null. */
function sweepReport(notes) {
  const reports = notes.filter((n) => n.startsWith('glowstack: sweep '));
  return reports.length === 1 ? JSON.parse(reports[0].slice('glowstack: sweep '.length)) : null;
}

/** sweepProblems checks the sweep's own report of its routes (see account). */
function sweepProblems(notes, { full, chosen, traced }) {
  const report = sweepReport(notes);
  if (!report) return [`reported its routes ${notes.filter((n) => n.startsWith('glowstack: sweep ')).length} times, not once`];
  const { listed, routes, measured } = report;
  const out = [];
  const missing = (want, have) => want.filter((r) => !have.includes(r));
  if (!listed.length) out.push('the server listed no route');
  if (missing(routes, measured).length) out.push(`measured no screen of ${missing(routes, measured).join(', ')}`);
  if (traced && missing(routes.map(loaded), traced).length) out.push(`no traced page was on ${routes.filter((r) => !traced.includes(loaded(r))).join(', ')}`);
  if (full && missing(listed, routes).length) out.push(`a full run swept ${routes.length} of the ${listed.length} routes listed (not ${missing(listed, routes).join(', ')})`);
  if (chosen && (missing(chosen, routes).length || missing(routes, chosen).length)) out.push(`swept ${routes.join(', ')}, not the routes chosen (${chosen.join(', ')})`);
  return out;
}

/** passed lists the files with a test that ran and passed and none that failed (account, without a launch record). */
export function passed(lines, files) {
  return account(lines, files).passed;
}

/**
 * fingerprint stands for the working tree as it is: HEAD, every change to
 * a tracked file and every untracked file's contents. A pass is recorded
 * only if it is the same after the tests as before them, since the
 * digests are taken after.
 */
export function fingerprint() {
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'buffer', maxBuffer: 1 << 30 });
  const h = createHash('sha256').update(git('rev-parse', 'HEAD')).update(git('diff', 'HEAD', '--binary'));
  for (const f of git('ls-files', '-o', '--exclude-standard', '-z').toString().split('\0').filter(Boolean)) {
    h.update(f + '\0');
    try { h.update(readFileSync(join(ROOT, f))); } catch { h.update('gone'); }
  }
  return h.digest('hex');
}

/**
 * lanes runs files jobs at a time, in the order given (node --test sorts
 * the files it is handed, so it would start the longest last): each file
 * in a node --test of its own, its output printed whole when it ends, its
 * results appended to results. Resolves to { worst, launched }: the worst
 * exit code (128 for a signal) and, for each file started, its { code,
 * signal }. jobs must be a whole number of at least 1, and the queue must
 * be empty when the lanes finish; either else throws.
 *
 * The watchdog (WP20 review 3, M2, the ruling): a ceiling on a wedged
 * run, not a judge of correctness. A file with no advancement for stall
 * ms (STALL_MS) is ended: every process carrying its token sent SIGTERM,
 * then SIGKILL, and its result is stalled, neither passed nor failed
 * (launched: { stalled: { seconds, inFlight, active, last } }, said by
 * stallWords). Advancement is a test taken up or finished, through the
 * reporter, or an operation finished (progress.mjs), each name from each
 * place once; output is not advancement. A correct but slow operation
 * with no checkpoint inside it can be ended: it cannot be told from a
 * hang before the ceiling. Each file's one cleanup is awaited here; if
 * anything of it is alive after SIGKILL, no further file starts
 * (unclean, unstarted). clock is the watchdog's (WATCH_CLOCK), a test's
 * own in the selector's tests.
 */
export async function lanes(files, jobs, envOf, results, print = (b) => process.stdout.write(b), { stall = STALL_MS, grace = GRACE_MS, io = PROCESS_IO, closeMs = CLOSE_MS, clock = WATCH_CLOCK } = {}) {
  if (!Number.isInteger(jobs) || jobs < 1) throw new Error(`lanes: jobs must be a whole number of at least 1, not ${jobs}`);
  const queue = [...files];
  const launched = new Map();
  let worst = 0;
  // Set once a file's cleanup ended with something of it still alive: no lane takes another file (review 3, M3).
  let unclean = null;
  const one = async (f, i) => {
    const out = join(results + `.${i}`);
    const progress = out + '.progress';
    const token = `${process.pid}.${i}.${randomUUID()}`;
    const env = { ...envOf(f), [PROGRESS_ENV]: progress, [LANE_ENV]: token };
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
    const child = spawn(process.execPath, ['--test', '--test-reporter=spec', '--test-reporter-destination=stdout',
      `--test-reporter=${join(import.meta.dirname, 'results.mjs')}`, `--test-reporter-destination=${out}`, f], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    child.stdout.on('data', (c) => chunks.push(c));
    child.stderr.on('data', (c) => chunks.push(c));
    const closed = new Promise((ok) => child.on('close', (code, signal) => ok({ code, signal })));
    // Advancement is what counts, and nothing else (operations): a test taken up or finished, an operation finished
    // (progress.mjs), each name from each place once. Output is not progress: a stuck file that keeps logging is stuck.
    let done = 0; // nothing yet: a file that never advances is measured from its start
    let moved = clock.now();
    let longest = 0;
    let stalled = null;
    let onStall;
    const stalls = new Promise((ok) => (onStall = ok));
    const watch = clock.every(() => {
      const now = operations(out, progress);
      if (now !== done) {
        longest = Math.max(longest, clock.now() - moved);
        done = now;
        moved = clock.now();
      }
      if (stalled || clock.now() - moved < stall) return;
      stalled = { seconds: Math.round((clock.now() - moved) / 1000), inFlight: inFlight(readOr(out)), ...progressOf(readOr(progress)) };
      onStall();
    }, Math.max(10, Math.min(5000, stall / 4)));
    // The file's one cleanup (review 3, M3), awaited here whichever comes first, never left to a timer or to the
    // test runner's close: on a stall, its processes are ended and then its runner's close is waited for, bounded;
    // either way, then, every process carrying its token is ended, and what is still alive is named.
    let ran = await Promise.race([closed, stalls.then(() => null)]);
    watch.stop();
    longest = Math.max(longest, clock.now() - moved);
    let unclosed = false;
    if (ran === null) {
      await end(token, child.pid, grace, io);
      ran = await Promise.race([closed, sleep(closeMs).then(() => null)]);
      unclosed = ran === null;
    }
    const left = await end(token, unclosed ? child.pid : null, grace, io);
    if (unclosed) {
      // Its runner never closed (review 4, M2): this process lets go of its handle and its pipes, so the run can
      // report and exit; that says nothing of whether it died, and what is alive is named below.
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    }
    if (stalled) chunks.push(Buffer.from(`\nlanes: ${f} stalled: ${stallWords(stalled)}\n`));
    if (unclosed) chunks.push(Buffer.from(`lanes: ${f}: its test runner (pid ${child.pid}) did not close within ${closeMs / 1000} s of its processes being ended\n`));
    if (left.ended && !left.alive.length) chunks.push(Buffer.from(`lanes: ${f} left ${left.ended} process(es) behind; ended them\n`));
    if (left.alive.length) chunks.push(Buffer.from(`lanes: ${f}: ${left.alive.length} process(es) of it still alive after SIGKILL: ${left.alive.join(', ')}; the machine's end-to-end slot is not clean, and no further file is started\n`));
    print(Buffer.concat(chunks));
    // Each line is the file's whose lane it is: node names a test's file by where test() was called,
    // which is a helper's file for a test a helper defines (tryon's, in harness.mjs).
    const mine = readOr(out).split('\n').filter(Boolean).map((l) => { try { return JSON.stringify({ ...JSON.parse(l), queued: f }); } catch { return l; } });
    try { writeFileSync(results, mine.map((l) => l + '\n').join(''), { flag: 'a' }); } catch {}
    const gap = Math.round(longest / 1000);
    if (left.alive.length) unclean ??= { file: f, alive: left.alive };
    if (stalled || left.alive.length || unclosed) {
      launched.set(f, { code: 1, signal: null, gap, ...(stalled ? { stalled } : {}), ...(left.alive.length ? { alive: left.alive } : {}), ...(unclosed ? { unclosed: true } : {}) });
      worst = Math.max(worst, 1);
    } else {
      launched.set(f, { code: ran.code, signal: ran.signal, gap });
      worst = Math.max(worst, ran.signal ? 128 : ran.code ?? 128);
    }
  };
  let n = 0;
  await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, async () => {
    while (queue.length && !unclean) await one(queue.shift(), n++);
  }));
  if (unclean) return { worst: Math.max(worst, 1), launched, unclean, unstarted: [...queue] };
  if (queue.length || launched.size !== new Set(files).size) throw new Error(`lanes: ${queue.length} files left in the queue, ${launched.size} of ${files.length} started`);
  return { worst, launched };
}

/** PROGRESS_ENV names the file a test file's checkpoints go to (harness.mjs, checkpoint); LANE_ENV, its processes' token. */
export const PROGRESS_ENV = 'GLOWSTACK_E2E_PROGRESS';
export const LANE_ENV = 'GLOWSTACK_E2E_LANE';

/** GRACE_MS is how long a file's processes have, after SIGTERM, before SIGKILL. */
export const GRACE_MS = 10_000;

const readOr = (path) => {
  try {
    return existsSync(path) ? readFileSync(path, 'utf8') : '';
  } catch {
    return '';
  }
};

/**
 * operations counts a file's advancement (WP20 review 3, M2): its reporter's tests taken up and finished, and its
 * finished operations (progress.mjs), each name from each place once: the same name again from the same place is
 * not advancement, so a loop that waits on what is already true renews nothing.
 */
export function operations(out, progress) {
  let n = 0;
  for (const l of readOr(out).split('\n')) if (l.includes('"type":"test:dequeue"') || l.includes('"type":"test:complete"')) n++;
  const seen = new Set();
  for (const r of records(readOr(progress))) if (r.kind !== 'begin') seen.add(`${r.what}\0${r.where}`);
  return n + seen.size;
}

/** records reads a progress file's lines (progress.mjs); a line with no kind is a finished operation. */
function records(text) {
  const out = [];
  for (const l of text.split('\n')) {
    if (!l) continue;
    try {
      const r = JSON.parse(l);
      out.push({ kind: r.kind ?? 'done', what: String(r.what), where: r.where ?? '', id: r.id ?? null });
    } catch {}
  }
  return out;
}

/** progressOf is what a stalled file was doing: its active operation (begun, not finished) and the last it finished. */
export function progressOf(text) {
  const open = [];
  let last = null;
  for (const r of records(text)) {
    if (r.kind === 'begin') open.push(r);
    else {
      if (r.kind === 'done') last = r;
      // Closed by its own identity (review 4, S1); a record without one, by its name.
      const i = r.id ? open.findIndex((o) => o.id === r.id) : open.findLastIndex((o) => o.what === r.what);
      if (i >= 0) open.splice(i, 1);
    }
  }
  const at = (r) => (r ? (r.where ? `${r.what} (${r.where})` : r.what) : null);
  return { active: at(open.at(-1) ?? null), last: at(last) };
}

/**
 * owned lists the processes that carry token in their environment (LANE_ENV): every process a file started, its
 * browser and its servers among them, wherever it was reparented and whatever its process group, since a child
 * inherits its parent's environment. On Linux from /proc; elsewhere the tree under pid (ps), which misses one
 * reparented.
 */
export function owned(token, pid = null) {
  if (existsSync('/proc/self/environ')) {
    const found = [];
    for (const d of readdirSync('/proc')) {
      if (!/^\d+$/.test(d) || Number(d) === process.pid) continue;
      if (carries(token, Number(d))) found.push(Number(d));
    }
    return found;
  }
  return pid ? descendants(pid) : [];
}

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return !existsSync(`/proc/${pid}/stat`) || !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return false;
  }
};
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/**
 * WATCH_CLOCK is the watchdog's clock and its polling (review 4, M1): now, and every(fn, ms), whose stop ends it. A
 * test hands in its own, which moves only when the test says, so progress and expiry come in an order it chooses and
 * no assertion depends on how the machine schedules a process.
 */
export const WATCH_CLOCK = {
  now: () => Date.now(),
  every: (fn, ms) => {
    const t = setInterval(fn, ms);
    return { stop: () => clearInterval(t) };
  },
};

/** KILL_MS is how long a file's processes have after SIGKILL before they are named as survivors. */
export const KILL_MS = 2000;
/** CLOSE_MS is how long a stalled file's test runner has to close once its processes were ended. */
export const CLOSE_MS = 5000;

/**
 * carries says whether process pid carries token in its environment now (Linux: /proc/pid/environ); elsewhere,
 * where it cannot be read, true (the tree from ps is all there is).
 */
export function carries(token, pid) {
  if (!existsSync('/proc/self/environ')) return true;
  try {
    return readFileSync(`/proc/${pid}/environ`, 'latin1').split('\0').includes(`${LANE_ENV}=${token}`);
  } catch {
    return false;
  }
}

/**
 * PROCESS_IO is how the lanes find, read and signal a file's processes; a test hands in its own (one that survives).
 * A signal goes only to a process that carries the file's token at that moment (review 3, S2): a pid read in a scan
 * and reused since by another process is read again first and left alone. What remains is the gap between that read
 * and the kill() call itself, microseconds, for which Node has no pidfd; and the token reaches only processes that
 * inherit their parent's environment (one started with a replacement environment is not this file's to the lanes).
 */
export const PROCESS_IO = {
  owned: (token, pid) => owned(token, pid),
  alive: (pid) => isAlive(pid),
  kill: (pid, sig, token) => {
    if (token !== undefined && !carries(token, pid)) return;
    try {
      process.kill(pid, sig);
    } catch {}
  },
};

/**
 * end ends every process of a file (owned): SIGTERM, then SIGKILL after grace to any left, and waits until none is
 * alive (bounded: grace, then two seconds more after SIGKILL). The escalation is awaited, never left to a timer the
 * runner might exit before. Resolves to { ended: how many it found, alive: those still alive at the end }.
 */
export async function end(token, pid, grace, io = PROCESS_IO) {
  const alive = () => io.owned(token, pid).filter((p) => io.alive(p));
  const found = alive();
  if (!found.length) return { ended: 0, alive: [] };
  for (const p of found) io.kill(p, 'SIGTERM', token);
  const until = async (ms) => {
    for (const t = Date.now(); Date.now() - t < ms; await sleep(50)) if (!alive().length) return true;
    return false;
  };
  if (!(await until(grace))) {
    for (const p of alive()) io.kill(p, 'SIGKILL', token);
    await until(KILL_MS);
  }
  return { ended: found.length, alive: alive() };
}

/**
 * STALL_MS is how long a file may go without completing an operation (lanes): a test taken up or finished, or a
 * checkpoint (harness.mjs: every bounded wait met, every page loaded, every route the sweep measured). It bounds the
 * gap between two completed operations, not a file's time, and output does not reset it. Each lane records its
 * file's longest gap (launched's gap, printed by the run): the sweep's, once its one test was a single silent
 * operation of up to 146 s, is now a route's.
 */
export const STALL_MS = 300_000;

/** inFlight reads a reporter's lines (results.mjs): the tests taken up and not finished, outermost first. */
export function inFlight(lines) {
  const open = [];
  for (const text of lines.split('\n').filter(Boolean)) {
    let e;
    try { e = JSON.parse(text); } catch { continue; }
    if (e.nesting === 0 && e.file && typeof e.name === 'string' && resolve(ROOT, e.name) === e.file) continue; // the file's own entry
    if (e.type === 'test:dequeue') open.push({ name: String(e.name), nesting: e.nesting });
    else if (e.type === 'test:complete') {
      const i = open.findLastIndex((o) => o.name === String(e.name) && o.nesting === e.nesting);
      if (i >= 0) open.splice(i, 1);
    }
  }
  return open.sort((a, b) => a.nesting - b.nesting).map((o) => o.name);
}

/** descendants lists every process under pid, deepest first (ps, as on Linux and macOS). */
function descendants(pid) {
  let table = '';
  try { table = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }); } catch { return [pid]; }
  const kids = new Map();
  for (const l of table.split('\n')) {
    const [c, p] = l.trim().split(/\s+/).map(Number);
    if (!c) continue;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(c);
  }
  const all = [];
  const walk = (p) => { for (const c of kids.get(p) ?? []) { walk(c); all.push(c); } };
  walk(pid);
  return [...all, pid];
}

/** timer notes how long each phase took. */
function timer() {
  let t = performance.now();
  const parts = [];
  const lap = (name) => {
    const now = performance.now();
    parts.push(`${name} ${((now - t) / 1000).toFixed(1)} s`);
    t = now;
  };
  lap.all = () => parts.join(', ');
  return lap;
}

/** buildBins builds the three Go programs into dir; returns path → name. */
function buildBins(dir) {
  const bins = new Map();
  for (const p of GO_PROGRAMS) {
    execFileSync('go', ['build', '-o', join(dir, p), './cmd/' + p], { cwd: ROOT, stdio: 'inherit' });
    bins.set(join(dir, p), p);
  }
  return bins;
}

/** A count of test files at once: a whole number of at least 1, written plainly. */
const jobsOf = (text, where) => {
  if (typeof text !== 'string' || !/^[1-9][0-9]*$/.test(text)) throw new Error(`run.mjs: ${where} must be a whole number of at least 1, not ${text === undefined ? 'missing' : JSON.stringify(text)}`);
  return Number(text);
};

/**
 * parseArgs reads the command line (see the top of this file) and the
 * variables that stand for it. Anything it does not recognize, a value
 * missing or malformed, or a file that is not a test file here, throws:
 * a run must never quietly do less than it was asked.
 */
export function parseArgs(argv, env = process.env) {
  const a = { all: env.GLOWSTACK_E2E_ALL === '1', plan: false, jobs: env.GLOWSTACK_E2E_JOBS === undefined ? JOBS : jobsOf(env.GLOWSTACK_E2E_JOBS, 'GLOWSTACK_E2E_JOBS'), summary: null, files: [] };
  if (env.GLOWSTACK_E2E_ALL !== undefined && env.GLOWSTACK_E2E_ALL !== '1') throw new Error(`run.mjs: GLOWSTACK_E2E_ALL is ${JSON.stringify(env.GLOWSTACK_E2E_ALL)}; it is 1 or unset`);
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--all') a.all = true;
    else if (x === '--plan') a.plan = true;
    else if (x === '--jobs') a.jobs = jobsOf(argv[++i], '--jobs');
    else if (x === '--summary') {
      const f = argv[++i];
      if (f === undefined || f === '' || f.startsWith('-')) throw new Error(`run.mjs: --summary needs a file, not ${f === undefined ? 'nothing' : JSON.stringify(f)}`);
      a.summary = f;
    } else if (x.startsWith('-')) throw new Error(`run.mjs: ${JSON.stringify(x)} is not an option it takes (--all, --plan, --jobs N, --summary FILE)`);
    else {
      const f = relative(ROOT, resolve(x));
      if (!/^ui\/e2e\/[^/]+\.test\.mjs$/.test(f) || !existsSync(join(ROOT, f))) throw new Error(`run.mjs: ${JSON.stringify(x)} is not a test file in ui/e2e`);
      a.files.push(f);
    }
  }
  return a;
}

/**
 * What narrows a run, which a forced full run (--all, GLOWSTACK_E2E_ALL=1)
 * refuses rather than inherits: the landing run is the one the selection
 * stands behind, so it must not be partial because a setting from the
 * inner loop was left in the shell. Each is something a test file or the
 * sweep honors (grep their process.env reads to check the list):
 * SWEEP_ROUTES (sweep.test.mjs, sweep/cli.mjs), PLANTS_ONLY
 * (sweep-planted.test.mjs) and GLOWSTACK_RECORD_TOUCH (kit.test.mjs
 * records Chrome's touch events instead of comparing them). NODE_OPTIONS
 * is refused whatever it holds: node accepts its test filters there in
 * more spellings than are worth parsing (quoted, with underscores), and a
 * landing run needs no inherited node options (the runner adds its own
 * trace to the test processes' copy). The test files named on the command
 * line are the run's other filter. What is refused here is what can be
 * seen before the run; account, after it, holds whatever got past: a file
 * passes only if its tests ran.
 */
export const NARROWING = ['SWEEP_ROUTES', 'PLANTS_ONLY', 'GLOWSTACK_RECORD_TOUCH', 'NODE_OPTIONS'];

/** fullRunProblems lists, for a forced full run, each setting that would narrow it (empty: none). */
export function fullRunProblems(env, files) {
  const out = [];
  for (const k of NARROWING) if (env[k] !== undefined) out.push(`${k} is set (${JSON.stringify(env[k])}): ${k === 'NODE_OPTIONS' ? 'a full run takes no inherited node options (they can hold test filters)' : 'it narrows what runs'}`);
  if (files.length) out.push(`test files are named (${files.join(', ')}): a full run is every file`);
  return out;
}

/** line is the step's last line: what ran, what was skipped as unchanged, how to run it all. */
export function line(p, { all, ran = true }) {
  const list = (xs) => xs.map(short).join(', ');
  const total = p.run.length + p.skip.length;
  if (all) return `end-to-end: ran all ${total} files and every sweep route (everything asked for)`;
  const verb = ran ? 'ran' : 'would run';
  let s = `end-to-end: ${verb} ${p.run.length} of ${total} files${p.run.length ? ` (${list(p.run)})` : ''}`;
  if (p.routes && p.run.includes(SWEEP)) s += `, the sweep on ${p.routes.run.length} of ${p.routes.all.length} routes`;
  s += `; unchanged since they passed: ${p.skip.length ? `${p.skip.length} files (${list(p.skip)})` : 'no files'}`;
  if (p.routes?.skip.length) s += ` and ${p.routes.skip.length} sweep routes`;
  return s + '; GLOWSTACK_E2E_ALL=1 runs them all';
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (!process.env.PLAYWRIGHT) throw new Error('run.mjs: set PLAYWRIGHT (see scripts/check.sh)');
  if (process.env.GLOWSTACK_JS_COVERAGE) throw new Error('run.mjs: GLOWSTACK_JS_COVERAGE is set; a coverage run is measured with node --test directly, and records nothing');
  const files = a.files.length ? a.files : readdirSync(join(ROOT, 'ui/e2e')).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => 'ui/e2e/' + f);
  if (a.all) {
    const problems = fullRunProblems(process.env, a.files);
    if (problems.length) throw new Error(`run.mjs: a full run (--all, GLOWSTACK_E2E_ALL=1) is the landing check and is never narrowed; unset what narrows it:\n  ${problems.join('\n  ')}`);
  }
  const root = store();
  const digests = new Digests(START_ENV);
  const p = await plan(files, { all: a.all, digests, root });
  for (const f of p.run) console.log(`end-to-end: runs ${short(f)}: ${p.why[f]}`);
  if (p.routes?.run.length) for (const r of p.routes.run) console.log(`end-to-end: sweeps ${r}: ${p.routes.why[r]}`);
  const done = (text) => {
    console.log(text);
    if (a.summary) writeFileSync(a.summary, text + '\n');
  };
  if (a.plan) return done(line(p, { all: a.all, ran: false }));
  if (!p.run.length) {
    // Nothing runs, but every pass skipped is of the page as this tree builds it.
    const work = mkdtempSync(join(tmpdir(), 'glowstack-e2e-'));
    try {
      if (await checkShipped({ root, digests, build: () => twin(join(work, 'twin')) })) console.log('end-to-end: the shipped build is this tree\'s (built again to check)');
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
    return done(line(p, { all: a.all }));
  }

  const work = mkdtempSync(join(tmpdir(), 'glowstack-e2e-'));
  let interrupted = false;
  const onSignal = (sig) => { interrupted = true; process.exitCode = 130; console.error(`end-to-end: ${sig}: nothing is recorded`); };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
    const clock = timer();
    const before = fingerprint();
    // The page as shipped is this tree's (twin throws otherwise), and the programs embed it.
    const build = await twin(join(work, 'twin'));
    await checkShipped({ root, digests, build: async () => build });
    clock('twin build');
    const bins = buildBins(join(work, 'bin'));
    clock('Go programs');
    const trace = join(work, 'trace');
    mkdirSync(trace);
    const env = {
      ...process.env,
      GLOWSTACK_BIN: join(work, 'bin/glowstack'),
      GLOWCTL_BIN: join(work, 'bin/glowctl'),
      GLOWSTACK_E2E_TRACE: trace,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${join(import.meta.dirname, 'trace.mjs')}`.trim(),
    };
    delete env.GLOWSTACK_E2E_FILE;
    if (p.routes && p.run.includes(SWEEP)) env.SWEEP_ROUTES = p.routes.run.join(',');
    // (lanes hands SWEEP_ROUTES to the sweep only)
    // What runs gives up its passes of this state first: only its own new pass stands for it again.
    await revokeAttempt(root, p, digests);
    const results = join(work, 'results.jsonl');
    const { worst: code, launched, unclean, unstarted } = await lanes(p.run, a.jobs, (f) => ({ ...env, ...(f === SWEEP ? {} : { SWEEP_ROUTES: undefined }) }), results);
    clock('tests');
    if (unclean) {
      // A file's processes outlived its cleanup (review 3, M3): nothing more ran, nothing is recorded, and the slot
      // is said not to be clean. A bound may end the waiting; it cannot certify that a process died.
      done(uncleanWords(unclean, unstarted));
      process.exitCode = 4;
      return;
    }
    // The watchdog's margin, measured: each file's longest gap between two completed operations, against STALL_MS.
    const gaps = [...launched].filter(([, r]) => typeof r.gap === 'number').sort((x, y) => y[1].gap - x[1].gap);
    if (gaps.length) console.log(`end-to-end: longest gap between completed operations (the watchdog ends a file at ${STALL_MS / 1000} s): ${gaps.map(([f, r]) => `${short(f)} ${r.gap} s`).join(', ')}`);
    if (interrupted || code > 1) {
      done(`end-to-end: did not finish (exit ${code}); nothing recorded`);
      process.exitCode = code || 1;
      return;
    }
    const { byFile, broken } = traces(trace);
    // A file passed only if its tests ran (account); the sweep, only if it measured the routes it had to.
    const traced = (byFile.get(SWEEP)?.pages ?? []).map(firstUrl).filter((r) => r !== null);
    const chosen = p.routes && p.run.includes(SWEEP) && !a.all ? p.routes.run : null;
    const { passed: ok, problems, stalled, sweep: reported } = account(existsSync(results) ? readFileSync(results, 'utf8') : '', p.run, { launched, full: a.all, chosen, traced });
    if (process.env.GLOWSTACK_E2E_KEEP_RESULTS) writeFileSync(process.env.GLOWSTACK_E2E_KEEP_RESULTS, readFileSync(results));
    if (process.env.GLOWSTACK_E2E_KEEP_TRACE) execFileSync('cp', ['-r', trace, process.env.GLOWSTACK_E2E_KEEP_TRACE]);
    if (fingerprint() !== before) {
      done(`end-to-end: the working tree changed while the tests ran; nothing recorded. ${line(p, { all: a.all })}`);
      process.exitCode = code;
      return;
    }
    const sources = new Sources(build);
    const recDigests = new Digests(START_ENV); // fresh: the tree may have changed while the tests ran, and a record is of now (the environment is as started)
    let recorded = 0;
    for (const f of ok) {
      if (broken.has(f)) { console.log(`end-to-end: ${short(f)} passed, but a process or page of it left no trace; not recorded`); continue; }
      const t = byFile.get(f) ?? { nodes: [], pages: [] };
      if (!t.nodes.length) { console.log(`end-to-end: ${short(f)} passed with no trace; not recorded`); continue; }
      // How long its test process took, for the order of the next run.
      const ms = Math.max(...t.nodes.filter((n) => n.argv[0] && relative(ROOT, n.argv[0]) === f).map((n) => n.ms ?? 0), 0);
      if (f !== SWEEP) {
        const dir = join(root, slot('files', f));
        const mine = await inputsOf(t, t.pages, { bins, sources });
        const gen = await sameGeneration(passes(dir), f, (i) => recDigests.get(i));
        keep(dir, await recDigests.record(merged(mine, gen), { file: f, ms }));
        recorded++;
        continue;
      }
      // The sweep: its own inputs (the pages of its other tests; sweepPages), then each route's (its pages, plus
      // those). Its routes are the server's listing as the sweep reported it (account holds that it did, once).
      if (!reported) { console.log(`end-to-end: ${short(f)} passed with no report of its routes; not recorded`); continue; }
      const skipEnv = CHOOSING;
      const { byRoute, own: others, loose } = sweepPages(t.pages, reported.listed);
      const ownGen = await sameGeneration(passes(join(root, slot('files', f))), f, (i) => recDigests.get(i));
      const own = await recDigests.record(merged(await inputsOf(t, others, { bins, sources, skipEnv }), ownGen), { file: f, ms });
      // It is a list only: it names the routes a plan looks at, each of which needs a pass of its own
      // (revokeAttempt revoked those this run covered).
      own.listed = reported.listed;
      // The route list holds only while the sweep's own inputs do: its routes' records name its key.
      for (const [r, pages] of byRoute) {
        const dir = join(root, slot('routes', r));
        const mine = await inputsOf(t, [...pages, ...loose], { bins, sources, skipEnv });
        const gen = await sameGeneration(passes(dir), f, (i) => recDigests.get(i));
        keep(dir, await recDigests.record(merged(mine, gen), { route: r, sweep: own.key }));
      }
      // A filtered run keeps the routes it did not sweep: their records name the same key.
      if (p.routes && p.routes.run.length < p.routes.all.length) {
        for (const r of p.routes.skip) {
          const old = p.routes.passes[r];
          if (old && old.sweep !== own.key) keep(join(root, slot('routes', r)), { ...old, sweep: own.key });
        }
      }
      keep(join(root, slot('files', f)), own);
      recorded++;
    }
    clock('recording');
    console.log(`end-to-end: took ${clock.all()}`);
    const stalledFiles = p.run.filter((f) => launched.get(f)?.stalled);
    const failed = p.run.filter((f) => !ok.includes(f) && !stalledFiles.includes(f));
    if (failed.length) console.log(`end-to-end: failed: ${failed.map(short).join(', ')}`);
    if (stalledFiles.length) console.log(`end-to-end: stalled: ${stalledFiles.map(short).join(', ')}`);
    console.log(`end-to-end: recorded ${recorded} passes in ${root}`);
    if (stalled.length) {
      // A stall is its own result (stallWords): neither passed nor failed, and said first.
      const also = problems.length || failed.length ? `; and FAILED: ${failed.length} of ${p.run.length} files did not pass${problems.length ? `:\n  ${problems.join('\n  ')}` : ''}` : '';
      done(`end-to-end: STALLED: ${stalled.length} of ${p.run.length} files:\n  ${stalled.join('\n  ')}${also}`);
      process.exitCode = 3;
      return;
    }
    if (problems.length || failed.length) {
      // Whatever the exit codes: a run that cannot show its tests ran has not passed.
      done(`end-to-end: FAILED: ${failed.length} of ${p.run.length} files did not pass${problems.length ? `; the run cannot show that every test ran:\n  ${problems.join('\n  ')}` : ''}`);
      process.exitCode = code || 1;
      return;
    }
    done(line(p, { all: a.all }));
    process.exitCode = code;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(e?.stack ?? e);
    process.exitCode = 1;
  });
}
