// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Reading src/styles/tokens.css: its tokens, their colors resolved, and
// WCAG contrast between them. Used by the style rules (style.ts) and the
// token tests (tokens.test.ts).
import { parseColor, type RGBA } from '../src/styles/color.ts';
import { readCss } from './css.ts';

export { contrast, luminance, over, parseColor, type RGBA } from '../src/styles/color.ts';

/**
 * rootTokens reads the custom properties of the first `:root { … }` block
 * that is not inside an at-rule: the tokens as the page starts. It reads
 * css.ts's tree, and throws on a sheet that tree cannot read.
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

