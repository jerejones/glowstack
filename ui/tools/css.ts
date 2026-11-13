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
  const end = (i: number) => {
    const text = seg.trim();
    const at = segAt;
    seg = '';
    segAt = -1;
    if (!text) return;
    const items = stack.at(-1)!.items;
    const m = stack.length > 1 ? DECL.exec(text) : null;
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
      seg = '';
      segAt = -1;
      const block: CssBlock = { kind: 'block', prelude, at, line: lineOf(at), items: [] };
      stack.at(-1)!.items.push(block);
      stack.push(block);
      continue;
    }
    if (c === ';') { end(i); continue; }
    if (c === '}') {
      if (stack.length === 1) return fail(i, 'a } with no {');
      end(i);
      stack.pop();
      continue;
    }
    add(c, i);
  }
  if (parens.length) return fail(css.length, `a ${parens.at(-1) === ')' ? '(' : '['} left open`);
  if (stack.length > 1) return fail(css.length, 'a { left open');
  end(css.length);
  return { items: top, problems };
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
