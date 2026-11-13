// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The digest of each kind of input a browser file's pass is recorded
// under (run.mjs). An input is "kind:name"; its digest is a short hash,
// "absent" for a path that is not there:
//
//   file:PATH       the bytes of a file; for a folder, every file under it
//   top:PATH        a script's top level: its text with every function
//                   replaced by a mark (a declaration keeps its name), so
//                   a change inside a function that never ran changes
//                   nothing. A file that does not parse is taken whole.
//   css:PATH        a CSS module's rules that need none of its own classes
//                   (an element, an attribute, :root, @font-face): "scoped"
//                   when there is none, else the whole file
//   go:NAME         the Go program cmd/NAME: every file of every package of
//                   this module it is built from (its embedded page aside:
//                   the pages' own inputs hold that), go.mod, go.sum, the
//                   toolchain, and the environment its code reads
//   build:app       what the app's build reads without being named
//                   (buildDigest): the mode, every env file in its env
//                   folder (there or not), the environment it can read,
//                   the files the config imports, config files of the
//                   tools Vite runs, node's version
//   select:code     the selector's own code: every file of ui/e2e/select
//                   but its tests, so a change to how inputs are recorded
//                   is a change to every record
//   node:env        what node is started with that the run did not set:
//                   NODE_OPTIONS as inherited and every other NODE_*
//                   variable (nodeEnvDigest)
//   env:NAME        an environment variable's value
//   tool:NAME       node, chrome, playwright: the version; webkit: whether
//                   and which is installed
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ROOT, UI, functions, langOf, parseScript, vite } from './frontend.mjs';

const sha = (x) => createHash('sha256').update(x).digest('hex').slice(0, 20);

/** fileDigest is a file's digest, a folder's (every file under it, by path), or "absent". */
export function fileDigest(path) {
  const abs = join(ROOT, path);
  let st;
  try {
    st = statSync(abs);
  } catch {
    return 'absent';
  }
  if (st.isFile()) return sha(readFileSync(abs));
  const h = createHash('sha256');
  for (const f of readdirSync(abs, { recursive: true }).map(String).sort()) {
    if (f.split(sep).includes('node_modules')) continue;
    const p = join(abs, f);
    if (statSync(p).isFile()) h.update(f + '\0' + sha(readFileSync(p)) + '\n');
  }
  return h.digest('hex').slice(0, 20);
}

/** topLevel is a script's top level, every function replaced by a mark (topDigest). */
export async function topLevel(text, lang) {
  const fns = (await functions(text, lang)).sort((a, b) => a.start - b.start || b.end - a.end);
  let out = '';
  let at = 0;
  for (const f of fns) {
    if (f.start < at) continue; // inside one already replaced
    out += text.slice(at, f.start) + (f.decl ? `function ${f.id ?? ''}ƒ` : 'ƒ');
    at = f.end;
  }
  return out + text.slice(at);
}

/** topDigest is a script's top-level digest, or its whole digest prefixed "whole:" when it does not parse. */
export async function topDigest(path) {
  const abs = join(ROOT, path);
  if (!existsSync(abs)) return 'absent';
  const text = readFileSync(abs, 'utf8');
  try {
    return sha(await topLevel(text, langOf(path) ?? 'js'));
  } catch {
    return 'whole:' + sha(text);
  }
}

/**
 * unscoped lists a CSS module's rules that need none of its own classes,
 * and anything it cannot read, so the whole file is the input then:
 *
 *   - a style rule with a branch of its comma list that names no class of
 *     the module's own. CSS Modules' scoping is followed: a class is the
 *     module's own in local mode (the default), outside every parenthesis
 *     but :local(…)'s. :global(…) is global inside; a bare :global makes
 *     the rest of its branch global, until a bare :local. A class inside
 *     :not(…), :is(…), :has(…) or [attr] does not count. A nested rule is
 *     its parent's when its branch has no & or an & at its top level in
 *     local mode;
 *   - every at-rule but the ones that only wrap rules (@media, @supports,
 *     @container, @layer with a block), and @keyframes with a name of its
 *     own (one written :global(…) is not);
 *   - anything outside this grammar: a selector with an escape, a
 *     namespace, a character it does not know; a string or a comment left
 *     open; braces that do not match. Unknown syntax widens what is taken,
 *     never narrows it.
 */
