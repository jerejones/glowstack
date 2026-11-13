// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one reader of the repo's CSS source. Every rule and test that reads a
// stylesheet (tools/style.ts's rules() and declarations(), the grammar
// check, the kit's contracts, the token tests, and the end-to-end
// selector's CSS-module digest) reads the tree this file makes, so no two
// of them can disagree about where a string, a rule or a declaration ends.
//
// The grammar it reads is a strict part of CSS. Accepted:
//
//   - comments; strings in ' or " (closed on their line; anything inside);
//     an unquoted url(…) (anything but a quote, a parenthesis, a backslash
//     or inner space);
//   - ( ) and [ ] in pairs, with no {, } or ; inside them (outside a string
//     or an unquoted url);
//   - blocks ({ … }) with a prelude (a selector or an at-rule), in pairs;
//   - statements, ended by ; or by the } of their block.
//
// Anything else is a problem, and parsing stops there: an escape (\), a
// string or comment left open, a bracket or brace unmatched, a brace or ;
// inside parentheses. Readers do not read past a problem: rules() and the
// others throw on a sheet with one, so a stylesheet they cannot read is a
// failure, never a part silently skipped.
//
// A stylesheet brings in another file only in the forms the end-to-end
// selector follows (ui/e2e/select/css.mjs), so a change to the file it
// brings in is seen:
//
//   - @import "x.css" or @import url(x.css);
//   - @value a from "x.css";
//   - composes: a from "x.css" (compose-with too);
//   - url(…) as @font-face's src (a font the page fetches, recorded so).
//
// Every other form that can bring in a file is a problem here, with why,
// and is not used in this project: ICSS's :import("x.css") and :export
// blocks, and url(), image-set() and the like naming a file in any other
// declaration (Vite inlines a small asset into the CSS, so no page ever
// fetches it). A data: URL, a #fragment, an image-set() or cross-fade()
// of gradients, and a string that only spells a function bring in
// nothing and are allowed (FILE_FUNCTIONS says how each is read).
//
// It does not know what a property means; the readers built on it do.

/** A declaration: name: value, inside a block. name as written (a custom property's case is its own). */
export interface CssDecl {
  kind: 'decl';
  name: string;
  value: string;
  /** Where the statement starts in the text, and its first and last lines (1-based; the last is its ; or }). */
  at: number;
  line: number;
  endLine: number;
}

/** A statement that is not a declaration: an at-rule with no block (@import …;), or anything else. */
export interface CssStatement {
  kind: 'statement';
  text: string;
  at: number;
  line: number;
  endLine: number;
}

/** A block: its prelude (a selector list, or an at-rule's name and condition), whitespace collapsed, and what is inside. */
export interface CssBlock {
  kind: 'block';
  prelude: string;
  at: number;
  line: number;
  items: CssItem[];
}

export type CssItem = CssDecl | CssStatement | CssBlock;

export interface CssProblem {
  at: number;
  line: number;
  text: string;
}

export interface Sheet {
  items: CssItem[];
  /** What is outside the grammar above. The tree holds what was read before the first. */
  problems: CssProblem[];
}

const DECL = /^(--[\w-]+|-?[a-zA-Z][\w-]*)\s*:([\s\S]*)$/;

