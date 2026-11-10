// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Reading src/styles/tokens.css: its tokens, their colors resolved, and
// WCAG contrast between them. Used by the style rules (style.ts) and the
// token tests (tokens.test.ts).
import { parseColor, type RGBA } from '../src/styles/color.ts';

export { contrast, luminance, over, parseColor, type RGBA } from '../src/styles/color.ts';

/** stripComments blanks out CSS comments, keeping every newline so line numbers hold. */
export function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
}

/**
 * rootTokens reads the custom properties of the first `:root { … }` block
 * that is not inside an at-rule: the tokens as the page starts.
 */
export function rootTokens(css: string): Map<string, string> {
  const text = stripComments(css);
  const tokens = new Map<string, string>();
  let depth = 0;
  let from = 0; // where the current selector starts
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '{') {
      if (depth === 0 && text.slice(from, i).trim() === ':root') {
        const body = text.slice(i + 1, text.indexOf('}', i));
        for (const decl of body.split(';')) {
          const m = /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(decl);
          if (m?.[1] && m[2]) tokens.set(m[1], m[2]);
        }
        return tokens;
      }
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0) from = i + 1;
    } else if (c === ';' && depth === 0) {
      from = i + 1;
    }
  }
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