export function unscoped(css) {
  const out = [];
  let text;
  try {
    text = stripComments(css);
  } catch {
    return ['(unreadable: a comment left open)'];
  }
  // scope: whether the enclosing rule is scoped (true), unscoped (false), or none (null)
  const block = (i, scope, depth) => {
    let head = '';
    while (i < text.length) {
      const ch = text[i];
      if (ch === '"' || ch === "'") {
        const j = closeString(text, i);
        if (j < 0) throw new Error('a string left open');
        head += text.slice(i, j + 1);
        i = j + 1;
        continue;
      }
      if (ch === ';') { // a declaration, or an at-rule with no block (@import)
        const h = head.trim();
        if (h.startsWith('@')) out.push(h);
        head = '';
        i++;
        continue;
      }
      if (ch === '}') {
        if (!depth) throw new Error('a } with no {');
        return i + 1;
      }
      if (ch === '{') {
        const h = head.trim();
        head = '';
        if (h.startsWith('@')) {
          const name = /^@([\w-]+)/.exec(h)?.[1] ?? '';
          if (/^(-\w+-)?keyframes$/.test(name) && /^@[\w-]+\s+-?[_a-zA-Z][\w-]*$/.test(h)) { i = skip(i + 1); continue; }
          if (!['media', 'supports', 'container', 'layer'].includes(name)) { out.push(h); i = skip(i + 1); continue; }
          i = block(i + 1, scope, depth + 1);
          continue;
        }
        const scoped = scope !== false && splitTop(h).every((b) => {
          const s = scanSelector(b);
          if (!s.ok) return false;
          if (s.local) return true;
          if (scope === null) return false;
          // nested: its parent's unless it has an & only where it does not scope
          return s.amp || !s.anyAmp;
        });
        if (!scoped) out.push(h);
        i = block(i + 1, scoped, depth + 1);
        continue;
      }
      head += ch;
      i++;
    }
    if (depth) throw new Error('a { left open');
    if (head.trim()) throw new Error('text after the last rule');
    return i;
  };
  const skip = (i) => {
    for (let depth = 1; depth; i++) {
      if (i >= text.length) throw new Error('a { left open');
      if (text[i] === '"' || text[i] === "'") { i = closeString(text, i); if (i < 0) throw new Error('a string left open'); continue; }
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth--;
    }
    return i;
  };
  try {
    block(0, null, 0);
  } catch (e) {
    out.push(`(unreadable: ${e.message})`);
  }
  return out;
}

/** stripComments drops CSS comments, leaving strings as they are; it throws on one left open. */
function stripComments(css) {
  let out = '';
  for (let i = 0; i < css.length;) {
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      const j = closeString(css, i);
      if (j < 0) return out + css.slice(i); // block() reports it
      out += css.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '/' && css[i + 1] === '*') {
      const j = css.indexOf('*/', i + 2);
      if (j < 0) throw new Error('a comment left open');
      out += ' ';
      i = j + 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

/** closeString is where the string opened at i closes, or -1. A backslash escapes the next character. */
function closeString(text, i) {
  const q = text[i];
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === q) return j;
    else if (text[j] === '\n') return -1;
  }
  return -1;
}

/** close is where the bracket opened at i closes (strings skipped), or -1. */
function close(sel, i) {
  const stack = [];
  for (let j = i; j < sel.length; j++) {
    const ch = sel[j];
    if (ch === '"' || ch === "'") { j = closeString(sel, j); if (j < 0) return -1; continue; }
    if (ch === '(' || ch === '[') stack.push(ch === '(' ? ')' : ']');
    else if (ch === ')' || ch === ']') {
      if (stack.pop() !== ch) return -1;
      if (!stack.length) return j;
    }
  }
  return -1;
}

