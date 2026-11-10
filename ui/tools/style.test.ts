// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The style rules, each tried with a planted fault and with what passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FONTS_FILE, cssProblems, declarations, pageProblems, tsProblems } from './style.ts';

const tokens = new Map([
  ['--bg', '#0a0908'],
  ['--t1', '#f4eee6'],
  ['--t2', '#b5ab9e'],
  ['--t3', '#968d82'],
  ['--step-t1', '#b5ab9e'],
  ['--dis-text', '#968d82'],
  ['--line2', 'rgba(255, 236, 214, 0.16)'],
  ['--s3', '#27231f'],
  ['--type-b-line', '1.25rem'],
  ['--line', 'rgba(255, 236, 214, 0.09)'],
  ['--edge', '#787168'],
  ['--type-b-size', '0.9375rem'],
]);

const css = (body: string) => cssProblems('a.module.css', `.a {\n  ${body}\n}\n`, tokens);
const fails = (body: string, why: RegExp) => {
  const p = css(body);
  assert.equal(p.length, 1, `${body}: ${p.join('; ') || 'passed'}`);
  assert.match(p[0] ?? '', why, body);
};
const passes = (body: string) => assert.deepEqual(css(body), [], body);

test('declarations finds each, with its line, and not selectors', () => {
  const d = declarations(`.a:hover,\n.b { color: var(--t1); /* x: y */\n  border: 1px solid\n    var(--edge) }\n@media (min-width: 900px) { .c { gap: 4px } }`);
  assert.deepEqual(d.map((x) => [x.prop, x.value, x.line]), [
    ['color', 'var(--t1)', 2],
    ['border', '1px solid\n    var(--edge)', 3],
    ['gap', '4px', 5],
  ]);
});

test('rule 1: no color literal outside tokens.css', () => {
  for (const v of ['#fff', '#FFF1DC', '#0a090880', 'rgb(1, 2, 3)', 'rgba(1,2,3,.5)', 'hsl(10 20% 30%)', 'oklch(0.7 0.1 30)', 'color-mix(in srgb, var(--t1), transparent)']) {
    fails(`background: ${v};`, /color written as a value/);
  }
  fails('border: 1px solid white;', /"white" is a color/);
  fails('box-shadow: 0 0 4px black;', /"black"/);
  fails('--glow: linear-gradient(red, var(--t1));', /"red"/);
  passes('background: var(--edge);');
  passes('border: 1px solid var(--edge);');
  passes('background: transparent;');
  passes('grid-template-areas: "tan red";'); // not a color property, and quoted
  passes('font-family: var(--text);');
  passes('mask-image: linear-gradient(to right, #000 80%, transparent);'); // a mask shows no color
});

test('rule 2: no font size outside the six styles', () => {
  for (const v of ['font-size: 14px;', 'font-size: 0.9rem;', 'font-size: larger;', 'line-height: 20px;', 'line-height: 1.4;']) {
    fails(v, /six styles/);
  }
  fails('font: 600 16px/22px var(--text);', /shorthand/);
  fails('font: inherit;', /shorthand/);
  passes('font-size: var(--type-b-size);');
  passes('line-height: var(--type-b-line);');
  passes('font-size: inherit;');
  passes('line-height: 1;');
  passes('font-weight: var(--weight-semibold);');
});

test('rule 3: no faded text', () => {
  // the 51 faded texts of the old mockups were all this: a wrapper at partial opacity
  fails('opacity: 0.38;', /opacity: 0.38: fades/);
  fails('opacity: .5;', /fades/);
  fails('filter: opacity(0.5);', /dims text/);
  fails('filter: brightness(0.6);', /dims text/);
  fails('color: var(--line);', /has alpha/); // an alpha token as text
  fails('color: transparent;', /must name a token/);
  fails('color: var(--nope);', /must name a color token/);
  fails('--t1: inherit;', /redefined only as another token/);
  // what passes
  passes('opacity: 1;');
  passes('opacity: 0.5; /* not text: the gray picture of the house */');
  passes('filter: var(--press);');
  passes('filter: grayscale(1);');
  passes('color: var(--t2);');
  passes('color: inherit;');
  passes('--t1: var(--step-t1);');
});

test('color-mix and alpha colors are refused as text colors too', () => {
  const p = css('color: color-mix(in srgb, var(--t1) 50%, transparent);');
  assert.ok(p.some((x) => /color written as a value/.test(x)));
  assert.ok(p.some((x) => /text color must name a token/.test(x)));
});

test('TypeScript: no color literal and no inline color, opacity or font size', () => {
  const bad = [
    `const c = '#ff0000';`,
    'const s = `0 0 4px rgba(0, 0, 0, 0.5)`;',
    `<p style={{ opacity: 0.5 }}>x</p>`,
    `<p style={{ color: 'var(--t1)' }}>x</p>`,
    `<p style={{ fontSize: 14 }}>x</p>`,
    `<p style={{ 'font-size': '14px' }}>x</p>`,
    `el.style.opacity = '0.4';`,
    `el.style.setProperty('color', v);`,
    `<path fill="#fff" />`,
    `<circle stroke="red" />`,
    `<g opacity="0.5" />`,
  ];
  for (const src of bad) assert.ok(tsProblems('a.tsx', src).length >= 1, src);
  const good = [
    `<p style={{ '--pct': '40%' }}>x</p>`, // data passes through a custom property
    `<path fill="none" stroke="currentColor" />`,
    `<rect fill="url(#g)" />`,
    `const look = { color: data.color };`, // data, not a style
    `document.getElementById('root');`,
    `// '#fff' in a comment`,
    `const u = 'https://example.com/#top';`,
  ];
  for (const src of good) assert.deepEqual(tsProblems('a.tsx', src), [], src);
});

