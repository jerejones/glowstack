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
//                   when there is none and it brings in no file, else the
//                   whole file with every file it brings in (css.mjs)
//   go:NAME         the Go program cmd/NAME: every file of every package of
//                   this module it is built from (its embedded page aside:
//                   the pages' own inputs hold that), go.mod, go.sum, the
//                   toolchain, and the environment its code reads
//   build:app       what the app's build reads without being named
//                   (buildDigest): the mode, every env file in its env
//                   folder (there or not), the environment it can read,
//                   the files the config imports, config files of the
//                   tools Vite runs, node's version
//   select:code     the selector's own code: every file under
//                   ui/e2e/select but its tests, and the files outside it
//                   that it imports (SELECT_SHARED), so a change to how
//                   inputs are recorded is a change to every record
//   node:env        what node is started with that the run did not set:
//                   NODE_OPTIONS as inherited and every other NODE_*
//                   variable (nodeEnvDigest); only plainly written options
//                   known to load nothing are cacheable
//   env:NAME        an environment variable's value
//   tool:NAME       node, chrome, playwright: the version; webkit: whether
//                   and which is installed
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ROOT, UI, functions, langOf, parseScript } from './frontend.mjs';
import { cssDigest } from './css.mjs';

const sha = (x) => createHash('sha256').update(x).digest('hex').slice(0, 20);

