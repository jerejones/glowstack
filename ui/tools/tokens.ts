// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Reading src/styles/tokens.css: its tokens, their colors resolved, and
// WCAG contrast between them. Used by the token tests (tokens.test.ts) and
// the overlay colors' (src/workshop/views/colors.test.ts).
import { parseColor, type RGBA } from '../src/styles/color.ts';

export { contrast, luminance, over, parseColor, type RGBA } from '../src/styles/color.ts';

export type CssItem = { kind: 'decl'; name: string; value: string } | { kind: 'statement'; text: string } | { kind: 'block'; prelude: string; items: CssItem[] };

/**
 * readCss reads a stylesheet as nested blocks, declarations and statements:
 * enough for tokens.css and fonts.css, which hold no braces or semicolons
 * in strings. It throws on unbalanced braces.
 */
export function readCss(css: string): CssItem[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  let i = 0;
  const read = (depth: number): CssItem[] => {
    const items: CssItem[] = [];
    let buf = '';
    while (i < src.length) {
      const c = src[i++]!;
      if (c === '{') {
        items.push({ kind: 'block', prelude: buf.trim().replace(/\s+/g, ' '), items: read(depth + 1) });
        buf = '';
      } else if (c === ';' || c === '}') {
        const text = buf.trim();
        buf = '';
        const m = /^(-?-?[\w-]+)\s*:\s*([\s\S]*)$/.exec(text);
        if (text) items.push(m ? { kind: 'decl', name: m[1]!, value: m[2]!.trim() } : { kind: 'statement', text });
        if (c === '}') {
          if (depth === 0) throw new Error('readCss: a } with no block open');
          return items;
        }
      } else buf += c;
    }
    if (depth > 0) throw new Error('readCss: a block left open');
    if (buf.trim()) items.push({ kind: 'statement', text: buf.trim() });
    return items;
  };
  return read(0);
}

/**
 * rootTokens reads the custom properties of the first `:root { … }` block
 * that is not inside an at-rule: the tokens as the page starts.
 */
export function rootTokens(css: string): Map<string, string> {
  const tokens = new Map<string, string>();
  const root = readCss(css).find((it) => it.kind === 'block' && it.prelude === ':root');
  if (root?.kind === 'block') for (const d of root.items) if (d.kind === 'decl' && d.name.startsWith('--') && d.value) tokens.set(d.name, d.value);
  return tokens;
}

/** resolve follows var(--x) through the tokens to a value with no var() left at its top. */
export function resolve(tokens: Map<string, string>, value: string, seen = new Set<string>()): string | null {
  const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*([\s\S]+))?\)$/.exec(value.trim());
  if (!m?.[1]) return value.trim();
  if (seen.has(m[1])) return null;
  seen.add(m[1]);
  const next = tokens.get(m[1]) ?? m[2];
  return next === undefined ? null : resolve(tokens, next, seen);
}

/** tokenColor resolves a token to a color, or null if it is not one. */
export function tokenColor(tokens: Map<string, string>, name: string): RGBA | null {
  const v = resolve(tokens, `var(${name})`);
  return v === null ? null : parseColor(v);
}