const IDENT = /-?(?:[_a-zA-Z]|[^\x00-\x7f])[-\w]*|--[-\w]*/y;
const ident = (s, i) => { IDENT.lastIndex = i; const m = IDENT.exec(s); return m ? m[0] : null; };

/**
 * scanSelector reads one branch of a selector list as CSS Modules scopes it:
 * ok is false for anything outside the grammar unscoped accepts; local, a
 * class of the module's own (see unscoped); amp, an & where it scopes (top
 * level, local mode); anyAmp, an & anywhere.
 */
export function scanSelector(sel) {
  const bad = { ok: false, local: false, amp: false, anyAmp: sel.includes('&') };
  let mode = 'local';
  let local = false, amp = false;
  for (let i = 0; i < sel.length;) {
    const ch = sel[i];
    if (/[\s>+~*]/.test(ch)) { i++; continue; }
    if (ch === '&') { if (mode === 'local') amp = true; i++; continue; }
    if (ch === '.' || ch === '#') {
      const name = ident(sel, i + 1);
      if (!name) return bad;
      if (ch === '.' && mode === 'local') local = true;
      i += 1 + name.length;
      continue;
    }
    if (ch === '[') {
      const j = close(sel, i);
      if (j < 0) return bad;
      i = j + 1;
      continue;
    }
    if (ch === ':') {
      const colons = sel[i + 1] === ':' ? 2 : 1;
      const name = ident(sel, i + colons);
      if (!name) return bad;
      i += colons + name.length;
      const pseudo = colons === 1 ? name.toLowerCase() : '::' + name;
      if (sel[i] === '(') {
        const j = close(sel, i);
        if (j < 0) return bad;
        const inner = sel.slice(i + 1, j);
        if (pseudo === 'local') {
          const branches = splitTop(inner).map(scanSelector);
          if (branches.some((b) => !b.ok)) return bad;
          if (mode === 'local' && branches.length && branches.every((b) => b.local)) local = true;
        } else if (pseudo === 'global') {
          if (!splitTop(inner).every((b) => scanSelector(b).ok)) return bad;
        }
        // any other: what is inside does not scope the rule
        i = j + 1;
        continue;
      }
      if (pseudo === 'global') mode = 'global';
      else if (pseudo === 'local') mode = 'local';
      continue;
    }
    const type = ident(sel, i);
    if (type) { i += type.length; continue; }
    return bad;
  }
  return { ok: true, local, amp, anyAmp: sel.includes('&') };
}

/** splitTop splits a selector list at its top-level commas. */
function splitTop(sel) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of sel) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && !depth) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** cssDigest is a CSS module's "scoped" digest, or its whole one when a rule needs none of its classes. */
export function cssDigest(path) {
  const abs = join(ROOT, path);
  if (!existsSync(abs)) return 'absent';
  const text = readFileSync(abs, 'utf8');
  return unscoped(text).length ? 'whole:' + sha(text) : 'scoped';
}

/** The mode the app is built in (scripts/check.sh: vite build, no --mode). */
export const BUILD_MODE = 'production';

/**
 * Config files the tools a build runs find for themselves, by name, in a
 * folder or a folder above (PostCSS, Browserslist, TypeScript's for each
 * file, Babel). Taken wherever they could be, there or not: one added
 * later changes the digest.
 */
const TOOL_CONFIG = /^(\.?postcssrc.*|postcss\.config\..*|\.browserslistrc|browserslist|package\.json|tsconfig.*\.json|jsconfig.*\.json|\.babelrc.*|babel\.config\..*|\.env.*)$/;

