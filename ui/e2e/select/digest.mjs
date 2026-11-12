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
//   env:NAME        an environment variable's value
//   tool:NAME       node, chrome, playwright: the version; webkit: whether
//                   and which is installed
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';
import { ROOT, functions, langOf } from './frontend.mjs';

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
 * unscoped lists a CSS module's rules that need none of its own classes:
 * a style rule whose selector has, in some branch of its comma list, no
 * class outside a :global() or other parenthesis (a nested rule counts its
 * parent's, unless it names & only in parentheses), and every at-rule but
 * the ones that only wrap rules (@media, @supports, @container, @layer)
 * and @keyframes, whose names a CSS module makes its own.
 */
export function unscoped(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const out = [];
  const local = (sel) => /\.-?[_a-zA-Z]/.test(stripParens(sel));
  // scope: whether the enclosing rule is scoped (true), unscoped (false), or none (null)
  const block = (i, scope) => {
    let head = '';
    while (i < text.length) {
      const ch = text[i];
      if (ch === '"' || ch === "'") {
        const j = text.indexOf(ch, i + 1);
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
      if (ch === '}') return i + 1;
      if (ch === '{') {
        const h = head.trim();
        head = '';
        if (h.startsWith('@')) {
          const name = /^@([\w-]+)/.exec(h)?.[1] ?? '';
          if (/^(-\w+-)?keyframes$/.test(name)) { i = skip(i + 1); continue; }
          if (!['media', 'supports', 'container', 'layer'].includes(name)) { out.push(h); i = skip(i + 1); continue; }
          i = block(i + 1, scope);
          continue;
        }
        const branches = splitTop(h);
        const scoped = branches.every((b) => {
          if (local(b)) return true;
          if (scope === null) return false;
          // nested: scoped through its parent unless & appears only inside parentheses
          const bare = stripParens(b);
          return scope && (bare.includes('&') || !b.includes('&'));
        });
        if (!scoped) out.push(h);
        i = block(i + 1, scoped);
        continue;
      }
      head += ch;
      i++;
    }
    return i;
  };
  const skip = (i) => {
    for (let depth = 1; i < text.length && depth; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth--;
    }
    return i;
  };
  block(0, null);
  return out;
}

/** stripParens drops every parenthesized part of a selector (:global(…), :not(…), :is(…), [attr]). */
function stripParens(sel) {
  let out = '';
  let depth = 0;
  for (const ch of sel) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (!depth) out += ch;
  }
  return out;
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
 * The environment variables a script reads, by name; '*' when it reads one
 * by a name not written out. process.env handed whole to a program it
 * starts is not a read: that program's own reads count (its own trace, a
 * Go program's goEnvNames, a shell script's shEnvNames).
 */
export function jsEnvNames(text) {
  const out = new Set();
  for (const m of text.matchAll(/\bprocess\.env(?:\.([A-Za-z_$][\w$]*)|\[\s*(['"`])([^'"`]+)\2\s*\]|(\s*\[))?/g)) {
    if (m[1]) out.add(m[1]);
    else if (m[3]) out.add(m[3]);
    else if (m[4]) out.add('*');
  }
  for (const m of text.matchAll(/\{([^{}]*)\}\s*=\s*process\.env\b/g)) {
    for (const part of m[1].split(',')) {
      const name = /^\s*([A-Za-z_$][\w$]*)/.exec(part)?.[1];
      if (name) out.add(name);
    }
  }
  return [...out];
}

/** The environment variables a shell script names ($NAME, ${NAME…}), upper case only: its own variables are lower case. */
export function shEnvNames(text) {
  return [...new Set([...text.matchAll(/\$\{?([A-Z_][A-Z0-9_]*)/g)].map((m) => m[1]))];
}

/** The environment variables the run itself sets, which each say nothing about a result. */
export const RUN_ENV = new Set(['GLOWSTACK_E2E_TRACE', 'GLOWSTACK_E2E_FILE', 'GLOWSTACK_BIN', 'GLOWCTL_BIN', 'NODE_TEST_CONTEXT', 'NODE_OPTIONS']);

/** envDigest is a variable's value, or "unset"; '*' digests every variable the project names (GLOWSTACK_, SWEEP_, PLANTS_). */
export function envDigest(name, env = process.env) {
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
  if (kind === 'tool') return toolDigest(name, env);
  throw new Error('no kind of input ' + input);
}
