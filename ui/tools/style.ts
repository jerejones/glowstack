// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The style rules (plan 3.4, "CSS"), checked over every stylesheet and
// TypeScript file under src/:
//
//  1. No color literal outside src/styles/tokens.css. Not a hex, not
//     rgb()/hsl()/oklch()/…, not color-mix(), not a named color such as
//     "white". Name a token instead.
//  2. No font size outside the six type styles. A font size or line height
//     names a --type-… token; TypeScript sets none. The `font` shorthand is
//     refused: it resets font-feature-settings, and with them the tabular
//     numbers the page turns on.
//  3. No faded text. Text still read for information is never dimmed by
//     opacity, a filter, color-mix() or an alpha color, because the
//     review's measure.js reads a text's own color and cannot see them
//     (the mockups once had 51 such texts). So:
//       - `color` names a token whose value is opaque;
//       - `opacity` below 1, or a filter with opacity(), brightness() or
//         contrast(), carries a comment on the same line saying what it
//         dims instead: `/* not text: the house picture */`. The pointer-
//         over and pressed steps, `filter: var(--hover)` and
//         `var(--press)`, are transient and need none;
//       - a token redefined in a component's scope (`--t1: var(--step-t1)`)
//         points at another token, never a value;
//       - TypeScript sets no color, opacity or font size inline.
//
//   node tools/style.ts [path/to/ui]
//
// Run by scripts/check.sh. Also checks that the page's theme color and the
// web manifest's colors are the page background, --bg.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseColor, resolve, rootTokens, stripComments } from './tokens.ts';

export const TOKENS_FILE = 'src/styles/tokens.css';

/** CSS's named colors, which a value may not use outside tokens.css. */
const NAMED = new Set(
  ('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood ' +
    'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray ' +
    'darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
    'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue ' +
    'firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew ' +
    'hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
    'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue ' +
    'mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred ' +
    'midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
    'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple ' +
    'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue ' +
    'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white ' +
    'whitesmoke yellow yellowgreen canvas canvastext graytext highlight highlighttext buttonface buttontext linktext'
  ).split(' '),
);

/** A color written as a value: a hex or a color function. */
const COLOR_LITERAL = /(?<![\w&%-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;

/** Properties whose value is or holds a color, where a named color would be one. */
const COLOR_PROPERTY = /^(?:--.*|color|background(?:-color|-image)?|border(?:-[\w-]+)?|outline(?:-color)?|(?:box|text)-shadow|fill|stroke|stop-color|flood-color|lighting-color|caret-color|accent-color|text-decoration(?:-color)?|column-rule(?:-color)?|scrollbar-color|-webkit-text-fill-color|-webkit-text-stroke(?:-color)?|filter)$/i;

/** A mask's colors never show, only their alpha, so masks are not checked for colors. */
const MASK = /^(?:-webkit-)?mask(?:-image)?$/i;

/** A declaration in a stylesheet: its property, value and line, and the line's text, comments included. */
export interface Decl {
  prop: string;
  value: string;
  line: number;
  source: string;
}

/** declarations lists a stylesheet's declarations. Selectors and at-rule preludes are not declarations. */
export function declarations(css: string): Decl[] {
  const raw = css.split('\n');
  const text = stripComments(css);
  const out: Decl[] = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c !== ';' && c !== '{' && c !== '}' && i !== text.length) continue;
    const seg = text.slice(start, i);
    if (c !== '{') {
      const m = /^\s*([-\w]+)\s*:\s*([\s\S]*?)\s*$/.exec(seg);
      if (m?.[1] && m[2] !== undefined) {
        const lead = seg.length - seg.trimStart().length;
        const line = text.slice(0, start + lead).split('\n').length;
        const end = text.slice(0, i).split('\n').length;
        out.push({ prop: m[1].toLowerCase(), value: m[2], line, source: raw.slice(line - 1, end).join('\n') });
      }
    }
    start = i + 1;
  }
  return out;
}