/** The environment a build can read: Vite's prefix (VITE_ unless the config says), and the tools' own. */
const BUILD_ENV = /^(NODE_ENV|VITE_.*|BROWSERSLIST.*|POSTCSS.*|ESBUILD.*|ROLLUP.*|ROLLDOWN.*|BABEL.*|TS_NODE.*|DEBUG)$/;

/** listing is a folder's files whose names pass keep, each with its digest, under label; a folder not there lists nothing. */
function listing(dir, keep, recursive = false, label = dir) {
  let names;
  try {
    names = readdirSync(dir, { recursive }).map(String).sort();
  } catch {
    return `${label}: absent\n`;
  }
  let out = '';
  for (const n of names) {
    if (n.split(sep).includes('node_modules') || !keep(n.split(sep).pop())) continue;
    let d;
    try {
      const st = statSync(join(dir, n));
      if (!st.isFile()) continue;
      d = sha(readFileSync(join(dir, n)));
    } catch {
      d = 'gone';
    }
    out += `${label}/${n}\0${d}\n`;
  }
  return out;
}

const buildMemo = new WeakMap();
/**
 * buildDigest stands for what the app's build reads that no page records:
 * the mode; every file of the env folder named .env* (Vite reads .env,
 * .env.local, .env.MODE and .env.MODE.local; any such name counts); the
 * variables the build can read (BUILD_ENV, the config's env prefix, and
 * every name the config's own files read); each file the config imports,
 * as Vite reports them; every file at ui/'s top level; the tools' config
 * files (TOOL_CONFIG) in ui/src, ui/, the repo's top and each folder above
 * it; and node's version. Anything it cannot read makes it a digest no
 * later run matches.
 */
export function buildDigest(env = process.env) {
  if (!buildMemo.has(env)) buildMemo.set(env, buildDigestOf(env));
  return buildMemo.get(env);
}

/** buildDigestOf is buildDigest for a front end in ui under a repo at root (tests give their own). */
export async function buildDigestOf(env, ui = UI, root = ROOT) {
  const UI = ui, ROOT = root;
  // Paths as the repo names them, so worktrees sharing the store share passes.
  const name = (p) => { const r = relative(ROOT, p); return r.startsWith('..') || isAbsolute(r) ? p : 'repo/' + r.split(sep).join('/'); };
  {
    const h = createHash('sha256').update(`mode ${BUILD_MODE}\nnode ${process.version}\n`);
    try {
      const v = await vite();
      const configFile = join(UI, 'vite.config.ts');
      const loaded = await v.loadConfigFromFile({ command: 'build', mode: BUILD_MODE, isSsrBuild: false, isPreview: false }, configFile, UI, 'silent');
      if (!loaded) throw new Error('no config');
      const cfg = loaded.config;
      const root = resolve(UI, cfg.root ?? '.');
      if (root !== UI) h.update('root ' + name(root) + '\n');
      const envDir = cfg.envDir === false ? null : resolve(root, cfg.envDir ?? '.');
      h.update('envDir ' + (envDir && name(envDir)) + '\n');
      if (envDir) h.update(listing(envDir, (n) => n.startsWith('.env'), false, name(envDir)));
      const prefixes = [cfg.envPrefix ?? 'VITE_'].flat();
      const names = new Set();
      for (const d of [...loaded.dependencies].sort()) {
        let text;
        try { text = readFileSync(d, 'utf8'); } catch { text = null; }
        h.update(`dep ${name(d)}\0${text === null ? 'absent' : sha(text)}\n`);
        if (text !== null) for (const n of await jsEnvNames(text, langOf(d) ?? 'js')) names.add(n);
      }
      if (names.has('*') || names.has('?')) throw new Error('the config reads the environment by a name not written out');
      for (const [k, val] of Object.entries(env).sort()) {
        if (BUILD_ENV.test(k) || names.has(k) || prefixes.some((p) => k.startsWith(p))) h.update(`env ${k}=${val}\n`);
      }
      h.update(listing(UI, () => true, false, name(UI)));
      h.update(listing(join(UI, 'src'), (n) => TOOL_CONFIG.test(n), true, name(join(UI, 'src'))));
      // the repo's top and each folder above it, by how far up
      for (let dir = ROOT, up = 0; ; dir = resolve(dir, '..'), up++) {
        h.update(listing(dir, (n) => TOOL_CONFIG.test(n), false, 'up' + up));
        if (resolve(dir, '..') === dir) break;
      }
    } catch (e) {
      return 'unreadable:' + e.message + ':' + process.pid + ':' + performance.now();
    }
    return h.digest('hex').slice(0, 20);
  }
}