/** fileDigest is a file's digest, a folder's (every file under it, by path), or "absent". */
export function fileDigest(path, root = ROOT) {
  const abs = join(root, path);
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

export { cssDigest, unscoped, scanSelector } from './css.mjs';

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
 * variables the page is given, as Vite loads and expands them (loadEnv,
 * so a ${NAME} in an env file counts with NAME's value), and the NODE_ENV
 * an env file sets; the variables the build's tools read (BUILD_ENV),
 * every name the config's own files read, and every name evaluating the
 * config asked for however it asked (all of them, if it listed the
 * environment, as loadEnv(mode, dir, '') does); each file the config imports,
 * as Vite reports them; every file at ui/'s top level; the tools' config
 * files (TOOL_CONFIG) in ui/src, ui/, the repo's top and each folder above
 * it; the NODE_ENV the build runs in; and node's version. Vite's part is
 * read by buildenv.mjs in a process started with env, never in this one's
 * environment, through Vite's own resolveConfig for a build (so the config
 * is evaluated with NODE_ENV defaulted to production, as vite build does). Anything it cannot
 * read makes it a digest no later run matches.
 */
export function buildDigest(env = process.env) {
  if (!buildMemo.has(env)) buildMemo.set(env, buildDigestOf(env));
  return buildMemo.get(env);
}

/** buildDigestOf is buildDigest for a front end in ui under a repo at root (tests give their own). */
export async function buildDigestOf(env, ui = UI, root = ROOT) {
  let vite;
  try {
    vite = viteRead(env, ui);
  } catch (e) {
    return 'unreadable:' + String(e.message).split('\n')[0] + ':' + process.pid + ':' + performance.now();
  }
  return buildDigestFrom(vite, env, ui, root);
}

/**
 * viteRead is what Vite reads for the build (buildenv.mjs), read in a node
 * process started with exactly env. Its result comes on file descriptor 3;
 * the process exits once it has written it. One that ends without a
 * result, or with one that is not JSON, throws, naming the config (the
 * caller makes that a digest no later run matches).
 */
export function viteRead(env, ui = UI) {
  const config = join(ui, 'vite.config.ts');
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'buildenv.mjs'), ui, BUILD_MODE], { env: { ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
  const said = () => (r.error?.message ?? `${r.signal ?? 'exit ' + r.status}${r.stderr ? ': ' + r.stderr.trim().split('\n').slice(0, 3).join(' / ') : ''}`);
  if (r.error || r.status !== 0 || !r.output[3]) throw new Error(`reading the build config ${config} gave no result (${said()})`);
  try {
    return JSON.parse(r.output[3]);
  } catch (e) {
    throw new Error(`reading the build config ${config} gave a result that is not JSON (${e.message})`);
  }
}

/** buildDigestFrom is buildDigestOf with Vite's part (viteRead's) in hand: the rest is read here. */
export async function buildDigestFrom(vite, env, ui = UI, root = ROOT) {
  const UI = ui, ROOT = root;
  // Paths as the repo names them, so worktrees sharing the store share passes.
  const name = (p) => { const r = relative(ROOT, p); return r.startsWith('..') || isAbsolute(r) ? p : 'repo/' + r.split(sep).join('/'); };
  const h = createHash('sha256').update(`mode ${BUILD_MODE}\nnode ${process.version}\n`);
  try {
    if (vite.root !== UI) h.update('root ' + name(vite.root) + '\n');
    h.update('envDir ' + (vite.envDir && name(vite.envDir)) + '\n');
    if (vite.envDir) h.update(listing(vite.envDir, (n) => n.startsWith('.env'), false, name(vite.envDir)));
    h.update('prefixes ' + JSON.stringify(vite.prefixes) + '\n');
    for (const [k, val] of Object.entries(vite.env).sort()) h.update(`page env ${k}=${val}\n`);
    h.update('build NODE_ENV ' + JSON.stringify(vite.nodeEnv) + '\n');
    h.update('user NODE_ENV ' + JSON.stringify(vite.userNodeEnv) + '\n');
    const names = new Set();
    for (const d of vite.dependencies) {
      let text;
      try { text = readFileSync(d, 'utf8'); } catch { text = null; }
      h.update(`dep ${name(d)}\0${text === null ? 'absent' : sha(text)}\n`);
      if (text !== null) for (const n of await jsEnvNames(text, langOf(d) ?? 'js')) names.add(n);
    }
    if (names.has('*') || names.has('?')) throw new Error('the config reads the environment by a name not written out');
    // and what evaluating it read, however (buildenv.mjs): a name, or all of it when it listed it
    for (const n of vite.configReads) names.add(n);
    for (const [k, val] of Object.entries(env).sort()) {
      if (vite.configListed ? !RUN_ENV.has(k) : BUILD_ENV.test(k) || names.has(k) || vite.prefixes.some((p) => k.startsWith(p))) h.update(`env ${k}=${val}\n`);
    }
    h.update(listing(UI, () => true, false, name(UI)));
    h.update(listing(join(UI, 'src'), (n) => TOOL_CONFIG.test(n), true, name(join(UI, 'src'))));
    // the repo's top and each folder above it, by how far up
    for (let dir = ROOT, up = 0; ; dir = resolve(dir, '..'), up++) {
      h.update(listing(dir, (n) => TOOL_CONFIG.test(n), false, 'up' + up));
      if (resolve(dir, '..') === dir) break;
    }
  } catch (e) {
    return 'unreadable:' + String(e.message).split('\n')[0] + ':' + process.pid + ':' + performance.now();
  }
  return h.digest('hex').slice(0, 20);
}

let selectMemo;
/** selectDigest is the selector's own code: every file under ui/e2e/select but its tests, by name, and SELECT_SHARED. */
export function selectDigest() {
  selectMemo ??= selectDigestOf(join(ROOT, 'ui/e2e/select'));
  return selectMemo;
}

/** The files outside ui/e2e/select its code imports (select.test.mjs holds the list to its imports). */
export const SELECT_SHARED = ['ui/tools/coverage.mjs', 'ui/tools/css.ts'];

/** selectDigestOf is selectDigest of the selector in dir, its folders too (tests give their own). */
export const selectDigestOf = (dir, root = ROOT) => sha(listing(dir, (n) => !n.endsWith('.test.mjs'), true, 'select') + SELECT_SHARED.map((f) => `${f}\0${fileDigest(f, root)}\n`).join(''));

/**
 * The node options an inherited NODE_OPTIONS may hold and stay cacheable:
 * each changes how node runs, never what code or file it loads, so its
 * value (digested) says all it does. Each must be written plainly, --name
 * or --name=value, the value of letters, digits and _ . , : / @ + % - only.
 * Anything else (another option, a quote, a backslash, a value standing
 * apart from its name, a short option) cannot be read for what it loads,
 * so nothing recorded under it is taken as unchanged.
 */
export const NODE_OPTIONS_PLAIN = new Set([
  '--max-old-space-size', '--max-semi-space-size', '--stack-size', '--stack-trace-limit', '--enable-source-maps',
  '--no-warnings', '--no-deprecation', '--trace-warnings', '--trace-deprecation', '--trace-uncaught', '--trace-exit',
  '--throw-deprecation', '--pending-deprecation', '--unhandled-rejections', '--title', '--dns-result-order',
  '--disable-warning', '--use-largepages', '--zero-fill-buffers', '--abort-on-uncaught-exception', '--trace-sigint',
]);
const PLAIN_OPTION = /^(--[a-z][a-z0-9-]*)(?:=[A-Za-z0-9_.,:/@+%-]*)?$/;

/** The NODE_* variables that are values only (digested); any other may name code or a file node reads (NODE_PATH, NODE_EXTRA_CA_CERTS, …). */
export const NODE_VALUES = new Set(['NODE_OPTIONS', 'NODE_ENV', 'NODE_NO_WARNINGS', 'NODE_DEBUG', 'NODE_DISABLE_COLORS', 'NODE_PENDING_DEPRECATION', 'NODE_PRESERVE_SYMLINKS', 'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_SKIP_PLATFORM_CHECK']);

/** nodeOptionsPlain says whether a NODE_OPTIONS value is only plainly written options of NODE_OPTIONS_PLAIN. */
export function nodeOptionsPlain(value) {
  return value.split(/[ \t\n]+/).filter(Boolean).every((t) => NODE_OPTIONS_PLAIN.has(PLAIN_OPTION.exec(t)?.[1] ?? ''));
}

/**
 * nodeEnvDigest stands for what every node a test starts is started with,
 * apart from what the run sets itself (its trace's --import, which it adds
 * to NODE_OPTIONS for the tests, and NODE_TEST_CONTEXT): NODE_OPTIONS as
 * inherited, and every other NODE_* variable. A NODE_OPTIONS that is not
 * only plainly written options of NODE_OPTIONS_PLAIN, or a NODE_* variable
 * not in NODE_VALUES, gives a digest no later run matches, so every file
 * runs while it is set.
 */
export function nodeEnvDigest(env = process.env) {
  const own = Object.entries(env).filter(([k]) => k.startsWith('NODE_') && k !== 'NODE_TEST_CONTEXT').sort();
  const unread = own.find(([k, v]) => !NODE_VALUES.has(k) || (k === 'NODE_OPTIONS' && !nodeOptionsPlain(v)));
  if (unread) return `unread:${unread[0]}:` + process.pid + ':' + performance.now();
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
 *   process.env handed whole to a program it starts: the value of env
 *   ({ env: process.env }, { env: { ...process.env, X } }) in an object
 *   written directly as the options of a call that starts a program (the
 *   last argument, after the command, of spawn, spawnSync, execFile,
 *   execFileSync, exec, execSync or fork imported from child_process; or
 *   the one argument of a Playwright browser type's launch, P.chromium,
 *   P.webkit or P.firefox, P the Playwright package as launch.mjs binds
 *   it), or a const copied from it ({ ...process.env, X }) whose name is
 *   used only as such a value. That program's own reads count (its own
 *   trace, a Go program's goEnvNames, a shell script's shEnvNames; a
 *   browser's, not: what-cannot-see).
 *
 * A call is a launch by what its callee is bound to, not by its name (review
 * 3, finding 4: a parameter named spawn, and a wrapper object with a
 * chromium.launch, were taken for the real ones). The name the call starts
 * from must have one binding in the whole file, and that binding must be
 * the import from child_process (the function, or the module as a
 * namespace or default), or, for Playwright, a top-level const written
 *
 *   const P = createRequire(import.meta.url)(process.env.PLAYWRIGHT);
 *   const P = process.env.PLAYWRIGHT ? createRequire(import.meta.url)(process.env.PLAYWRIGHT) : null;
 *
 * A name bound anywhere else too (a parameter, a local, a catch clause, a
 * second import) is not resolved here, and the call is not a launch: its
 * environment is '?'.
 *
 * Anything else is '?': process.env held under another name, passed to a
 * function, a key computed, a rest pattern, process itself held or passed,
 * node:process imported, a script that does not parse.
 */
const GLOBALS = new Set(['globalThis', 'global', 'self', 'window']);
/** child_process's functions that start a program and take options last. */
const LAUNCHERS = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']);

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
  // How many times each name is bound in the file, anywhere: a launch's callee must be bound once.
  const bound = new Map();
  const bind = (pat) => {
    if (!pat) return;
    if (pat.type === 'Identifier') bound.set(pat.name, (bound.get(pat.name) ?? 0) + 1);
    else if (pat.type === 'ObjectPattern') for (const prop of pat.properties) bind(prop.type === 'RestElement' ? prop.argument : prop.value);
    else if (pat.type === 'ArrayPattern') for (const el of pat.elements) bind(el);
    else if (pat.type === 'AssignmentPattern') bind(pat.left);
    else if (pat.type === 'RestElement') bind(pat.argument);
    else if (pat.type === 'TSParameterProperty') bind(pat.parameter);
  };
  for (const [n] of nodes) {
    if (n.type === 'ImportSpecifier' || n.type === 'ImportDefaultSpecifier' || n.type === 'ImportNamespaceSpecifier') bind(n.local);
    else if (n.type === 'VariableDeclarator') bind(n.id);
    else if (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression') { bind(n.id); for (const x of n.params) bind(x); }
    else if (n.type === 'ClassDeclaration' || n.type === 'ClassExpression') bind(n.id);
    else if (n.type === 'CatchClause') bind(n.param);
  }
  const once = (name) => bound.get(name) === 1;
  // what is imported from child_process, by local name: a launcher, or the module (a namespace or default)
  const cp = new Map();
  for (const [n] of nodes) {
    if (n.type !== 'ImportDeclaration' || !/^(node:)?child_process$/.test(literal(n.source) ?? '')) continue;
    for (const sp of n.specifiers) cp.set(sp.local.name, sp.type === 'ImportSpecifier' ? (sp.imported.name ?? literal(sp.imported)) : '*');
  }
  // createRequire, imported from node:module
  const fromModule = new Map();
  for (const [n] of nodes) {
    if (n.type !== 'ImportDeclaration' || !/^(node:)?module$/.test(literal(n.source) ?? '')) continue;
    for (const sp of n.specifiers) if (sp.type === 'ImportSpecifier') fromModule.set(sp.local.name, sp.imported.name ?? literal(sp.imported));
  }
  // the Playwright package, as launch.mjs binds it: a top-level const, by one of the two forms above
  const envRead = (e, name) => e?.type === 'MemberExpression' && !e.computed && e.property.name === name && e.object.type === 'MemberExpression' && !e.object.computed && e.object.property.name === 'env' && e.object.object.type === 'Identifier' && e.object.object.name === 'process';
  const required = (e) => e?.type === 'CallExpression' && e.arguments.length === 1 && envRead(e.arguments[0], 'PLAYWRIGHT') &&
    e.callee.type === 'CallExpression' && e.callee.callee.type === 'Identifier' && fromModule.get(e.callee.callee.name) === 'createRequire' && once(e.callee.callee.name) &&
    e.callee.arguments.length === 1 && e.callee.arguments[0].type === 'MemberExpression' && e.callee.arguments[0].object.type === 'MetaProperty' && e.callee.arguments[0].property.name === 'url';
  const playwright = new Set();
  for (const st of ast.body ?? []) {
    if (st.type !== 'VariableDeclaration' || st.kind !== 'const') continue;
    for (const d of st.declarations) {
      if (d.id.type !== 'Identifier') continue;
      const i = d.init;
      if (required(i) || (i?.type === 'ConditionalExpression' && envRead(i.test, 'PLAYWRIGHT') && required(i.consequent) && i.alternate.type === 'Literal' && i.alternate.value === null)) playwright.add(d.id.name);
    }
  }
  /** launches says whether a call starts a program and takes obj as its options: a child_process launcher's last argument, or a Playwright browser type's launch(options). */
  const launches = (call, obj) => {
    if (call?.type !== 'CallExpression') return false;
    const i = call.arguments.indexOf(obj);
    if (i < 0) return false;
    const c = call.callee;
    let fn = null;
    if (c.type === 'Identifier' && cp.has(c.name) && cp.get(c.name) !== '*' && once(c.name)) fn = cp.get(c.name);
    else if (c.type === 'MemberExpression' && !c.computed && c.object.type === 'Identifier' && cp.get(c.object.name) === '*' && once(c.object.name)) fn = c.property.name;
    if (fn !== null) return LAUNCHERS.has(fn) && i >= 1 && i === call.arguments.length - 1;
    // P.chromium.launch({ …, env }), P the Playwright package bound as above: the browser is a program
    return i === 0 && call.arguments.length === 1 && c.type === 'MemberExpression' && !c.computed && c.property.name === 'launch' &&
      c.object.type === 'MemberExpression' && !c.object.computed && ['chromium', 'webkit', 'firefox'].includes(c.object.property.name) &&
      c.object.object.type === 'Identifier' && playwright.has(c.object.object.name) && once(c.object.object.name);
  };
  /** isEnvValue: a node is the value of env in an object written directly as a launch's options. */
  const isEnvValue = (n) => {
    const { p, k } = up(n);
    if (p?.type !== 'Property' || k !== 'value' || keyName(p) !== 'env' || p.kind !== 'init' || p.method) return false;
    const obj = parentOf.get(p)?.p;
    return obj?.type === 'ObjectExpression' && launches(parentOf.get(obj)?.p, obj);
  };
  /** handedOn says whether an object holding a copy of the environment only goes to a program as its env. */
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