const marked = (source: string) => /\/\*\s*not text:\s*\S[^*]*\*\//i.test(source);
const words = (value: string) => value.replace(/(['"])[\s\S]*?\1/g, ' ').replace(/url\([^)]*\)/gi, ' ').toLowerCase().match(/[a-z-]+/g) ?? [];

/** cssProblems checks a stylesheet other than tokens.css against the three rules. */
export function cssProblems(file: string, css: string, tokens: Map<string, string>): string[] {
  const problems: string[] = [];
  const at = (d: Decl, text: string) => problems.push(`${file}:${d.line}: ${text}`);
  for (const d of declarations(css)) {
    const v = d.value.replace(/url\((['"]?)[\s\S]*?\1\)/gi, 'url()'); // data: URLs may hold %23… for masks
    // 1. colors
    if (MASK.test(d.prop)) {
      // nothing: see MASK
    } else if (COLOR_LITERAL.test(v)) at(d, `${d.prop}: ${d.value}: a color written as a value; name a token from ${TOKENS_FILE}`);
    else if (COLOR_PROPERTY.test(d.prop)) {
      const named = words(v).find((w) => NAMED.has(w));
      if (named) at(d, `${d.prop}: ${d.value}: "${named}" is a color written as a value; name a token from ${TOKENS_FILE}`);
    }
    // 2. font sizes
    if (d.prop === 'font') at(d, `font: ${d.value}: the shorthand resets the tabular numbers; use a type style's class, or font-size and line-height from --type-… (${TOKENS_FILE})`);
    if (d.prop === 'font-size' && !/^(?:inherit|100%|var\(--type-[\w]+-size\))$/.test(d.value)) {
      at(d, `font-size: ${d.value}: type comes only from the six styles; use var(--type-…-size) (${TOKENS_FILE})`);
    }
    if (d.prop === 'line-height' && !/^(?:inherit|normal|0|1|var\(--type-[\w]+-line\))$/.test(d.value)) {
      at(d, `line-height: ${d.value}: type comes only from the six styles; use var(--type-…-line) (${TOKENS_FILE})`);
    }
    // 3. faded text
    if (d.prop === 'color' || d.prop === '-webkit-text-fill-color') {
      const ref = /^var\((--[\w-]+)\)$/.exec(d.value)?.[1];
      if (ref) {
        const value = tokens.has(ref) ? resolve(tokens, `var(${ref})`) : null;
        const c = value === null ? null : parseColor(value);
        if (!c) at(d, `${d.prop}: ${d.value}: text color must name a color token from ${TOKENS_FILE}`);
        else if (c.a < 1 && !marked(d.source)) at(d, `${d.prop}: ${d.value}: ${ref} has alpha, which fades text; use an opaque token`);
      } else if (!['inherit', 'currentcolor'].includes(d.value.toLowerCase())) {
        if (!marked(d.source)) at(d, `${d.prop}: ${d.value}: text color must name a token (or inherit)`);
      }
    }
    if (d.prop === 'opacity' && !/^(1|1\.0*|100%)$/.test(d.value) && !marked(d.source)) {
      at(d, `opacity: ${d.value}: fades whatever text is inside; if it dims no text read for information, say what it dims in a /* not text: … */ comment on the line`);
    }
    if (d.prop === 'filter' && /\b(?:opacity|brightness|contrast)\(/i.test(d.value) && !marked(d.source)) {
      at(d, `filter: ${d.value}: dims text inside; use var(--hover) or var(--press), or say what it dims in a /* not text: … */ comment on the line`);
    }
    if (d.prop.startsWith('--') && tokens.has(d.prop) && !/^var\(--[\w-]+\)$/.test(d.value)) {
      at(d, `${d.prop}: ${d.value}: a token is redefined only as another token (var(--…)), so its value stays in ${TOKENS_FILE}`);
    }
  }
  return problems;
}

/** Style properties TypeScript may not set inline: they belong in a stylesheet, with a token. */
const INLINE = /^(?:color|background(?:Color)?|border(?:Color)?|outline(?:Color)?|fill|stroke|stopColor|opacity|filter|fontSize|lineHeight|font)$/;
const INLINE_CSS = /^(?:color|background(?:-color)?|border(?:-color)?|outline(?:-color)?|fill|stroke|stop-color|opacity|filter|font-size|line-height|font)$/;

/** tsProblems checks a TypeScript file: no color literal, and no inline color, opacity, filter or font size. */
export function tsProblems(file: string, source: string): string[] {
  const problems: string[] = [];
  const code = source.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:])\/\/.*$/gm, '$1');
  const lineOf = (index: number) => code.slice(0, index).split('\n').length;
  const at = (index: number, text: string) => problems.push(`${file}:${lineOf(index)}: ${text}`);
  for (const m of code.matchAll(/(['"`])((?:\\.|(?!\1)[^\n])*)\1/g)) {
    if (m[2] !== undefined && COLOR_LITERAL.test(m[2])) at(m.index, `"${m[2]}": a color written as a value; name a token from ${TOKENS_FILE} in a stylesheet`);
  }
  // style={{ … }} in JSX
  for (const m of code.matchAll(/\bstyle=\{\{([\s\S]*?)\}\}/g)) {
    for (const k of (m[1] ?? '').matchAll(/(?:^|[,{\s])['"]?([\w-]+)['"]?\s*:/g)) {
      if (k[1] && (INLINE.test(k[1]) || INLINE_CSS.test(k[1]))) at(m.index, `style={{ ${k[1]} }}: set it in a stylesheet with a token, not inline`);
    }
  }
  // el.style.color = …, el.style.setProperty('opacity', …)
  for (const m of code.matchAll(/\.style\.(\w+)\s*=(?!=)/g)) {
    if (m[1] && INLINE.test(m[1])) at(m.index, `style.${m[1]}: set it in a stylesheet with a token, not inline`);
  }
  for (const m of code.matchAll(/\.setProperty\(\s*['"]([\w-]+)['"]/g)) {
    if (m[1] && INLINE_CSS.test(m[1])) at(m.index, `setProperty('${m[1]}'): set it in a stylesheet with a token, not inline`);
  }
  // SVG and HTML attributes in JSX
  for (const m of code.matchAll(/\b(fill|stroke|stopColor|color|opacity|fillOpacity|strokeOpacity|fontSize)=\{?["']([^"']+)["']/g)) {
    if (m[1] && m[2] !== undefined && !/^(none|currentColor|url\(#[^)]*\))$/.test(m[2])) {
      at(m.index, `${m[1]}="${m[2]}": set colors, opacity and sizes in a stylesheet with a token`);
    }
  }
  return problems;
}

/** pageProblems checks that the page's theme color and the manifest's colors are --bg. */
export function pageProblems(html: string, manifest: string | null, tokens: Map<string, string>): string[] {
  const bg = tokens.get('--bg');
  const problems: string[] = [];
  const theme = /<meta\s+name="theme-color"\s+content="([^"]+)"/.exec(html)?.[1];
  if (theme !== undefined && theme !== bg) problems.push(`index.html: theme-color ${theme} is not --bg (${bg})`);
  if (/\sstyle=|<style\b/i.test(html)) problems.push('index.html: no inline style; style the page from src/styles');
  if (manifest !== null) {
    const m = JSON.parse(manifest) as { background_color?: string; theme_color?: string };
    for (const k of ['background_color', 'theme_color'] as const) {
      if (m[k] !== bg) problems.push(`public/manifest.webmanifest: ${k} ${m[k]} is not --bg (${bg})`);
    }
  }
  return problems;
}

function main(ui: string): number {
  const tokens = rootTokens(readFileSync(join(ui, TOKENS_FILE), 'utf8'));
  const files = readdirSync(join(ui, 'src'), { recursive: true })
    .map((f) => 'src/' + f.replaceAll('\\', '/'))
    .filter((f) => /\.(css|ts|tsx)$/.test(f) && !/\.test\.ts$/.test(f) && f !== TOKENS_FILE)
    .sort();
  const problems: string[] = [];
  for (const f of files) {
    const text = readFileSync(join(ui, f), 'utf8');
    problems.push(...(f.endsWith('.css') ? cssProblems(f, text, tokens) : tsProblems(f, text)));
  }
  let manifest: string | null = null;
  try {
    manifest = readFileSync(join(ui, 'public/manifest.webmanifest'), 'utf8');
  } catch {
    // no manifest yet
  }
  problems.push(...pageProblems(readFileSync(join(ui, 'index.html'), 'utf8'), manifest, tokens));
  if (problems.length) {
    console.error('style rules:\n  ' + problems.join('\n  '));
    return 1;
  }
  console.log(`style rules: ${files.length} files name tokens for every color and font size, and fade no text`);
  return 0;
}

if (import.meta.main) {
  process.exitCode = main(process.argv[2] ?? join(import.meta.dirname, '..'));
}
