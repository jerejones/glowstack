// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The selector's reading of the app's stylesheets, from the one CSS reader
// the repo has (ui/tools/css.ts, which select:code holds too): which of a
// CSS module's rules need none of its own classes (unscoped), and which
// files a stylesheet brings in (cssDeps), which the bundle's graph does not
// show: Vite inlines what a stylesheet composes or imports.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parseCss } from '../../tools/css.ts';

const ROOT = resolve(import.meta.dirname, '../../..');
const sha = (x) => createHash('sha256').update(x).digest('hex').slice(0, 20);

/**
 * read reads a stylesheet once for both questions below. A stylesheet
 * brings in a file only as one of these forms; each names the file as a
 * string (or, for @import, an unquoted url):
 *
 *   @import "x.css" …;  @import url(x.css) …;
 *   @value a, b from "x.css";
 *   composes: a b from "x.css";  (compose-with too)
 *
 * composes of the module's own classes, or `from global`, brings in
 * nothing. The other forms that can bring in a file (ICSS's :import and
 * :export, url() and image-set() naming a file outside @font-face's src) are outside
 * css.ts's grammar, so a sheet holding one is one it cannot read (below).
 * Any other way of writing composes, @import or @value (a name
 * not in quotes, an @value alias, a from that is not the last word, a
 * from with no space before its string) is unreadable, and so is a sheet
 * css.ts cannot read: then what it brings in is not known (unfollowed),
 * and it is followed no further: the closure is the whole app.
 */
function read(css) {
  const sheet = parseCss(css);
  const unscoped = sheet.problems.map((p) => `(unreadable: ${p.text})`);
  const deps = [];
  // a sheet css.ts cannot read may bring in anything; so may a form of bringing in not read
  if (unscoped.length) return { unscoped, deps, unfollowed: true };
  let unfollowed = false;
  const unread = (what) => { unscoped.push(`(unreadable: ${what})`); unfollowed = true; };
  const quoted = (s) => /^(['"])([^'"]*)\1$/.exec(s.trim())?.[2] ?? null;
  // scope: whether the enclosing rule is scoped (true), unscoped (false), or none (null)
  const visit = (items, scope) => {
    for (const it of items) {
      if (it.kind === 'statement') {
        if (!it.text.startsWith('@')) { unscoped.push(`(unreadable: "${it.text.slice(0, 40)}" is not a rule or a declaration)`); continue; }
        unscoped.push(it.text); // an at-rule with no block applies to the whole page (@import, @value, @layer x;)
        const name = /^@([\w-]+)/.exec(it.text)?.[1]?.toLowerCase();
        if (name === 'import') {
          const m = /^@import\s+(?:url\(\s*(?:(['"])([^'"]*)\1|([^\s'"()]+))\s*\)|(['"])([^'"]*)\4)/i.exec(it.text);
          const f = m && (m[2] ?? m[3] ?? m[5]);
          if (f === null || f === undefined) unread('an @import not of a string or url()'); else deps.push(f);
        } else if (name === 'value' && /\bfrom\b/i.test(it.text)) {
          const f = quoted(/\bfrom\s+(.*)$/is.exec(it.text)?.[1] ?? '');
          if (f === null) unread('an @value … from not of a string'); else deps.push(f);
        }
        continue;
      }
      if (it.kind === 'decl') {
        if (!/^compose(s|-with)$/i.test(it.name)) continue;
        if (/^[\w-]+(\s+[\w-]+)*$/.test(it.value) && !/\bfrom\b/i.test(it.value)) continue; // its own classes
        const m = /^([\w-]+(?:\s+[\w-]+)*)\s+from\s+(.*)$/is.exec(it.value);
        if (!m) { unread(`composes: ${it.value}`); continue; }
        if (m[2].trim() === 'global') continue;
        const f = quoted(m[2]);
        if (f === null) unread(`composes … from ${m[2]}`); else deps.push(f);
        continue;
      }
      const h = it.prelude;
      if (h.startsWith('@')) {
        const name = /^@([\w-]+)/.exec(h)?.[1] ?? '';
        if (/^(-\w+-)?keyframes$/.test(name) && /^@[\w-]+\s+-?[_a-zA-Z][\w-]*$/.test(h)) continue; // its own name: scoped
        if (!['media', 'supports', 'container', 'layer'].includes(name)) { unscoped.push(h); visit(it.items, false); continue; }
        visit(it.items, scope);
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
      if (!scoped) unscoped.push(h);
      visit(it.items, scoped);
    }
  };
  visit(sheet.items, null);
  return { unscoped, deps, unfollowed };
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
 *     own (one written :global(…) is not); so every at-rule with no block
 *     (@import, @value);
 *   - anything outside the grammar: what css.ts cannot read, a selector
 *     with an escape, a namespace, a character it does not know. Unknown
 *     syntax widens what is taken, never narrows it.
 */
export function unscoped(css) {
  return read(css).unscoped;
}

/** cssDeps lists the files a stylesheet names as brought in, as written (read above); null when it may bring in one not read. */
export function cssDeps(css) {
  const r = read(css);
  return r.unfollowed ? null : r.deps;
}

/**
 * closure lists every file a stylesheet at path (repo-relative) brings in,
 * and what they bring in, repo-relative; null when one is not a ./ or ../
 * path to a file in the repo (a package's, a URL, one not there): then
 * nothing narrower than the whole app can be said.
 */
export function cssClosure(path, root = ROOT) {
  const out = [];
  const seen = new Set([path]);
  const todo = [path];
  while (todo.length) {
    const p = todo.pop();
    let text;
    try { text = readFileSync(join(root, p), 'utf8'); } catch { return null; }
    const deps = cssDeps(text);
    if (deps === null) return null;
    for (const d of deps) {
      if (!/^\.\.?\//.test(d)) return null;
      const abs = resolve(dirname(join(root, p)), d);
      const r = relative(root, abs);
      if (r.startsWith('..') || !existsSync(abs) || !statSync(abs).isFile()) return null;
      const rel = r.split(sep).join('/');
      if (seen.has(rel)) continue;
      seen.add(rel);
      out.push(rel);
      todo.push(rel);
    }
  }
  return out.sort();
}

/**
 * cssDigest is a CSS module's "scoped" digest, when every rule needs one of
 * its classes and it brings in no file; else its whole one, with every file
 * it brings in (cssClosure); one that cannot be followed gives a digest no
 * later run matches.
 */
export function cssDigest(path, root = ROOT) {
  const abs = join(root, path);
  if (!existsSync(abs)) return 'absent';
  const text = readFileSync(abs, 'utf8');
  const r = read(text);
  if (!r.unscoped.length && !r.deps.length) return 'scoped';
  if (!r.deps.length && !r.unfollowed) return 'whole:' + sha(text);
  const deps = cssClosure(path, root);
  if (deps === null) return 'unreadable:brings in a file not followed:' + process.pid + ':' + performance.now();
  const h = createHash('sha256').update(text);
  for (const d of deps) h.update('\0' + d + '\0' + readFileSync(join(root, d)));
  return 'whole:' + h.digest('hex').slice(0, 20);
}

/** close is where the bracket opened at i closes (strings skipped), or -1. */
function close(sel, i) {
  const stack = [];
  for (let j = i; j < sel.length; j++) {
    const ch = sel[j];
    if (ch === '"' || ch === "'") { j = sel.indexOf(ch, j + 1); if (j < 0) return -1; continue; }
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