/** parseCss reads a stylesheet into its tree (see the top of this file). */
export function parseCss(css: string): Sheet {
  const starts = [0];
  for (let i = 0; i < css.length; i++) if (css.charCodeAt(i) === 10) starts.push(i + 1);
  const lineOf = (pos: number) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const problems: CssProblem[] = [];
  const top: CssItem[] = [];
  const stack: { items: CssItem[] }[] = [{ items: top }];
  const parens: string[] = [];
  let seg = '';
  let segAt = -1;
  const fail = (at: number, text: string): Sheet => {
    problems.push({ at, line: lineOf(at), text });
    return { items: top, problems };
  };
  const add = (ch: string, i: number) => {
    if (segAt < 0 && /\S/.test(ch)) segAt = i;
    seg += ch;
  };
  // where the statement end() reads began, for a problem it finds
  let segStart = 0;
  const end = (i: number): string | undefined => {
    const text = seg.trim();
    const at = segAt;
    segStart = at < 0 ? i : at;
    seg = '';
    segAt = -1;
    if (!text) return;
    const items = stack.at(-1)!.items;
    const m = stack.length > 1 ? DECL.exec(text) : null;
    if (m) {
      const font = m[1]!.toLowerCase() === 'src' && /^@font-face$/i.test((stack.at(-1) as CssBlock).prelude);
      const brings = !font && bringsIn(m[2]!);
      if (brings) return brings;
    }
    if (m) items.push({ kind: 'decl', name: m[1]!, value: m[2]!.trim(), at, line: lineOf(at), endLine: lineOf(i) });
    else items.push({ kind: 'statement', text, at, line: lineOf(at), endLine: lineOf(i) });
  };
  for (let i = 0; i < css.length; i++) {
    const c = css[i]!;
    if (c === '/' && css[i + 1] === '*') {
      const j = css.indexOf('*/', i + 2);
      if (j < 0) return fail(i, 'a comment left open');
      seg += ' ';
      i = j + 1;
      continue;
    }
    if (c === '\\') return fail(i, 'an escape (\\) is outside the accepted grammar');
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c && css[j] !== '\n' && css[j] !== '\\') j++;
      if (css[j] === '\\') return fail(j, 'an escape (\\) is outside the accepted grammar');
      if (css[j] !== c) return fail(i, 'a string left open');
      add(css.slice(i, j + 1), i);
      i = j;
      continue;
    }
    if (c === '(' && /(?:^|[^\w-])url$/i.test(css.slice(Math.max(0, i - 4), i))) {
      let j = i + 1;
      while (j < css.length && /\s/.test(css[j]!)) j++;
      if (css[j] !== '"' && css[j] !== "'") {
        // an unquoted url: one token, up to its )
        let k = j;
        while (k < css.length && css[k] !== ')' && !/[\s"'(\\]/.test(css[k]!)) k++;
        while (k < css.length && /\s/.test(css[k]!)) k++;
        if (css[k] !== ')') return fail(i, 'an unquoted url( ) holding a quote, a parenthesis, a backslash or a space, or left open');
        add(css.slice(i, k + 1), i);
        i = k;
        continue;
      }
    }
    if (c === '(' || c === '[') { parens.push(c === '(' ? ')' : ']'); add(c, i); continue; }
    if (c === ')' || c === ']') {
      if (parens.pop() !== c) return fail(i, `a ${c} with nothing open to close`);
      add(c, i);
      continue;
    }
    if ((c === '{' || c === '}' || c === ';') && parens.length) return fail(i, `a ${c} inside parentheses or brackets`);
    if (c === '{') {
      const prelude = seg.trim().replace(/\s+/g, ' ');
      const at = segAt < 0 ? i : segAt;
      if (/^:(?:import|export)\b/i.test(prelude)) return fail(at, `${prelude.slice(0, 40)}: ICSS's :import and :export bring in or hand out names by a form the selector does not follow, and nothing here uses them; use composes: … from "…" or @value … from "…"`);
      seg = '';
      segAt = -1;
      const block: CssBlock = { kind: 'block', prelude, at, line: lineOf(at), items: [] };
      stack.at(-1)!.items.push(block);
      stack.push(block);
      continue;
    }
    if (c === ';') { const p = end(i); if (p) return fail(segStart, p); continue; }
    if (c === '}') {
      if (stack.length === 1) return fail(i, 'a } with no {');
      const p = end(i);
      if (p) return fail(segStart, p);
      stack.pop();
      continue;
    }
    add(c, i);
  }
  if (parens.length) return fail(css.length, `a ${parens.at(-1) === ')' ? '(' : '['} left open`);
  if (stack.length > 1) return fail(css.length, 'a { left open');
  const p = end(css.length);
  if (p) return fail(segStart, p);
  return { items: top, problems };
}

/**
 * The functions that can name a file in a declaration's value: url() and
 * src() by their argument, quoted or not; image(), image-set() and
 * cross-fade() by a string directly among their arguments (a string there
 * is a URL). A url() nested in any of them is read as a url(). A gradient
 * brings in nothing, so an image-set() or cross-fade() of gradients is
 * allowed; so is text that only spells a function, in a string elsewhere
 * (content: "url(x.svg)").
 */
const FILE_FUNCTIONS = new Set(['url', 'src', 'image', 'image-set', '-webkit-image-set', 'cross-fade']);
const NAMES_NOTHING = /^(?:data:|#)/i;

/** bringsIn says why a declaration's value may bring in a file, or nothing when it cannot (see the top of this file). */
function bringsIn(value: string): string | undefined {
  const why = (name: string) => `${name}(…) brings in a file the selector does not follow (Vite may inline it, and no page then fetches it), and nothing here uses one outside @font-face's src; draw it in markup, or ask for a followed form`;
  // The function each open parenthesis belongs to ('' for none), read outside strings: the grammar has no escapes.
  const open: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (c === '"' || c === "'") {
      const j = value.indexOf(c, i + 1);
      const text = value.slice(i + 1, j < 0 ? value.length : j);
      const fn = open.at(-1);
      if (fn && FILE_FUNCTIONS.has(fn) && !NAMES_NOTHING.test(text)) return why(fn);
      i = j < 0 ? value.length : j;
      continue;
    }
    if (c === '(') {
      const name = (/(-?[A-Za-z][\w-]*)$/.exec(value.slice(0, i))?.[1] ?? '').toLowerCase();
      if (name === 'url' || name === 'src') {
        const rest = value.slice(i + 1);
        const arg = rest.trimStart();
        if (arg[0] !== '"' && arg[0] !== "'") {
          const text = arg.slice(0, Math.max(0, arg.indexOf(')'))).trim();
          if (!NAMES_NOTHING.test(text)) return why(name);
        }
      }
      open.push(name);
      continue;
    }
    if (c === ')') open.pop();
  }
  return undefined;
}

/** readCss is parseCss's tree, or a throw naming the first problem: for a reader that must not read part of a sheet. */
export function readCss(css: string, file = 'a stylesheet'): CssItem[] {
  const s = parseCss(css);
  const p = s.problems[0];
  if (p) throw new Error(`${file}:${p.line}: ${p.text}`);
  return s.items;
}

/** walk visits every item of a tree, each with the preludes of the blocks around it (outermost first). */
export function walk(items: readonly CssItem[], visit: (item: CssItem, within: readonly string[]) => void, within: readonly string[] = []): void {
  for (const it of items) {
    visit(it, within);
    if (it.kind === 'block') walk(it.items, visit, [...within, it.prelude]);
  }
}