let selectMemo;
/** selectDigest is the selector's own code: every file in ui/e2e/select but its tests, by name. */
export function selectDigest() {
  selectMemo ??= selectDigestOf(join(ROOT, 'ui/e2e/select'));
  return selectMemo;
}

/** selectDigestOf is selectDigest of the selector in dir (tests give their own). */
export const selectDigestOf = (dir) => sha(listing(dir, (n) => !n.endsWith('.test.mjs'), false, 'select'));

/**
 * Node options that load code, or a file, at start. With one of them inherited
 * the run cannot know what that code reads, so nothing recorded under it is
 * taken as unchanged.
 */
const NODE_LOADS = /^(--import|--require|-r|--loader|--experimental-loader|--env-file(-if-exists)?|--experimental-default-config-file|--experimental-config-file|--watch-path|--snapshot-blob|--secure-heap|--openssl-config|--icu-data-dir|--diagnostic-dir|--report-dir)(=|$)/;

/**
 * nodeEnvDigest stands for what every node a test starts is started with,
 * apart from what the run sets itself (its trace's --import, which it adds
 * to NODE_OPTIONS for the tests, and NODE_TEST_CONTEXT): NODE_OPTIONS as
 * inherited, and every other NODE_* variable. An inherited option that
 * loads code or a file (NODE_LOADS) gives a digest no later run matches,
 * so every file runs.
 */
export function nodeEnvDigest(env = process.env) {
  const own = Object.entries(env).filter(([k]) => k.startsWith('NODE_') && k !== 'NODE_TEST_CONTEXT').sort();
  const opts = (env.NODE_OPTIONS ?? '').split(/\s+/).filter(Boolean);
  if (opts.some((o) => NODE_LOADS.test(o))) return 'loads-code:' + process.pid + ':' + performance.now();
  return sha(own.map(([k, v]) => `${k}=${v}`).join('\n'));
}

/** The Go programs a browser test starts. */
export const GO_PROGRAMS = ['glowstack', 'glowctl', 'fakewled'];

/** Environment variables Go code reads, by literal name; null where one is read by a name not written out. */
export function goEnvNames(text) {
  const names = [];
  for (const m of text.matchAll(/\bos\.(?:Getenv|LookupEnv)\(\s*([^)]*)\)/g)) {
    const lit = /^"([^"]+)"$/.exec(m[1].trim());
    names.push(lit ? lit[1] : null);
  }
  return names;
}

const goCache = new Map();
/** goInputs lists the repo's files cmd/name is built from (its embedded page aside), and the environment its code reads. */
export function goInputs(name) {
  if (goCache.has(name)) return goCache.get(name);
  const fmt = '{{if not .Standard}}{{.Dir}}\t{{join .GoFiles " "}} {{join .CgoFiles " "}} {{join .CFiles " "}} {{join .HFiles " "}} {{join .SFiles " "}} {{join .SysoFiles " "}} {{join .EmbedFiles " "}}{{end}}';
  const list = execFileSync('go', ['list', '-deps', '-f', fmt, './cmd/' + name], { cwd: ROOT, encoding: 'utf8' });
  const paths = [];
  const env = new Set();
  let anyEnv = false;
  for (const line of list.split('\n')) {
    const [dir, names] = line.split('\t');
    if (!dir || !names || !(dir + sep).startsWith(ROOT + sep)) continue; // the standard library, or a module at a fixed version (go.sum)
    for (const f of names.split(' ').filter(Boolean)) {
      const p = join(dir, f).slice(ROOT.length + 1).split(sep).join('/');
      if (p.startsWith('internal/uiapi/static/app/')) continue;
      paths.push(p);
      if (p.endsWith('.go')) for (const n of goEnvNames(readFileSync(join(ROOT, p), 'utf8'))) n === null ? (anyEnv = true) : env.add(n);
    }
  }
  const out = { paths: paths.sort(), env: [...env].sort(), anyEnv };
  goCache.set(name, out);
  return out;
}