test('the page and the manifest use --bg', () => {
  const html = `<meta name="theme-color" content="#0a0908">`;
  assert.deepEqual(pageProblems(html, JSON.stringify({ background_color: '#0a0908', theme_color: '#0a0908' }), tokens), []);
  assert.equal(pageProblems(`<meta name="theme-color" content="#000000">`, null, tokens).length, 1);
  assert.equal(pageProblems(html, JSON.stringify({ background_color: '#fff', theme_color: '#0a0908' }), tokens).length, 1);
  assert.equal(pageProblems(`<body style="color: red">`, null, tokens).length, 1);
});

// Review 1, M1: each way the first version let a seventh size or a faded text through.
test('M1: a type token is declared only in tokens.css, and must exist there', () => {
  fails('font-size: var(--type-btn-size);', /six styles/); // a token that does not exist
  fails('line-height: var(--type-btn-line);', /six styles/);
  const seventh = css('--type-btn-size: 1rem;\n  font-size: var(--type-btn-size);');
  assert.equal(seventh.length, 2, seventh.join('; '));
  assert.match(seventh[0] ?? '', /only src\/styles\/tokens.css declares type tokens/);
  assert.equal(css('--type-btn-line: 21px;\n  line-height: var(--type-btn-line);').length, 2);
  for (const decl of ['--type-b-size: 14px;', '--weight-bold: 800;', '--text: Arial;', '--display: serif;']) {
    fails(decl, /only src\/styles\/tokens.css declares type tokens/);
  }
  // TypeScript cannot set them through a custom property either
  assert.equal(tsProblems('a.tsx', `<p style={{ ['--type-b-size' as string]: '14px' }}>x</p>`).length, 1);
  assert.equal(tsProblems('a.tsx', `el.style.setProperty('--weight-bold', '800');`).length, 1);
});

test('M1: a text token is redefined only as an opaque text token', () => {
  fails('--t1: var(--line2);', /only as another text token/); // a hairline at 16% alpha
  fails('--t1: var(--s3);', /only as another text token/); // a surface color
  fails('--t2: var(--nope);', /only as another text token/);
  passes('--t1: var(--step-t1);'); // a stale or held region
  passes('--t1: var(--dis-text);'); // inside a disabled control
  passes('--t3: var(--dis-text);');
  // the reviewer's case: the hairline then used as text
  const p = cssProblems('a.module.css', `.a { --t1: var(--line2); }\n.a p { color: var(--t1); }\n`, tokens);
  assert.equal(p.length, 1, p.join('; '));
  // TypeScript cannot redefine one inline
  assert.equal(tsProblems('a.tsx', `<p style={{ '--t1': 'var(--line2)' } as never}>x</p>`).length, 1);
});

// Review 1, S3
test('S3: only the shipped families and weights', () => {
  fails('font-family: Arial;', /shipped fonts/);
  fails("font-family: 'Inter', sans-serif;", /shipped fonts/);
  fails('font-weight: 500;', /three weights/);
  fails('font-weight: bold;', /three weights/);
  passes('font-family: var(--display);');
  passes('font-weight: var(--weight-bold);');
  passes('font-family: inherit;');
  // the @font-face rules are where a family is named
  assert.deepEqual(cssProblems(FONTS_FILE, `@font-face { font-family: 'Inter'; font-weight: 400; }`, tokens), []);
  assert.equal(tsProblems('a.tsx', `<p style={{ fontFamily: 'Arial' }}>x</p>`).length, 1);
});

// Review 1, S4
test('S4: shorthand style properties and cssText', () => {
  assert.equal(tsProblems('a.tsx', `<p style={{ opacity }}>x</p>`).length, 1);
  assert.equal(tsProblems('a.tsx', `<p style={{ color, width: 3 }}>x</p>`).length, 1);
  assert.equal(tsProblems('a.tsx', `<p style={{ width, opacity }}>x</p>`).length, 1);
  assert.equal(tsProblems('a.tsx', `el.style.cssText = 'opacity:.5';`).length >= 1, true);
  assert.deepEqual(tsProblems('a.tsx', `<p style={{ width }}>x</p>`), []);
});

// Review 1, S5
test('S5: a color from data is built in color.ts only', () => {
  const build = 'export const cssColor = (r: number, g: number, b: number) => `rgb(${r} ${g} ${b})`;';
  assert.deepEqual(tsProblems('src/styles/color.ts', build), []);
  assert.match(tsProblems('src/x.ts', build)[0] ?? '', /cssColor\(\) \(src\/styles\/color.ts\)/);
});

// Review 1, N2
test('N2: no false alarm on SVG ids, a hash in a sentence, or tan()', () => {
  assert.deepEqual(tsProblems('a.tsx', `<rect fill="url(#fade)" /><rect mask={'url(#add)'} />`), []);
  assert.deepEqual(tsProblems('a.tsx', `const s = 'Look #123 is on'; const t = 'Use #add to add one';`), []);
  passes('--h: calc(tan(30deg) * 10px);');
  // a real hex color in a string still fails
  for (const c of [`'0 0 4px #ff0000'`, `'#fff'`, `'linear-gradient(#000, #fff)'`, `'1px solid #abc'`]) {
    assert.equal(tsProblems('a.tsx', `const c = ${c};`).length, 1, c);
  }
});
