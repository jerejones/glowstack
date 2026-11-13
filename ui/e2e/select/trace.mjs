// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a test file's own processes used of the repo, for
// ui/e2e/select/run.mjs. The run loads this into every Node process it
// starts (NODE_OPTIONS=--import), with $GLOWSTACK_E2E_TRACE naming a
// folder. In a test file's process (node --test's child, NODE_TEST_CONTEXT)
// it names the file in $GLOWSTACK_E2E_FILE, which the processes it starts
// inherit (scripts/routes.sh's node, the shots CLI), and each of them
// writes one file at exit:
//
//   modules  every module it loaded from the repo (a resolve hook)
//   reads    every path in the repo it read, listed, copied or asked about
//            (node:fs, wrapped), and every path in the repo it handed a
//            program it started as an argument
//   runs     the programs it started, by path, and every path in the
//            environment it gave them (where busy.sh finds glowctl)
//
// Each process also writes a start marker at once, so one that dies
// before its exit is noticed. Nothing a test sees changes.
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs';
import cp from 'node:child_process';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(import.meta.dirname, '../../..');
const dir = process.env.GLOWSTACK_E2E_TRACE;

/** inRepo is a path's repo-relative form, or null for one outside it, in a node_modules or in .git. */
export function inRepo(p) {
  if (typeof p !== 'string' || p === '') return null;
  const abs = resolve(p);
  const rel = relative(ROOT, abs);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return rel === '' ? '.' : null;
  if (rel.split(sep).some((s) => s === 'node_modules' || s === '.git')) return null;
  return rel.split(sep).join('/');
}

if (dir) {
  let file = process.env.GLOWSTACK_E2E_FILE;
  if (!file && process.env.NODE_TEST_CONTEXT && process.argv[1]) {
    file = inRepo(process.argv[1]) ?? undefined;
    if (file) process.env.GLOWSTACK_E2E_FILE = file;
  }
  if (file) trace(file);
}

function trace(file) {
  const modules = new Set();
  const reads = new Set();
  const runs = new Set();
  const own = { pid: process.pid, file, argv: process.argv.slice(1) };
  const startMark = join(dir, `node-${process.pid}.start`);
  fs.writeFileSync(startMark, JSON.stringify(own));

  const pathOf = (p) => {
    if (p instanceof URL) return p.protocol === 'file:' ? fileURLToPath(p) : null;
    if (Buffer.isBuffer(p)) return p.toString();
    return typeof p === 'string' ? p : null;
  };
  const read = (p) => {
    const r = inRepo(pathOf(p));
    if (r) reads.add(r);
  };

  registerHooks({
    resolve(specifier, context, nextResolve) {
      const out = nextResolve(specifier, context);
      if (out.url?.startsWith('file:')) {
        const path = fileURLToPath(out.url);
        const r = inRepo(path);
        if (r) modules.add(r);
        else if (path.startsWith(join(ROOT, 'ui', 'node_modules') + sep)) modules.add('ui/package-lock.json');
      }
      return out;
    },
  });
  if (process.argv[1]) {
    const r = inRepo(process.argv[1]);
    if (r) modules.add(r);
  }

  // node:fs, wrapped: the first argument of each is the path read (for a copy, its source).
  const wrap = (obj, names) => {
    for (const name of names) {
      const f = obj[name];
      if (typeof f !== 'function') continue;
      obj[name] = function (p, ...rest) {
        read(p);
        return f.call(this, p, ...rest);
      };
    }
  };
  wrap(fs, ['readFileSync', 'readFile', 'existsSync', 'exists', 'statSync', 'stat', 'lstatSync', 'lstat', 'readdirSync', 'readdir', 'opendirSync', 'opendir',
    'cpSync', 'cp', 'copyFileSync', 'copyFile', 'createReadStream', 'accessSync', 'access', 'openSync', 'open', 'realpathSync', 'readlinkSync']);
  wrap(fs.promises, ['readFile', 'readdir', 'opendir', 'stat', 'lstat', 'access', 'cp', 'copyFile', 'open', 'realpath', 'readlink']);

  // node:child_process: what is started, and every repo path or program handed to it.
  const handed = (cmd, args, opts) => {
    const c = pathOf(cmd);
    if (c) {
      runs.add(c.includes('/') ? resolve(c) : c);
      read(c);
    }
    for (const a of Array.isArray(args) ? args : []) if (typeof a === 'string' && a.startsWith('/')) read(a);
    // A program named in the environment ($GLOWCTL for busy.sh) is as good as started; run.mjs
    // keeps only the programs it knows (its Go binaries), so the rest of the environment is noise.
    // Only what the caller set itself counts: what it passes on unchanged from its own environment
    // (GLOWCTL_BIN, which every program is handed) names nothing it chose to start.
    for (const [k, v] of Object.entries(opts?.env ?? {})) {
      if (typeof v === 'string' && v.startsWith('/') && !v.includes(':') && process.env[k] !== v) runs.add(v);
    }
  };
  const wrapRun = (name, argsAt) => {
    const f = cp[name];
    cp[name] = function (cmd, ...rest) {
      const args = argsAt && Array.isArray(rest[0]) ? rest[0] : [];
      const opts = argsAt && Array.isArray(rest[0]) ? rest[1] : rest[0];
      handed(cmd, args, opts);
      return f.call(this, cmd, ...rest);
    };
  };
  for (const n of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork']) wrapRun(n, true);
  for (const n of ['exec', 'execSync']) wrapRun(n, false);
  syncBuiltinESMExports();

  process.on('exit', () => {
    try {
      fs.writeFileSync(join(dir, `node-${process.pid}.json`), JSON.stringify({ ...own, began: Math.round(performance.timeOrigin), ms: Math.round(performance.now()), modules: [...modules], reads: [...reads], runs: [...runs] }));
    } catch {}
  });
}