let goEnvLine;
/** goDigest is cmd/name's digest: its files, go.mod, go.sum and the toolchain (go env). */
export function goDigest(name) {
  goEnvLine ??= execFileSync('go', ['env', 'GOVERSION', 'GOOS', 'GOARCH', 'GOAMD64', 'CGO_ENABLED', 'GOFLAGS', 'GOEXPERIMENT'], { cwd: ROOT, encoding: 'utf8' });
  const { paths } = goInputs(name);
  const h = createHash('sha256').update(goEnvLine);
  for (const p of ['go.mod', 'go.sum', ...paths]) h.update(p + '\0' + fileDigest(p) + '\n');
  return h.digest('hex').slice(0, 20);
}

/**
 * The environment variables a script reads, by name, read from its syntax
 * tree; '?' when it reads the environment in any form not recognized,
 * which makes the whole environment the input. Recognized:
 *
 *   process.env.NAME, process.env['NAME'], process.env?.NAME, 'NAME' in
 *   process.env, and const { NAME, OTHER: x } = process.env (no rest);
 *   process.env handed whole to a program it starts: the value of an env
 *   property ({ env: process.env }, { env: { ...process.env, X } }), or a
 *   const copied from it ({ ...process.env, X }) whose name is used only
 *   as such a value. That program's own reads count (its own trace, a Go
 *   program's goEnvNames, a shell script's shEnvNames).
 *
 * Anything else is '?': process.env held under another name, passed to a
 * function, a key computed, a rest pattern, process itself held or passed,
 * node:process imported, a script that does not parse.
 */
const GLOBALS = new Set(['globalThis', 'global', 'self', 'window']);

export async function jsEnvNames(text, lang = 'js') {
  let ast;
  try {
    ast = await parseScript(text, lang);
  } catch {
    return ['?'];
  }
  const out = new Set();
  const nodes = []; // [node, parent, key]
  const walk = (n, parent, key) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x, parent, key); return; }
    if (typeof n.type !== 'string') return;
    nodes.push([n, parent, key]);
    for (const k in n) if (k !== 'type' && k !== 'start' && k !== 'end' && n[k] && typeof n[k] === 'object') walk(n[k], n, k);
  };
  walk(ast, null, null);
  const parentOf = new Map(nodes.map(([n, p, k]) => [n, { p, k }]));
  const up = (n) => {
    let at = parentOf.get(n);
    while (at?.p && (at.p.type === 'ParenthesizedExpression' || at.p.type === 'ChainExpression')) at = parentOf.get(at.p);
    return at ?? { p: null, k: null };
  };
  const literal = (n) => (n?.type === 'Literal' && typeof n.value === 'string' ? n.value
    : n?.type === 'TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : null);
  const keyName = (prop) => (prop.computed ? literal(prop.key) : prop.key.type === 'Identifier' ? prop.key.name : literal(prop.key));
  const unsure = () => out.add('?');
  const pattern = (pat) => {
    if (pat.type !== 'ObjectPattern') return unsure();
    for (const prop of pat.properties) {
      const name = prop.type === 'Property' ? keyName(prop) : null;
      if (name === null) unsure(); else out.add(name);
    }
  };
  /** handedOn says whether an object holding a copy of the environment only goes to a program as its env. */
  const isEnvValue = (n) => { const { p, k } = up(n); return p?.type === 'Property' && k === 'value' && keyName(p) === 'env'; };
  const handedOn = (obj) => {
    if (isEnvValue(obj)) return true;
    const { p, k } = up(obj);
    if (p?.type !== 'VariableDeclarator' || k !== 'init' || p.id.type !== 'Identifier') return false;
    const decl = parentOf.get(p)?.p;
    if (decl?.type !== 'VariableDeclaration' || decl.kind !== 'const') return false;
    const name = p.id.name;
    for (const [n] of nodes) {
      if (n.type !== 'Identifier' || n.name !== name || n === p.id) continue;
      const at = parentOf.get(n);
      if (at.p?.type === 'Property' && at.k === 'key' && !at.p.computed) continue; // a key ({ name: … }, or the key of { name })
      if (at.p?.type === 'MemberExpression' && at.k === 'property' && !at.p.computed) continue; // x.name
      if (!isEnvValue(n)) return false;
    }
    return true;
  };
  const env = (e) => {
    const { p, k } = up(e);
    if (p?.type === 'MemberExpression' && k === 'object') {
      const name = p.computed ? literal(p.property) : p.property.name;
      return name === null ? unsure() : out.add(name);
    }
    if (p?.type === 'VariableDeclarator' && k === 'init') return pattern(p.id);
    if (p?.type === 'AssignmentExpression' && k === 'right' && p.operator === '=') return pattern(p.left);
    if (p?.type === 'BinaryExpression' && p.operator === 'in' && k === 'right') {
      const name = literal(p.left);
      return name === null ? unsure() : out.add(name);
    }
    if (p?.type === 'SpreadElement' && k === 'argument') {
      const obj = parentOf.get(p)?.p;
      if (obj?.type === 'ObjectExpression' && handedOn(obj)) return;
      return unsure();
    }
    if (isEnvValue(e)) return;
    unsure();
  };
  for (const [n, p, k] of nodes) {
    if ((n.type === 'ImportDeclaration' || n.type === 'ImportExpression' || n.type === 'ExportNamedDeclaration' || n.type === 'ExportAllDeclaration') && /^(node:)?process$/.test(literal(n.source) ?? '')) unsure();
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'require' && /^(node:)?process$/.test(literal(n.arguments[0]) ?? '')) unsure();
    // process: the name, or the global object's (globalThis.process, global['process'])
    let ref = null;
    if (n.type === 'Identifier' && n.name === 'process') {
      if (p?.type === 'Property' && k === 'key' && !p.computed) continue; // a key ({ process: … }; { process }'s value is checked)
      if (p?.type === 'MemberExpression' && k === 'property' && !p.computed) {
        if (!(p.object.type === 'Identifier' && GLOBALS.has(p.object.name))) continue; // x.process
        ref = p;
      } else ref = n;
    } else if (n.type === 'MemberExpression' && n.computed && literal(n.property) === 'process' && n.object.type === 'Identifier' && GLOBALS.has(n.object.name)) ref = n;
    if (!ref) continue;
    const at = up(ref);
    if (at.p?.type === 'MemberExpression' && at.k === 'object') {
      const name = at.p.computed ? literal(at.p.property) : at.p.property.name;
      if (name === 'env') env(at.p);
      else if (name === null) unsure();
      continue; // process.argv, process.pid, …
    }
    unsure(); // process itself held or passed
  }
  return [...out];
}

/**
 * The environment variables a shell script names ($NAME, ${NAME…}), upper
 * case only: its own variables are lower case. '?' for a name it expands
 * indirectly (${!name}), or the environment listed whole (env, printenv,
 * export -p, declare -x): then the whole environment is the input.
 */
export function shEnvNames(text) {
  const out = new Set([...text.matchAll(/\$\{?([A-Z_][A-Z0-9_]*)/g)].map((m) => m[1]));
  const code = text.split('\n').map((l) => l.replace(/(^|\s)#.*$/, '')).join('\n');
  if (/\$\{!/.test(code) || /(^|[;&|(`]|\$\(|\s)(printenv|env)(?=$|[\s;&|)<>`])/m.test(code) || /\b(export\s+-p|declare\s+-[a-z]*x)/.test(code)) out.add('?');
  return [...out];
}

/** The environment variables the run itself sets, which each say nothing about a result (NODE_OPTIONS as inherited is node:env). */
export const RUN_ENV = new Set(['GLOWSTACK_E2E_TRACE', 'GLOWSTACK_E2E_FILE', 'GLOWSTACK_BIN', 'GLOWCTL_BIN', 'NODE_TEST_CONTEXT', 'NODE_OPTIONS']);

/**
 * envDigest is a variable's value, or "unset"; '*' digests every variable
 * the project names (GLOWSTACK_, SWEEP_, PLANTS_: a Go program reading one
 * by a name not written out); '?' the whole environment but what the run
 * sets (a script reading it in a form not recognized).
 */
export function envDigest(name, env = process.env) {
  if (name === '?') return sha(Object.entries(env).filter(([k]) => !RUN_ENV.has(k)).sort().map(([k, v]) => `${k}=${v}`).join('\n'));
  if (name === '*') return sha(Object.entries(env).filter(([k]) => /^(GLOWSTACK|SWEEP|PLANTS)_/.test(k) && !RUN_ENV.has(k)).sort().map(([k, v]) => `${k}=${v}`).join('\n'));
  return env[name] === undefined ? 'unset' : sha('=' + env[name]);
}

const toolCache = new Map();
/** toolDigest is the version of node, the browser launch.mjs starts, or Playwright. */
export function toolDigest(name, env = process.env) {
  if (toolCache.has(name)) return toolCache.get(name);
  let v;
  if (name === 'node') v = process.version;
  else if (name === 'playwright') {
    v = env.PLAYWRIGHT ? env.PLAYWRIGHT + ' ' + JSON.parse(readFileSync(join(env.PLAYWRIGHT, 'package.json'), 'utf8')).version : 'unset';
  } else if (name === 'chrome') {
    const exe = env.CHROME || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : null);
    if (exe) v = exe + ' ' + execFileSync(exe, ['--version'], { encoding: 'utf8' }).trim();
    else {
      const pw = createRequire(join(ROOT, 'ui', 'package.json'))(env.PLAYWRIGHT);
      v = pw.chromium.executablePath() + ' ' + JSON.parse(readFileSync(join(env.PLAYWRIGHT, 'package.json'), 'utf8')).version;
    }
  } else if (name === 'webkit') {
    const pw = createRequire(join(ROOT, 'ui', 'package.json'))(env.PLAYWRIGHT);
    const exe = pw.webkit.executablePath();
    v = existsSync(exe) ? exe + ' ' + statSync(exe).mtimeMs : 'not installed';
  } else throw new Error('no tool ' + name);
  const d = sha(v);
  toolCache.set(name, d);
  return d;
}

/** digest is one input's digest (see the top of this file). */
export async function digest(input, env = process.env) {
  const i = input.indexOf(':');
  const kind = input.slice(0, i);
  const name = input.slice(i + 1);
  if (kind === 'file') return fileDigest(name);
  if (kind === 'top') return topDigest(name);
  if (kind === 'css') return cssDigest(name);
  if (kind === 'go') return goDigest(name);
  if (kind === 'env') return envDigest(name, env);
  if (kind === 'build') return buildDigest(env);
  if (kind === 'select') return selectDigest();
  if (kind === 'node') return nodeEnvDigest(env);
  if (kind === 'tool') return toolDigest(name, env);
  throw new Error('no kind of input ' + input);
}
