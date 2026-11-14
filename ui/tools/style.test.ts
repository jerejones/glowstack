// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The style rules, each tried with a planted fault and with what passes.
// The faults planted by F1b's reviews have their own tests, by finding.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FONTS_FILE, MOTION_FILE, accessProblems, cssProblems, declarations, guardProblems, motionProblems, pageProblems, grammarProblems, rules, tsProblems } from './style.ts';
import { idText, parseTree } from './ast.ts';

const tokens = new Map([
  ['--bg', '#0a0908'],
  ['--s3', '#27231f'],
  ['--t1', '#f4eee6'],
  ['--t2', '#b5ab9e'],
  ['--t3', '#968d82'],
  ['--step-t1', '#b5ab9e'],
  ['--dis-text', '#968d82'],
  ['--dis-fill', '#141210'],
  ['--real', '#fff1dc'],
  ['--warn', '#ffb224'],
  ['--warn-bg', 'rgba(255, 178, 36, 0.1)'],
  ['--line', 'rgba(255, 236, 214, 0.09)'],
  ['--line2', 'rgba(255, 236, 214, 0.16)'],
  ['--edge', '#787168'],
  ['--off-dot', '#6a635a'],
  ['--type-b-size', '0.9375rem'],
  ['--type-b-line', '1.25rem'],
  ['--text', "'Inter', sans-serif"],
  ['--display', "'Red Hat Display', sans-serif"],
  ['--weight-regular', '400'],
  ['--weight-semibold', '600'],
  ['--weight-bold', '700'],
  ['--hover', 'brightness(1.22)'],
  ['--press', 'brightness(0.8)'],
  ['--dim-picture', 'grayscale(1)'],
]);

const css = (body: string) => cssProblems('a.module.css', `.a {\n  ${body}\n}\n`, tokens);
// A name that does not exist is also reported as such (rule 0); a case about another rule leaves that out.
const UNKNOWN = /no such token/;
const fails = (body: string, why: RegExp) => {
  const p = css(body).filter((x) => why.test(x) || !UNKNOWN.test(x));
  assert.equal(p.length, 1, `${body}: ${p.join('; ') || 'passed'}`);
  assert.match(p[0] ?? '', why, body);
};
const passes = (body: string) => assert.deepEqual(css(body), [], body);
const tsFails = (src: string, why: RegExp) => {
  const p = tsProblems('a.tsx', src);
  assert.ok(p.length >= 1, `${src}: passed`);
  assert.match(p.join('\n'), why, src);
};
const tsPasses = (src: string) => assert.deepEqual(tsProblems('a.tsx', src), [], src);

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
  passes('mask-image: linear-gradient(to right, #000 80%, transparent);'); // a mask shows no color
  passes('--h: calc(tan(30deg) * 10px);'); // tan() is a function, not the color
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
  fails('opacity: 0.38;', /opacity: 0.38: fades/);
  fails('opacity: .5;', /fades/);
  fails('filter: opacity(0.5);', /a filter can dim/);
  fails('filter: brightness(0.6);', /a filter can dim/);
  fails('color: var(--line);', /text is drawn in a text or meaning token/); // an alpha token as text
  fails('color: transparent;', /text is drawn in a text or meaning token/);
  fails('color: var(--nope);', /text is drawn in a text or meaning token/);
  assert.ok(css('color: color-mix(in srgb, var(--t1) 50%, transparent);').some((p) => /color written as a value/.test(p)));
  fails('--t1: inherit;', /redefined only as another token/);
  passes('opacity: 1;');
  passes('opacity: 0.5; /* not text: the gray picture of the house */');
  passes('filter: var(--press);');
  passes('filter: none;');
  passes('color: var(--t2);');
  passes('color: inherit;');
  passes('color: currentColor;');
  passes('color: var(--warn);');
  passes('--t1: var(--step-t1);');
});

test('TypeScript: colors as values, and inline style only through vars()', () => {
  tsFails(`const c = '#ff0000';`, /color written as a value/);
  tsFails('const s = `0 0 4px rgba(0, 0, 0, 0.5)`;', /color written as a value/);
  tsFails(`<p style={{ opacity: 0.5 }}>x</p>`, /style=: set inline style only as/);
  tsFails(`el.style.opacity = '0.4';`, /\.style: set only custom properties/);
  tsFails(`el.style.setProperty('color', v);`, /\.style: set only custom properties/);
  tsFails(`<path fill="#fff" />`, /SVG paint/);
  tsFails(`<circle stroke="red" />`, /SVG paint/);
  tsFails(`<g opacity="0.5" />`, /SVG paint/);
  tsPasses(`<p style={vars({ '--pct': '40%' })}>x</p>`); // data passes through a custom property
  tsPasses(`el.style.setProperty('--pct', '40%');`);
  tsPasses(`<path fill="none" stroke="currentColor" />`);
  tsPasses(`<rect fill="url(#g)" />`);
  tsPasses(`const look = { color: data.color };`); // data, not a style
  tsPasses(`document.getElementById('root');`);
  tsPasses(`// '#fff' in a comment`);
  tsPasses(`const u = 'help.html#top';`);
  tsPasses(`const s = 'Look #123 is on'; const t = 'Use #add to add one';`);
  tsPasses(`const tag = 'red';`); // a word, not a CSS value: a look's tag may be "red"
});

test('the page and the manifest use --bg', () => {
  const html = `<meta name="theme-color" content="#0a0908">`;
  assert.deepEqual(pageProblems(html, JSON.stringify({ background_color: '#0a0908', theme_color: '#0a0908' }), tokens), []);
  assert.equal(pageProblems(`<meta name="theme-color" content="#000000">`, null, tokens).length, 1);
  assert.equal(pageProblems(html, JSON.stringify({ background_color: '#fff', theme_color: '#0a0908' }), tokens).length, 1);
  assert.equal(pageProblems(`<body style="color: red">`, null, tokens).length, 1);
});

// Review 1 of F1b, M1: a seventh size, and a text token pointed at a hairline.
test('review 1, M1: a type token is declared only in tokens.css, and must exist there', () => {
  fails('font-size: var(--type-btn-size);', /six styles/);
  fails('line-height: var(--type-btn-line);', /six styles/);
  assert.equal(css('--type-btn-size: 1rem;\n  font-size: var(--type-btn-size);').length, 2);
  assert.equal(css('--type-btn-line: 21px;\n  line-height: var(--type-btn-line);').length, 2);
  for (const decl of ['--type-b-size: 14px;', '--weight-bold: 800;', '--text: Arial;', '--display: serif;']) {
    fails(decl, /only src\/styles\/tokens.css declares type tokens/);
  }
  tsFails(`<p style={vars({ ['--type-b-size' as string]: '14px' })}>x</p>`, /does not set a type, text or meaning token/);
  tsFails(`el.style.setProperty('--weight-bold', '800');`, /does not set a type, text or meaning token/);
});

test('review 1, M1: a text token is redefined only as an opaque text or meaning token', () => {
  fails('--t1: var(--line2);', /only as another of them/);
  fails('--t1: var(--s3);', /only as another of them/);
  fails('--t2: var(--nope);', /only as another of them/);
  passes('--t1: var(--step-t1);');
  passes('--t1: var(--dis-text);');
  passes('--t3: var(--dis-text);');
  const p = cssProblems('a.module.css', `.a { --t1: var(--line2); }\n.a p { color: var(--t1); }\n`, tokens);
  assert.equal(p.length, 1, p.join('; '));
  tsFails(`<p style={vars({ '--t1': 'var(--line2)' })}>x</p>`, /does not set a type, text or meaning token/);
});

test('review 1, S3: only the shipped families and weights', () => {
  fails('font-family: Arial;', /shipped fonts/);
  fails("font-family: 'Inter', sans-serif;", /shipped fonts/);
  fails('font-weight: 500;', /three weights/);
  fails('font-weight: bold;', /three weights/);
  passes('font-family: var(--display);');
  passes('font-weight: var(--weight-bold);');
  passes('font-family: inherit;');
  assert.deepEqual(cssProblems(FONTS_FILE, `@font-face { font-family: 'Inter'; font-weight: 400; }`, tokens), []);
});

test('review 1, S5: a color from data is built in color.ts only', () => {
  const build = 'export const cssColor = (r: number, g: number, b: number) => `rgb(${r} ${g} ${b})`;';
  assert.deepEqual(tsProblems('src/styles/color.ts', build), []);
  assert.match(tsProblems('src/x.ts', build)[0] ?? '', /cssColor\(\) \(src\/styles\/color.ts\)/);
});

// Review 2 of F1b, M2: four everyday TypeScript forms.
test('review 2, M2: a conditional or kept style object', () => {
  tsFails(`<p style={on ? { opacity: 0.5 } : undefined}>x</p>`, /style=/);
  tsFails(`<p style={on ? { fontSize: 14 } : undefined}>x</p>`, /style=/);
  tsFails(`const st = { fontSize: 14, opacity: 0.5 };\n<p style={st}>x</p>`, /style=/);
  tsFails(`<p style={{ opacity }}>x</p>`, /style=/);
  tsFails(`el.style.cssText = 'opacity:.5;font-size:14px';`, /\.style/);
  tsFails(`Object.assign(el.style, { opacity: '0.5' });`, /\.style/);
  tsFails(`el.setAttribute('style', 'opacity:.5');`, /setAttribute\('style'\)/);
  tsPasses(`const material = new MeshBasicMaterial({ opacity: 0.5, transparent: true });`); // three.js, not a style
});

test('review 2, M2: numeric and expression SVG attributes', () => {
  for (const a of ['fontSize={14}', 'opacity={0.5}', 'fillOpacity={0.5}', 'strokeOpacity={0.3}', 'stopOpacity={0.2}', "fill={on ? 'white' : 'none'}", 'stroke={c}']) {
    tsFails(`<text ${a}>x</text>`, /SVG paint/);
  }
  tsPasses(`<text fill="currentColor">x</text>`);
  tsPasses(`<circle opacity={0.4} /> // not text: the glow behind a dot`);
});

test('review 2, M2: a named color where a string becomes paint, and on a canvas', () => {
  tsFails(`<p style={vars({ '--edge-x': '1px solid red' })} />`, /color written as a value/);
  tsFails(`<p style={vars({ '--g': 'linear-gradient(red, blue)' })} />`, /color written as a value/);
  tsFails(`el.style.setProperty('--glow', '0 0 4px black');`, /color written as a value/);
  tsFails(`ctx.fillStyle = 'white';`, /fillStyle/);
  tsFails(`ctx.strokeStyle = '#fff';`, /strokeStyle|color written/);
});

test('review 2, M2: a color written as a number', () => {
  tsFails(`const c = 0xffb62e;`, /a color written as a number; read the token/);
  tsFails(`new Color(0x3a352f);`, /written as a number/);
  tsPasses(`const mask = 0xff; const big = 0x7fffffff;`); // not six digits
});

// Review 2 of F1b, M3: a dimming filter through a custom property.
test('review 2, M3: any filter but none, --hover and --press carries the comment', () => {
  fails('filter: var(--dim);', /a filter can dim/);
  fails('filter: var(--dim-picture);', /a filter can dim/);
  fails('filter: grayscale(1);', /a filter can dim/);
  const p = cssProblems('a.module.css', `.a { --dim: brightness(0.5); filter: var(--dim); }\n`, tokens);
  assert.equal(p.length, 1, p.join('; '));
  passes('filter: var(--dim-picture); /* not text: a stale picture of light */');
});

// Review 2 of F1b, S2 to S5.
test('review 2, S2: text is drawn in a text or meaning token, or says why not', () => {
  for (const t of ['--s3', '--dis-fill', '--off-dot', '--edge']) fails(`color: var(${t});`, /text or meaning token/);
  passes('color: var(--edge); /* not text: the outline icon of a key cap */');
  passes('color: var(--real);');
});

test('review 2, S3: a meaning color is redefined only as an opaque text or meaning token', () => {
  fails('--warn: var(--warn-bg);', /only as another of them/);
  fails('--real: var(--line2);', /only as another of them/);
  passes('--warn: var(--t2);');
  tsFails(`<p style={vars({ '--real': 'var(--line2)' })} />`, /meaning token/);
  tsFails(`el.style.setProperty('--warn', v);`, /meaning token/);
  tsPasses(`const lit = getComputedStyle(el).getPropertyValue('--t1');`); // reading a token is fine (N4)
  tsPasses(`<p style={vars({ '--on-picture-x': '1' })} />`);
});

test('review 2, S4: SVG opacity in a stylesheet', () => {
  fails('fill-opacity: 0.4;', /fades/);
  fails('stroke-opacity: 0.3;', /fades/);
  fails('stop-opacity: 0.5;', /fades/);
  passes('fill-opacity: 0.4; /* not text: a strip behind the house */');
  fails('fill: var(--line2);', /SVG text takes its color from fill/);
  fails('stroke: var(--warn-bg);', /has alpha/);
  passes('fill: var(--line2); /* not text: the stripes of a strip not wired yet */');
  passes('fill: var(--edge);');
  passes('fill: currentColor;');
});

test('review 2, S5: a data: URL only in a mask', () => {
  fails(`background-image: url("data:image/svg+xml,%3Csvg fill=%27red%27/%3E");`, /data: URL/);
  fails(`background: url(data:image/svg+xml,%23f00) no-repeat;`, /data: URL/);
  passes(`mask-image: url("data:image/svg+xml,%3Csvg fill=%27%23000%27/%3E");`);
  // a file by url() is outside the grammar now (tools/css.ts: no page fetches what Vite inlines)
  assert.match(grammarProblems('a.css', `.a { background-image: url(./chevron.svg); }`).join('\n'), /brings in a file/);
});

// Review 3 of F1b, S1: copy about colors is copy; a named color is refused where a string becomes paint.
test('review 3, S1: ordinary copy passes', () => {
  tsPasses(`<p>Don't dim white below 10% or it won't show</p>`);
  tsPasses(`<button aria-label="White 100%">x</button>`);
  tsPasses(`const looks = [{ id: 'solid', label: 'Solid white' }];`);
  tsPasses(`const note = 'canvas is 0px wide';`);
});

test('review 3, S1: a named color where a string becomes paint fails', () => {
  tsFails(`<p style={vars({ '--dot': on ? 'white' : 'transparent' })} />`, /vars\(\): "white"/);
  tsFails(`el.setAttribute('fill', 'white');`, /setAttribute\('fill'\)/);
  tsFails(`el.setAttribute('opacity', '0.5');`, /setAttribute\('opacity'\)/);
  tsFails(`el.setAttribute('font-size', '14');`, /setAttribute\('font-size'\)/);
  tsFails(`ctx.fillStyle = on ? 'white' : 'black';`, /fillStyle/);
  tsPasses(`ctx.fillStyle = lit;`);
  tsPasses(`el.setAttribute('fill', 'currentColor');`);
  tsPasses(`el.setAttribute('aria-label', 'White 100%');`);
});

// Review 3 of F1b, S2: a component's own prop is not an SVG attribute.
test('review 3, S2: the SVG attribute rule is for elements, not components', () => {
  tsPasses(`<Chip color="warn" />`);
  tsPasses(`<Swatch color={tone} opacity={level} />`);
  tsPasses(`<kit.Ring fill={tone} />`);
  tsFails(`<text color={tone}>x</text>`, /SVG paint/);
  tsFails(`<svg><g>\n  <circle\n    fill={on ? 'white' : 'none'}\n  />\n</g></svg>`, /SVG paint/);
});

// Review 3 of F1b, N2: fewer false alarms.
test('review 3, N2: style as a name, and a token read in a conditional', () => {
  tsPasses(`<p className={s.style}>x</p>`);
  tsPasses(`const st = look.style;`);
  tsPasses(`const v = getComputedStyle(el).getPropertyValue(dim ? '--t3' : '--t1');`);
  tsFails(`el.style['opacity'] = '0.5';`, /\.style/);
  tsFails(`el.style = 'x';`, /\.style/);
});

// Review 3 of F1b, S5: a misspelled token passes nothing.
test('review 3, S5: every var() names a token, a local property, or one TypeScript sets', () => {
  fails('gap: var(--space-3);', /var\(--space-3\): no such token/);
  fails('background: var(--scrim);', /var\(--scrim\): no such token/);
  fails('padding: var(--space-3, 4px);', /no such token/);
  passes('background: var(--edge);');
  assert.deepEqual(cssProblems('a.module.css', `.a { --w: 40%; width: var(--w); }`, tokens), []);
  assert.deepEqual(cssProblems('a.module.css', `.a { width: var(--pct); }`, tokens, new Set(['--pct'])), []);
  assert.equal(cssProblems('a.module.css', `.a { width: var(--pct); }`, tokens).length, 1);
});

test('reduced motion is asked only through styles/motion.ts, which follows it as it changes', () => {
  const ask = `const q = matchMedia('(prefers-reduced-motion: reduce)');`;
  assert.match(tsProblems('src/app/Thumb.tsx', ask)[0] ?? '', /reads reduced motion itself/);
  assert.deepEqual(tsProblems(MOTION_FILE, ask), []);
});

test('a file that reads layout follows it: a ResizeObserver, or a reason on the list', () => {
  const read = 'const w = el.clientWidth;';
  assert.match(tsProblems('src/kit/X.tsx', read)[0] ?? '', /reads layout/);
  assert.deepEqual(tsProblems('src/kit/X.tsx', read + ' new ResizeObserver(f);'), []);
  assert.deepEqual(tsProblems('src/kit/rangeInput.ts', read), []);
  assert.match(tsProblems('src/kit/X.tsx', 'const r = el.getBoundingClientRect();')[0] ?? '', /reads layout/);
});

test('a wheel never changes a value: no wheel handler, no number input, no NumberField', () => {
  for (const src of ['<div onWheel={f} />', "el.addEventListener('wheel', f);", "import { NumberField } from 'react-aria-components';", '<input type="number" />']) {
    assert.match(tsProblems('src/kit/X.tsx', src)[0] ?? '', /a wheel would change a value/, src);
  }
  assert.deepEqual(tsProblems('src/kit/X.tsx', '<input type="range" aria-valuetext={spoken} />'), []);
});

test('rules lists each style rule with its selector, the at-rules around it and its declarations; keyframes\' steps are not rules', () => {
  const r = rules('.a, .b:hover { color: var(--t1); }\n@media (min-width: 900px) {\n  .a[data-x] {\n    padding: 0 12px;\n  }\n}\n@keyframes spin { to { transform: rotate(1turn); } }\n');
  assert.deepEqual(r.map((x) => [x.selector, x.within, x.decls.map((d) => [d.prop, d.value, d.line])]), [
    ['.a, .b:hover', [], [['color', 'var(--t1)', 1]]],
    ['.a[data-x]', ['@media (min-width: 900px)'], [['padding', '0 12px', 4]]],
  ]);
});

test('reduced motion stills every transition and animation: a duration names a --dur- token, or the stylesheet sets it to none under reduced motion', () => {
  const ok = (css: string) => assert.deepEqual(motionProblems('a.module.css', css), [], css);
  const bad = (css: string, why: RegExp) => {
    const p = motionProblems('a.module.css', css);
    assert.equal(p.length, 1, `${css}: ${p.join('; ') || 'passed'}`);
    assert.match(p[0] ?? '', why);
  };
  ok('.s { transition: transform var(--dur-sheet) var(--ease-out); }');
  ok('.s { transition:\n    background-color var(--dur-step),\n    color var(--dur-step); }');
  ok('.s { transition: none; animation: none; transition-duration: 0s; }');
  ok('.spin { animation: spin 1.2s linear infinite; }\n@media (prefers-reduced-motion: reduce) {\n  .spin {\n    animation: none;\n  }\n}');
  // the sheet sliding in a written duration: it would still slide under reduced motion
  bad('.s { transition: transform 240ms var(--ease-out); }', /240ms: a duration written as a value/);
  bad('.s { transition-duration: .2s; }', /\.2s: a duration written as a value/);
  bad('.s { animation: pulse 600ms 1; }', /600ms/);
  // stilled for another selector, or the other kind, or outside the media query: not stilled
  bad('.spin { animation: spin 1.2s linear infinite; }\n@media (prefers-reduced-motion: reduce) {\n  .other { animation: none; }\n}', /1\.2s/);
  bad('.spin { animation: spin 1.2s linear infinite; }\n@media (prefers-reduced-motion: reduce) {\n  .spin { transition: none; }\n}', /1\.2s/);
  bad('.spin { animation: spin 1.2s linear infinite; }\n.spin { animation: none; }', /1\.2s/);
  // a duration through a property of the stylesheet's own is a value too
  bad('.s { --t: 240ms; transition: transform var(--t); }', /var\(--t\): a duration is a motion token/);
});

test('a native range says its value in words: aria-valuetext names the control\'s spoken words', () => {
  tsPasses('<input\n  type="range"\n  value={value}\n  aria-valuetext={spoken ?? valueText}\n/>');
  tsPasses('<input type="range" aria-valuetext={spoken} />');
  tsFails('<input type="range" value={value} />', /says its value in words/);
  tsFails('<input type="range" aria-valuetext={valueText} />', /says its value in words/);
  // a tag whose handlers hold arrows (=>) is read to its end
  tsFails('<input\n  type="range"\n  onChange={(e) => report(onChange)(Number(e.currentTarget.value))}\n  aria-valuetext={valueText}\n/>', /says its value in words/);
  tsPasses('<input\n  type="range"\n  onChange={(e) => report(onChange)(Number(e.currentTarget.value))}\n  aria-valuetext={spoken ?? valueText}\n/>');
  tsFails('<input type="range" aria-valuetext="50" />', /says its value in words/);
});

// Review 3, findings 6 and 7. What holds a request or a navigation that leaves the mount is the browser
// (C1 in tryon.test.mjs, every request under the prefix and every route reached there) and the unit
// tests of apiURL and the router: each plant of one was red there. The URL rule is a lint for paths
// those do not run. Its receivers are read from the tree, so ?. and a line break change nothing; the
// URL-bearing globals are governed (accessProblems), so holding one is reported; ping is a
// setAttribute sink. Not chased: aliases of a local's method, spreads and shorthands into an object.
test('review 3: a receiver is what the tree says, the URL globals are governed, and a local named location is not the API', () => {
  for (const [src, why] of [
    ['globalThis?.location.replace(url);', /built from pieces/],
    ['window\n  .location.replace(url);', /built from pieces/],
    ['window?.history.pushState(null, "", url);', /built from pieces/],
    ["el.setAttribute('ping', url);", /built from pieces/],
    ['open(url);', /built from pieces/],
  ] as const) tsFails(src, why);
  const held = ['const openPage = window.open; openPage(url);', "const h = history; h.pushState(null, '', url);", 'const U = URL; new U(url, document.baseURI);', 'const { pushState } = history;'];
  for (const src of held) assert.ok(accessProblems('src/a.tsx', parseTree('src/a.tsx', src)).length >= 1, src);
  // a name the file binds is its own, and a member of an ordinary object is not the global's
  const own = [
    "const info = { location: 'porch' }; const room = info.location;",
    "function f(location: string) { return location.length; }",
    "const [open, setOpen] = useState(false); const x = <Sheet isOpen={open} />; const d = <dialog open />;",
    'const u = URL.createObjectURL(blob); history.back(); const s = history.state;',
    'const p = props.history; const l = row.location;',
  ];
  for (const src of own) assert.deepEqual(accessProblems('src/a.tsx', parseTree('src/a.tsx', src)), [], src);
  tsPasses("const location = { replace: (x: string) => x }; location.replace(url);");
});

// Review 3, finding 7: a member named location on an ordinary object was reported as the API. The
// global's names are the global's: unbound in the file, or a member of a global object.
test('review 3: a name the file binds, or a member of an ordinary object, is not the global API', () => {
  const own = [
    "const info = { location: 'porch' }; const room = info.location;",
    "function f(location: string) { return location.length; }",
    'const p = props.fetch; const l = row.location; const w = o.WebSocket;',
  ];
  for (const src of own) assert.deepEqual(accessProblems('src/a.tsx', parseTree('src/a.tsx', src)), [], src);
  for (const src of ['const l = window.location;', 'const f = fetch;', 'const g = globalThis.fetch;', 'const add = el.addEventListener;', 'const t = clock.setTimeout;']) assert.ok(accessProblems('src/a.tsx', parseTree('src/a.tsx', src)).length >= 1, src);
});

test('every URL the page writes is relative: none from the host\'s root, none of a host', () => {
  assert.deepEqual(tsProblems('src/api/site.ts', "const r = await fetch(apiURL(base, 'site'));"), [], 'built where BUILT_URLS says why');
  tsFails("const r = await fetch(apiURL(base, 'site'));", /a URL built from pieces/);
  tsPasses("const parts = path.split('/');");
  tsPasses("const re = /^\\/v2\\//;");
  tsFails("fetch('/api/ui/v1/site');", /from the host's root or of a host/);
  tsFails("new URL(`/v2/${path}`, location.href);", /from the host's root or of a host/);
  tsFails("const u = 'https://example.com/x';", /from the host's root or of a host/);
  // review 1, finding 6: a protocol-relative URL passed (a comment to the old rule)
  for (const url of ["fetch('//example.invalid/api')", "fetch(' //example.invalid/api')", "fetch('\\t//example.invalid')", "fetch('\\\\example.invalid')", "fetch('/\\example.invalid')", "fetch(`//example.invalid/${x}`)", "fetch('http:example.invalid')", "fetch('HTTPS://example.invalid')", "location.assign('javascript:void 0')", "const u = { href: '//cdn.example.invalid' };", "<a href='/root'>x</a>", "<img src=\"//example.invalid/i.png\" />"]) tsFails(url, /from the host's root or of a host/);
  tsPasses("u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';");
  tsPasses("fetch('site'); fetch('./site'); fetch(`site?gen=${g}`); const p = parts.join('/'); if (x === '/') y += '/';");
  for (const built of ['fetch(url)', 'fetch(`${base}/api`)', 'new WebSocket(where)', "new URL(x + '/y')", 'img.src = url;', 'location.href = to;', '<a href={to}>x</a>', "el.setAttribute('href', to);", 'navigator.sendBeacon(u, b);']) tsFails(built, /a URL built from pieces/);
  // Review 2, finding 9: fetch('/'), fetch('' + root + 'api') and location.replace(url) passed in an
  // unlisted file. At a sink a lone slash is the root, a leading '' makes nothing relative, and
  // location.replace is a sink; and Object.assign is not one, unless its object sets a URL property.
  for (const [src, why] of [
    ["fetch('/');", /from the host's root/],
    ["fetch(' / ');", /from the host's root/],
    ["fetch('' + root + 'api');", /built from pieces/],
    ["fetch(`${''}${root}api`);", /built from pieces/],
    ['location.replace(url);', /built from pieces/],
    ["window.location.replace('/');", /from the host's root/],
    ["document.location.assign(next);", /built from pieces/],
    ["fetch('/' + path);", /starts "\/", from the host's root/],
    ["fetch(`/${path}`);", /from the host's root/],
    ["fetch('http' + rest);", /built from pieces/],
    ["new URL('/', document.baseURI);", /from the host's root/],
    ["new Request(u);", /built from pieces/],
    ["history.pushState(null, '', to);", /built from pieces/],
    ["history.replaceState(null, '', '/');", /from the host's root/],
    ["window.open(to);", /built from pieces/],
    ["Object.assign(a, { href: to });", /built from pieces/],
    ['<a href="/">x</a>', /from the host's root/],
    ['<a href={`/${p}`}>x</a>', /from the host's root/],
    ["el.setAttribute('HREF', to);", /built from pieces/],
    ["form.action = to;", /built from pieces/],
    // found checking this fix with forms not written for: these four were not sinks
    ['a.ping = url;', /built from pieces/],
    ['<a ping={u}>x</a>', /built from pieces/],
    ['<object data={u} />', /built from pieces/],
    ['window.location.search = q;', /built from pieces/],
    ["location.pathname = '/';", /from the host's root/],
  ] as const) tsFails(src, why);
  // found checking this fix: const root = '/' in a listed file, then fetch(root + x), passed
  for (const src of ["const root = '/';", "go('/');", "const u = '/' + x;", 'const u = `/${x}`;', "return '/';"]) tsFails(src, /lone slash|host's root/);
  for (const src of ["fetch('api/' + path);", 'fetch(`./${path}`);', 'fetch(`site?gen=${g}`);', "fetch('?q=' + q);", "Object.assign(target, extra);", "Object.assign(el.dataset, { kind });", "s.replace('/', '-');", "parts.join('/');", "text.split('/');", "location.replace('./');"]) tsPasses(src);
  assert.match(tsProblems('src/api/site.ts', 'const x = 1;').join(''), /BUILT_URLS lists src\/api\/site.ts, but it builds no URL/, 'the list stays true');
  const tok = new Map([['--bg', '#000000']]);
  assert.match(pageProblems('<link rel="manifest" href="/manifest.webmanifest">', null, tok).join(''), /from the host's root/);
  assert.deepEqual(pageProblems('<link rel="manifest" href="manifest.webmanifest">', null, tok), []);
  assert.match(pageProblems('', JSON.stringify({ background_color: '#000000', theme_color: '#000000', start_url: '/v2/', icons: [{ src: 'icons/a.png' }] }), tok).join(''), /\/v2\/ is from the host's root/);
});

test('a touch listener is passive, unless its file says why, and every listener names its event', () => {
  tsPasses("grip.addEventListener('touchmove', moved, { passive: true });");
  tsPasses("document.addEventListener('keydown', (e) => gestures.keyDown(e.key, e.repeat), capture);");
  tsFails("grip.addEventListener('touchmove', (e) => { e.preventDefault(); moved(); }, { passive: false });", /pass \{ passive: true \}/);
  tsFails("grip.addEventListener('touchstart', moved);", /pass \{ passive: true \}/);
  assert.deepEqual(tsProblems('src/kit/Settings.tsx', "el.addEventListener('touchmove', own, { passive: false }); el.addEventListener('touchend', f); el.addEventListener('touchcancel', f);"), [], 'the stepper\'s hold');
  tsFails("el.addEventListener(kind, moved, { passive: true });", /name the event in quotes/);
  // review 1, finding 6: whitespace before the parenthesis, and a spread overriding passive
  tsFails("el.addEventListener ('touchmove', e => e.preventDefault(), { passive: false });", /pass \{ passive: true \}/);
  tsFails("el.addEventListener('touchmove', f, { passive: true, ...{ passive: false } });", /not an object written in/);
  tsFails("el.addEventListener('touchmove', f, { passive: true, passive: false });", /not an object written in/);
  tsFails("el.addEventListener('touchmove', f, { passive });", /not an object written in/);
  tsFails("el.addEventListener('touchmove', f, { ['pass' + 'ive']: false });", /not an object written in/);
  tsFails("el.addEventListener('touchmove', f, { passive: !0 });", /not an object written in/);
  tsFails("el.addEventListener('touchmove', f, opts);", /not an object written in/);
  tsFails("el.addEventListener('touchmove', f, true);", /not an object written in/);
  tsFails("el['addEventListener']('touchstart', f);", /pass \{ passive: true \}/);
  tsFails("el?.addEventListener('touchstart', f);", /pass \{ passive: true \}/);
  tsFails("(el.addEventListener)('touchstart', f);", /pass \{ passive: true \}/);
  tsFails("el.addEventListener(`touchmove`, f);", /pass \{ passive: true \}/);
  tsFails("const add = el.addEventListener.bind(el); add('touchmove', f);", /used other than called/);
  tsFails("const { addEventListener: on } = el; on('touchmove', f);", /used other than called/);
  tsFails("el.ontouchmove = (e) => e.preventDefault();", /listen with addEventListener/);
  tsPasses("addEventListener('popstate', () => update('pop'));");
  tsPasses("el.addEventListener('touchmove', f, { 'passive': true, capture: false });");
});

test('an import() loads its chunk only when used: returned or awaited by a function, never run as the module loads', () => {
  tsPasses("const DesktopShell = lazy(() => import('../studio/DesktopShell.tsx'));");
  tsPasses("const L = later(() => import('./Looks.tsx').then((m) => m.Looks), NotLoaded);");
  tsPasses("async function f() { mod = await import('../house/house.ts'); }");
  tsPasses("let mod: typeof import('../house/house.ts');");
  tsFails("void import('../studio/DesktopShell.tsx');", /load a chunk only when used/);
  tsFails("const p = import('../studio/DesktopShell.tsx');", /load a chunk only when used/);
});

test('every kit control reports through its guard, and acts inside it', () => {
  const ok = (src: string) => assert.deepEqual(guardProblems('src/kit/X.tsx', src), [], src);
  const bad = (src: string, why: RegExp) => {
    const p = guardProblems('src/kit/X.tsx', src);
    assert.equal(p.length, 1, `${src}\n${p.join('\n') || 'passed'}`);
    assert.match(p[0] ?? '', why);
  };
  // The kit's own ways, each passing.
  const sw = (press: string, open = '<Reasoned reason={reason} disabled={isDisabled} guard={guard} block>') => `export function Switch({ label, on, onChange, ...gate }: SwitchProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    ${open}
      {() => <AriaSwitch isSelected={on} onPress={${press}}>{label}</AriaSwitch>}
    </Reasoned>
  );
}`;
  ok(sw('report("change", () => onChange(!on))'));
  ok(`export function Button({ onPress, ...gate }: ButtonProps) {
  const { report, guard } = useGated(gate);
  return (
    <Reasoned reason={null} guard={guard}>
      {() => <AriaButton {...defined({ onPress: onPress && report('press', onPress) })} />}
    </Reasoned>
  );
}`);
  ok(`export function Slider({ value, onChange, onChangeEnd, ...gate }: SliderProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  const { inputRef } = useRangeInput({ report, disabled: isDisabled, onChange, onChangeEnd });
  const change = report('change', onChange);
  const strip = (d: string) => <input type="range" aria-valuetext={spoken} onChange={(e) => change(Number(e.currentTarget.value))} />;
  return (
    <Reasoned reason={reason} guard={guard}>
      {(d) => strip(d)}
    </Reasoned>
  );
}`);
  ok(`export function Stepper({ onChange, ...gate }: StepperProps) {
  const { report, guard } = useGated(gate);
  const lessGate = useGated({ disabled: null });
  const less = usePressRepeat((r) => r(onChange)(1), lessGate.inert, lessGate.take);
  return (
    <Reasoned reason={null} guard={guard}>
      {() => (
        <Guarded guard={lessGate.guard}>
          <NumberEditor onApply={report('typed', (n: number) => { onChange?.(n); })} />
        </Guarded>
      )}
    </Reasoned>
  );
}`);
  ok(`export function NumberEditor({ onApply, onCancel }: { onApply: (n: number) => void; onCancel: () => void }) {
  const { report, guard } = useGated({ disabled: null });
  const apply = report('apply', onApply);
  return (
    <Reasoned reason={null} guard={guard}>
      {() => <form onSubmit={() => apply(1)}><Button onPress={onCancel} /></form>}
    </Reasoned>
  );
}`);
  // A part (PARTS) draws its control with no guard of its own; drawn, it sits inside one.
  ok('export function Rungs({ onChange }: { onChange?: (id: string) => void }) { return <Group onSelectionChange={(k) => onChange?.(String(k))} />; }');
  // The wiring gap's five plants: a control's callback around the guard.
  bad(sw('() => onChange?.(!on)'), /Switch: onChange reaches the caller without the guard/);
  bad(sw('onChange'), /Switch: onChange reaches the caller without the guard/);
  bad(`export function Button({ onPress, ...gate }: ButtonProps) {
  const { report, guard } = useGated(gate);
  return (
    <Reasoned reason={null} guard={guard}>
      {() => <AriaButton {...defined({ onPress: onPress })} />}
    </Reasoned>
  );
}`, /Button: onPress reaches the caller without the guard/);
  // the guard not placed, or the control outside it
  const unplaced = guardProblems('src/kit/X.tsx', sw('report("change", () => onChange(!on))', '<Reasoned reason={reason} disabled={isDisabled} block>')).join('\n');
  assert.match(unplaced, /Switch: the guard useGated gives is not placed/);
  assert.match(unplaced, /Switch: <AriaSwitch> acts outside the guard/);
  bad(`export function Chip({ chosen, onChange, ...gate }: ChipProps) {
  const { report, guard } = useGated(gate);
  return (
    <span>
      <Guarded guard={guard}>{null}</Guarded>
      <ToggleButton isSelected={chosen} onChange={report('change', onChange)} />
    </span>
  );
}`, /Chip: <ToggleButton> acts outside the guard/);
});

test('the guard rule fails closed: a control in ui/src/kit it cannot read is a problem until it is given a guard or listed', () => {
  const kit = (src: string) => guardProblems('src/kit/X.tsx', src);
  const one = (src: string, why: RegExp) => {
    const p = kit(src);
    assert.equal(p.length, 1, `${src}\n${p.join('\n') || 'passed'}`);
    assert.match(p[0] ?? '', why);
  };
  const aria = "import { Button as Press, Dialog } from 'react-aria-components';\n";
  // a control in a component with no guard: by handler, natively, or React Aria's under another name
  one('export function Rows({ onChange }: { onChange?: (id: string) => void }) { return <Group onSelectionChange={(k) => onChange?.(String(k))} />; }', /Rows: <Group> is a control with no guard/);
  one('export function Plain() { return <button type="button">Go</button>; }', /Plain: <button> is a control with no guard/);
  one(aria + 'export function Plain() { return <Press>Go</Press>; }', /Plain: <Press> is a control with no guard/);
  assert.deepEqual(kit(aria + 'export function Words() { return <Dialog><p>Only words</p></Dialog>; }'), [], 'a passive React Aria part is no control');
  // outside ui/src/kit, a component with no guard is not read
  assert.deepEqual(guardProblems('src/app/X.tsx', 'export function Plain() { return <button>Go</button>; }'), []);
  // a const component is not read, so it may not take a guard
  one('export const Quick = ({ onPress, ...gate }: P) => { const { guard } = useGated(gate); return null; };', /Quick: a control that calls useGated is a function declaration/);
  // a callback renamed, props not destructured
  one(`export function Chip({ chosen, onChange: change, ...gate }: ChipProps) {
  const { report, guard } = useGated(gate);
  return <Guarded guard={guard}><ToggleButton isSelected={chosen} onChange={change} /></Guarded>;
}`, /Chip: onChange is renamed to change/);
  one(`export function Chip(props: ChipProps) {
  const { report, guard } = useGated(props);
  return <Guarded guard={guard}><ToggleButton onChange={report('change', props.onChange)} /></Guarded>;
}`, /Chip: a control's props are destructured/);
  // the guard handed to another component, or spread
  const handed = kit(`export function Switch({ on, onChange, ...gate }: SwitchProps) {
  const { report, guard } = useGated(gate);
  return <Holder guard={guard}><Guarded guard={guard}><AriaSwitch onPress={report('change', () => onChange(!on))} /></Guarded></Holder>;
}`);
  assert.equal(handed.length, 1, handed.join('\n'));
  assert.match(handed[0] ?? '', /Switch: the guard is handed to <Holder>/);
  one(`export function Switch({ on, onChange, ...gate }: SwitchProps) {
  const { report, guard } = useGated(gate);
  return <Reasoned reason={null} guard={guard}><span {...guard}><AriaSwitch onPress={report('change', () => onChange(!on))} /></span></Reasoned>;
}`, /Switch: the guard is spread onto an element/);
  // what is left of the guard after taking a handler out, on a Reasoned, is placed
  assert.deepEqual(kit(`export function Editor({ onApply, ...gate }: EditorProps) {
  const { report, guard } = useGated(gate);
  const { onClickCapture: _c, ...submitGuard } = guard;
  const apply = report('apply', onApply);
  return <Reasoned reason={null} guard={submitGuard as GuardProps}><form onSubmit={() => apply(1)} /></Reasoned>;
}`), []);
  // a part drawn where no guard holds it
  one('export function Page() { return <Rungs onChange={() => {}} />; }', /Page: <Rungs> is drawn with no guard/);
  // the lists stay true
  one('export function Rungs() { return <p>No control</p>; }', /Rungs is listed in UNGUARDED or PARTS but draws no such control/);
  one('export function Sheet({ onPress, ...gate }: P) { const { report, guard } = useGated(gate); return <Guarded guard={guard}><Press onPress={report("press", onPress)} /></Guarded>; }', /Sheet.dialog is listed in UNGUARDED or PARTS but Sheet calls useGated/);
  // a listing names the element: another control in a listed component is still a problem
  one('export function Sheet() { return <dialog onCancel={() => {}}><button>Go</button></dialog>; }', /Sheet: <button> is a control with no guard/);
});

test('a kit timer waits a call of styles/motion.ts, or a delay listed with why, never a number however it is named', () => {
  const motion = "import { collapseMs } from '../styles/motion.ts';\n";
  const kit = (src: string) => tsProblems('src/kit/X.tsx', src);
  const fails = (src: string) => assert.match(kit(src).join('\n'), /a kit timer waits a call of styles\/motion\.ts/, src);
  const passes = (src: string) => assert.deepEqual(kit(src), [], src);
  passes(motion + 'setTimeout(() => setGone(true), collapseMs());');
  passes(motion + 'const WAIT = collapseMs();\nsetTimeout(done, WAIT);');
  passes("import * as m from '../styles/motion.ts';\nsetTimeout(done, m.collapseMs());");
  passes(motion + 'const hold = (wait: number) => clock.setTimeout(go, wait);\nhold(collapseMs());\nhold(collapseMs());');
  passes(motion + 'function hold(wait: number) { setTimeout(go, wait); }\nhold(collapseMs());');
  passes('interface C { setTimeout(fn: () => void, ms: number): unknown }');
  fails('setTimeout(() => setGone(true), 600);');
  fails('setInterval(tick, 2 * 80);');
  fails('setTimeout(go);');
  // review 1, item 14: a name bound to a number passed for a token's
  fails('const WAIT = 600;\nsetTimeout(done, WAIT);');
  fails('const WAIT = 600;\nconst LATER = WAIT;\nsetTimeout(done, LATER);');
  fails('let wait = collapseMs();\nwait = 600;\nsetTimeout(done, wait);');
  fails("const collapseMs = () => 600;\nsetTimeout(done, collapseMs());");
  fails("import { collapseMs } from './motion.ts';\nsetTimeout(done, collapseMs());");
  fails("import { collapseMs } from '../styles/motion.ts';\nfunction f(collapseMs: () => number) { setTimeout(done, collapseMs()); }");
  fails(motion + 'const hold = (wait: number) => setTimeout(go, wait);\nhold(collapseMs());\nhold(600);');
  fails(motion + 'const hold = (wait: number) => setTimeout(go, wait);\nrun(hold);');
  fails('window.setTimeout(done, 600);');
  fails('clock.setTimeout(done, 600);');
  fails('globalThis.setTimeout(done, 600);');
  assert.deepEqual(tsProblems('src/kit/pressRepeat.ts', 'const HOLD_MS = 450;\nconst hold = (wait: number) => { clock.setTimeout(go, wait); };\nhold(HOLD_MS);'), [], 'listed in KIT_TIMERS, with why');
  assert.deepEqual(tsProblems('src/phone/X.tsx', 'setTimeout(go, 1500);'), [], "the rule is the kit's");
});

test('a file listed as holding a touch holds one, and hears it end and be cancelled', () => {
  const held = "el.addEventListener('touchmove', own, { passive: false }); el.addEventListener('touchend', lifted); el.addEventListener('touchcancel', lifted);";
  assert.deepEqual(tsProblems('src/kit/Settings.tsx', held), []);
  assert.match(tsProblems('src/kit/Settings.tsx', held.replace('passive: false', 'passive: true'))[0] ?? '', /holds no touch/);
  assert.match(tsProblems('src/kit/Settings.tsx', held.replace("el.addEventListener('touchcancel', lifted);", ''))[0] ?? '', /never hears its touchcancel/);
  assert.match(tsProblems('src/kit/X.tsx', held)[0] ?? '', /pass \{ passive: true \}/, 'an unlisted file may not hold one');
});

// Review 1, finding 5: touch-action: pan-y; touch-action: none; passed, the reader taking the first.
test('grammarProblems: a stylesheet stays in the grammar its readers accept', () => {
  assert.deepEqual(grammarProblems('a.css', '.a { color: var(--t1); }\n@media (x) { .b { --c: 1px; & .d { margin: 0; } } }\n@import url(x.css);\n.e { content: "a;b}"; }'), []);
  const bad: [string, RegExp][] = [
    ['.grip { touch-action: pan-y; touch-action: none; }', /declared twice/],
    ['.grip { touch-action: pan-y; TOUCH-ACTION: none; }', /declared twice/],
    ['.grip { all: unset; }', /all: it resets/],
    ['.grip { touch-action: none !important; }', /!important/],
    ['.grip { touch-action: none ! important; }', /!important/],
    ['.grip { touch\\-action: none; }', /an escape/],
    ['.grip { touch-action none; }', /not a declaration/],
    ['.grip { touch-action: ; }', /no value/],
    ['.grip { touch-action: none; ', /left open/],
    ['.grip { touch-action: none; } }', /a } with no \{/],
    ['.grip { content: "a; }', /a string left open/],
    ['.grip { touch-action: none; } /* open', /a comment left open/],
    ['color: red;', /outside any rule/],
    ['{ color: red; }', /no selector/],
  ];
  for (const [css, why] of bad) assert.match(grammarProblems('a.css', css).join('\n'), why, css);
});

// Review 3, finding 2: ICSS's :import("./b.module.css") brought in a file the selector did not follow.
// Every form that can bring in a file but the followed ones is outside the grammar (tools/css.ts).
test('a stylesheet brings in a file only in a followed form; every other form is a grammar problem, saying why', () => {
  const ok = [
    '@import "./a.css";',
    '@import url(./a.css) layer(x);',
    '@value a from "./a.module.css";',
    '.a { composes: b from "./b.module.css"; }',
    "@font-face { font-family: X; src: url('./x.woff2') format('woff2'); }",
    '.a { mask-image: url("data:image/svg+xml,%3Csvg/%3E"); }',
    '.a { filter: url(#blur); }',
    // Review 4, finding 7: text that spells a function, and image functions of gradients, bring in nothing.
    '.a::after { content: "url(example.svg)"; }',
    ".a { --label: 'image-set(\"x.png\" 1x)'; }",
    '.a { background-image: image-set(linear-gradient(var(--bg), var(--s1)) 1x); }',
    '.a { background-image: cross-fade(linear-gradient(var(--bg), var(--s1)), radial-gradient(var(--s2), var(--s3)) 50%); }',
    '.a { background: url( data:image/png;base64,AAAA ); }',
  ];
  for (const css of ok) assert.deepEqual(grammarProblems('a.css', css), [], css);
  const bad: [string, RegExp][] = [
    [':import("./b.module.css") { b: b; }\n.a { composes: b; }', /ICSS's :import and :export/],
    [':export { accent: red; }', /ICSS's :import and :export/],
    ['.a { background: url(./x.svg); }', /url\(…\) brings in a file/],
    ['.a { background: url("./x.svg") no-repeat; }', /url\(…\) brings in a file/],
    ['.a { background-image: image-set("./x.png" 1x, "./x2.png" 2x); }', /image-set\(…\) brings in a file/],
    ['.a { background-image: -webkit-image-set(url(./x.png) 1x); }', /brings in a file/],
    ['.a { --icon: url(./x.svg); }', /url\(…\) brings in a file/],
    ['.a { @media (min-width: 1px) { cursor: url(./c.png), auto; } }', /url\(…\) brings in a file/],
    ['@font-face { font-family: X; font-display: url(./x.woff2); }', /url\(…\) brings in a file/],
    ['.a { background-image: cross-fade(url(./x.png), linear-gradient(var(--bg), var(--s1)) 50%); }', /url\(…\) brings in a file/],
    ['.a { background-image: cross-fade("./x.png", linear-gradient(var(--bg), var(--s1))); }', /cross-fade\(…\) brings in a file/],
    ['.a { background-image: image("./x.png"); }', /image\(…\) brings in a file/],
    ['.a { background-image: image-set(linear-gradient(var(--bg), var(--s1)) 1x, "./x.png" 2x); }', /image-set\(…\) brings in a file/],
    ['.a { background: URL(./x.svg); }', /url\(…\) brings in a file/],
  ];
  for (const [css, why] of bad) {
    assert.match(grammarProblems('a.css', css).join('\n'), why, css);
    assert.throws(() => rules(css), why, css);
  }
});

// Review 2, finding 7: the grammar check skipped a quoted } that rules() took as the end of the
// rule, so a later touch-action: none was read by neither. Every reader now reads css.ts's tree.
test('every CSS reader reads one tree: a string, a url or a comment holding a brace or ; ends nothing', () => {
  for (const css of ['.grip { content: "}"; touch-action: none; }', ".grip { --label: '}'; touch-action: none; }", '.grip { content: ";"; touch-action: none; }', '.grip { content: "{"; touch-action: none; }', '.grip { background: url(data:a;b}c); touch-action: none; }', '.grip { /* } */ touch-action: none; }', '.grip { content: "/*"; touch-action: none; }']) {
    assert.deepEqual(grammarProblems('a.css', css), [], css);
    const r = rules(css);
    assert.equal(r.length, 1, css);
    assert.equal(r[0]?.selector, '.grip', css);
    assert.deepEqual(r[0]?.decls.at(-1), { prop: 'touch-action', value: 'none', line: 1, source: css }, css);
    assert.equal(r[0]?.decls.length, /\/\* \}/.test(css) ? 1 : 2, css);
    assert.equal(declarations(css).at(-1)?.prop, 'touch-action', css);
  }
  // what the tree cannot read, the grammar reports and the readers refuse
  const bad: [string, RegExp][] = [
    ['.a { b: c(; }', /inside parentheses/],
    ['.a { b: c[}; }', /inside parentheses/],
    ['.a { b: c); }', /nothing open/],
    ['.a { b: c(d; }', /inside parentheses/],
    ['.a { b: url(x y); }', /unquoted url/],
    ['.a { b: url(x"y); }', /unquoted url/],
    ['.a { --x: { touch-action: none }; }', /a block as a property's value/],
    ['.a { color: { touch-action: none } }', /a block as a property's value/],
    ['.a { content: "a\\"; }', /an escape/],
  ];
  for (const [css, why] of bad) {
    assert.match(grammarProblems('a.css', css).join('\n'), why, css);
    if (!/a block as/.test(String(why))) assert.throws(() => rules(css), why, css);
  }
});

// Review 2, findings 8 and 10: el['ontouchmove'] = … set a canceling handler the touch rule did not
// see, and const later = setTimeout; later(done, 600) and window['setTimeout'](done, 600) set kit
// timers the timer rule did not see. A governed API is reached by its name alone, as the rules read it.
test('a governed API is reached by name alone: no alias, no string key, no handler property', () => {
  const bad = [
    "el['ontouchmove'] = (e) => e.preventDefault();",
    'el.ontouchmove = (e) => e.preventDefault();',
    "Object.assign(el, { ontouchstart: f });",
    "Reflect.set(el, 'ontouchmove', f);",
    "el.setAttribute('ontouchstart', 'x()');",
    'const later = setTimeout; later(done, 600);',
    "window['setTimeout'](done, 600);",
    'const { setTimeout: later } = window; later(done, 600);',
    'const { setTimeout } = globalThis;',
    'run(setTimeout, done);',
    'const t = window.setTimeout.bind(window);',
    '(0, window.setTimeout)(done, 600);',
    '[setTimeout][0](done, 600);',
    'const clock = { setTimeout };',
    'const clock = { later: window.setTimeout };',
    'const go = o.fetch ?? fetch;',
    'const add = el.addEventListener;',
    'el.addEventListener.call(el, "touchmove", f);',
    "'setTimeout' in window;",
    'window[name](done, 600);',
    'const loc = window.location;',
    'go(location);',
    "eval('setTimeout(done, 600)');",
    "new Function('return 1');",
  ];
  for (const src of bad) assert.ok(accessProblems('src/kit/X.tsx', parseTree('src/kit/X.tsx', src)).length >= 1, src);
  const fine = [
    'setTimeout(done, motion());',
    'window.setTimeout(done, ms);',
    'clock?.setTimeout(done, ms);',
    'el.addEventListener("click", f);',
    'const r = await fetch(url);',
    "new WebSocket(apiURL(base, 'ws'));",
    'location.assign(url); location.href = url; const h = location.href; window.location.replace(url);',
    'const fetch = make(); fetch(url);',
    'function f(setTimeout: Clock) {}',
    'const clock = { setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms) };',
    'let t: ReturnType<typeof setTimeout> | null = null;',
    'interface C { fetch?: (u: string) => void; setTimeout(fn: () => void): void }',
    'const x = o.fetch ? o.fetch(u) : fetch(u);',
    "const d = data['data-x']; const n = list[0]; const m = map[key];",
  ];
  for (const src of fine) assert.deepEqual(accessProblems('src/kit/X.tsx', parseTree('src/kit/X.tsx', src)), [], src);
  // and the timer rule then sees every kit timer: the reviewer's two, through tsProblems
  for (const src of ["import { collapseMs } from '../styles/motion.ts';\nconst later = setTimeout; later(done, 600);", "window['setTimeout'](done, 600);"]) {
    assert.ok(tsProblems('src/kit/X.tsx', src).length >= 1, src);
  }
  assert.ok(tsProblems('src/kit/X.tsx', "el['ontouchmove'] = (e) => e.preventDefault();").length >= 1);
});

// Review 1, finding 6: a local identity function named r stood in for the guard's report, and
// passed, because the rule authorized the name. Each report is now the one useGated gives.
test('a report is the one useGated gives, however a stand-in is named or bound', () => {
  const one = (src: string, why: RegExp) => {
    const p = guardProblems('src/kit/X.tsx', src);
    assert.ok(p.length >= 1, `${src}\npassed`);
    assert.match(p.join('\n'), why, src);
  };
  const ok = (src: string) => assert.deepEqual(guardProblems('src/kit/X.tsx', src), [], src);
  const sw = (before: string, press: string, extra = '') => `${extra}export function Switch({ on, onChange, ...gate }: SwitchProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  ${before}
  return <Reasoned reason={reason} guard={guard}>{() => <AriaSwitch isSelected={on} onPress={${press}} />}</Reasoned>;
}`;
  const without = /onChange reaches the caller without the guard/;
  one(sw('', 'r(onChange)', 'const r = (fn: () => void) => fn;\n'), without); // the reviewer's
  one(sw('const r = (fn: () => void) => fn;', 'r(onChange)'), without);
  one(sw('const again = report;', 'again("change", onChange)'), without);
  one(sw('const f = (report: (x: unknown) => unknown) => report("change", onChange);', 'f((x) => x)'), without);
  one(sw('const cb = onChange;', 'report("change", cb)'), without);
  one(sw('', '() => onChange?.(!on)'), without);
  one(sw('', '{ ...{ onChange } }.onChange'), without);
  one(sw('const { report: rep } = useOther();', 'rep("change", onChange)'), without);
  one(sw('', 'report.call(null, "change", onChange)'), without);
  ok(sw('', 'report("change", () => onChange(!on))'));
  ok(sw('', 'onChange && report("change", onChange)'));
  // Review 2, finding 6: (onChange ?? (() => {}))(!on) in Switch ran the callback without the gate:
  // || and ?? were taken as tests, but they hand their left on. A callback is used only as listed.
  for (const press of ['() => (onChange ?? (() => {}))(!on)', '() => (onChange || (() => {}))(!on)', 'onChange ?? (() => {})', 'onChange || undefined',
    '(on ? onChange : undefined)', '() => (0, onChange)(!on)', '() => [onChange][0](!on)', 'report("change", () => { saved = onChange; })', 'report("change", () => keep(onChange))',
    'report("change", () => onChange.call(null, !on))', 'Boolean(onChange) ? report("change", onChange) : undefined', '() => { const f = onChange!; f(!on); }', '`${onChange}`']) one(sw('let saved: unknown; const keep = (x: unknown) => x;', press), without);
  ok(sw('', 'report("change", () => onChange(!on))'));
  ok(sw('', 'onChange ? report("change", onChange) : undefined'));
  ok(sw('', `report("change", () => { if (!onChange) return; onChange(!on); })`));
  ok(sw('', `typeof onChange === 'function' ? report("change", onChange) : undefined`));
  ok(sw('const g = useGated(gate);', 'g.report("change", onChange)').replace('{() => <AriaSwitch', '{() => <Guarded guard={g.guard}><AriaSwitch').replace(' />}</Reasoned>', ' /></Guarded>}</Reasoned>'));
  ok(sw('', 'rep("change", onChange)', "import { useGated as gated } from './control.tsx';\n").replace('useGated(gate)', 'gated(gate)').replace('const { isDisabled, reason, report, guard }', 'const { isDisabled, reason, report: rep, guard }'));
  // useGated is the kit's: a local one of that name holds nothing
  one(sw('', 'report("change", onChange)', 'const useGated = (g: unknown) => ({ isDisabled: false, reason: null, report: (f: unknown) => f, guard: {} });\n'), /<AriaSwitch> is a control with no guard/);
  one(sw('', 'report("change", onChange)', "import { useGated } from './fake.ts';\n"), /<AriaSwitch> is a control with no guard/);
  // the stepper's: the step handed to usePressRepeat with a gate's take
  const stepper = (take: string) => `export function Stepper({ onChange, ...gate }: StepperProps) {
  const { report, guard } = useGated(gate);
  const lessGate = useGated({ disabled: null });
  const less = usePressRepeat((r) => r(onChange)(1), lessGate.inert, ${take});
  return <Reasoned reason={null} guard={guard}><Guarded guard={lessGate.guard}><AriaButton {...less} /></Guarded></Reasoned>;
}`;
  ok(stepper('lessGate.take'));
  one(stepper('other.take'), without);
  one(stepper('() => (f: unknown) => f'), without);
  // useRangeInput, with the gate's report beside the callbacks
  const range = (args: string) => `export function Slider({ onChange, ...gate }: SliderProps) {
  const { report, guard } = useGated(gate);
  const { gripProps } = useRangeInput(${args});
  return <Reasoned reason={null} guard={guard}><div {...gripProps} /></Reasoned>;
}`;
  ok(range('{ report, onChange }'));
  one(range('{ onChange }'), without);
  one(range('{ report: (f: unknown) => f, onChange }'), without);
  one(range('{ report, onChange }').replace('useRangeInput(', 'useOtherInput('), without);
  // the guard: placed, and used nowhere else
  one(sw('const g = guard;', 'report("change", onChange)').replace('guard={guard}', 'guard={g}'), /used other than placed/);
  one(sw('keep(guard);', 'report("change", onChange)'), /used other than placed/);
  // the rest of the props goes only to useGated
  one(sw('', 'report("change", onChange)').replace('<AriaSwitch isSelected={on}', '<AriaSwitch {...gate} isSelected={on}'), /the rest of its props \(gate\) goes elsewhere/);
  // a spread the rule cannot read is a control
  one(`export function Plain({ more }: P) { return <div {...more} />; }`, /Plain: <div> is a control with no guard/);
  assert.deepEqual(guardProblems('src/kit/X.tsx', "export function Plain({ live }: P) { return <div {...(live ? { role: 'status' } : {})} />; }"), [], 'a spread read where written, with no handler');
  one("export function Plain({ f }: P) { return <div {...{ onClick: f }} />; }", /Plain: <div> is a control with no guard/);
  one("export function Plain({ f }: P) { return <div {...{ ['on' + 'Click']: f }} />; }", /Plain: <div> is a control with no guard/);
});

// Review 2 (nonblocking): parseTrees bound every tree still unbound before the next read, even trees
// the caller had dropped. Each tree now binds in its own snapshot when first asked, however late.
test('a tree binds its names when first asked, after later reads too', () => {
  const a = parseTree('a.ts', 'const x = 1;\nexport const y = x;');
  const b = parseTree('b.ts', 'const x = 2;\nexport const z = x;');
  parseTree('c.ts', 'export {};');
  for (const t of [a, b]) {
    const ids = t.all.filter((n) => idText(n) === 'x');
    assert.equal(ids.length, 2);
    assert.equal(t.decl(ids[1]!), ids[0]!.parent, `${t.file}: x is bound to its own declaration`);
  }
});

// K2c, after K2b review 1, M1: a completed press runs the handler shown when it went down (kit/shown.ts), matched by
// the name its report gives. So each report is made in the control's render (a Reasoned's children draw in it), with
// a name written there, once: a report made inside a function is made at an event, in no render, and a row's in a
// .map would write one name over the others.
test("a control reports each handler in its render, by a name of its own", () => {
  const problems = (body: string, press: string) =>
    guardProblems('src/kit/X.tsx', `export function Switch({ on, onChange, onAway, ...gate }: SwitchProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  ${body}
  return <Reasoned reason={reason} guard={guard}>{() => <AriaSwitch isSelected={on} onPress={${press}} />}</Reasoned>;
}`);
  assert.deepEqual(problems('', `report('change', () => onChange(!on))`), [], 'in the render, inside the Reasoned that draws it');
  assert.deepEqual(problems(`const change = report('change', onChange);`, '() => change(!on)'), [], 'made in the render, called at the event');
  const one = (body: string, press: string, why: RegExp) => {
    const p = problems(body, press);
    assert.equal(p.length, 1, `${body} ${press}\n${p.join('\n') || 'passed'}`);
    assert.match(p[0] ?? '', why);
  };
  one('', `() => report('change', onChange)(!on)`, /report\('change'\) is made inside a function, at an event, in no render/);
  one(`const rows = [1, 2].map((i) => report('change', () => onChange(i)));`, 'rows[0]', /report\('change'\) is made inside a function/);
  one(`const name = 'change'; const change = report(name, onChange);`, 'change', /names its handler with a string written there/);
  one(`const a = report('change', onChange); const b = report('change', () => onChange(!on));`, 'a', /report\('change'\) is made twice/);
  // Two names, one handler each, pass; the same name on two gates is each gate's own.
  assert.deepEqual(problems(`const a = report('change', onChange); const b = report('away', onAway);`, 'a'), []);
});

// Decision 34 (K2d): a render writes nothing an event can reach.
test('a component or hook writes no member and calls no listed mutator in its render, outside a nested function', async () => {
  const { renderWriteProblems } = await import('./style.ts');
  const { parseTree } = await import('./ast.ts');
  const read = (src: string) => renderWriteProblems('src/kit/X.tsx', parseTree('src/kit/X.tsx', src));
  assert.match(read('export function Box({ v }: { v: number }) { const r = useRef(v); r.current = v; return null; }').join('\n'), /Box: r.current is written in the render/);
  assert.match(read('export function useThing(v: number) { const o = useMemo(() => ({ a: 0 }), []); o.a = v; }').join('\n'), /useThing: o.a is written in the render/);
  assert.match(read('export function Box() { gestures.draw(seen, true); return null; }').join('\n'), /gestures.draw is called in the render/);
  assert.match(read('export const Box = () => { const r = useRef(0); r.current += 1; return null; };').join('\n'), /Box: r.current is written/);
  // Allowed: a ref's first value, a write in an effect or a handler, a local's own field, a function not a component.
  assert.deepEqual(read('export function Box({ v }: { v: number }) { const r = useRef<number | null>(null); r.current ??= v; useLayoutEffect(() => { r.current = v; }); const go = () => { r.current = 0; }; return null; }'), []);
  assert.deepEqual(read('function helper(o: { a: number }) { o.a = 1; }'), []);
  assert.deepEqual(read("export function Renders() { (window as any).x = 1; return null; }").length, 1, 'the kit fixture is refused unless listed');
});

// K2d review 1, S1: a callback run during the render writes in the render too; ++, -- and delete write; and a
// module's own names are written by no render (the reviewer's plants first).
test('a render write is found in a callback the render runs, as ++ or delete, and on a module name', async () => {
  const { renderWriteProblems } = await import('./style.ts');
  const { parseTree } = await import('./ast.ts');
  const read = (src: string) => renderWriteProblems('src/kit/X.tsx', parseTree('src/kit/X.tsx', src)).join('\n');
  // The reviewer's three.
  assert.match(read('export function usePressRepeat(step: () => void) { const latest = useRef(step); useMemo(() => { latest.current = step; }, [step]); }'), /latest.current is written in the render/);
  assert.match(read('export function Box() { const r = useRef(0); r.current++; return null; }'), /r.current is written in the render/);
  assert.match(read('let latest = 0;\nexport function Box({ v }: { v: number }) { latest = v; return null; }'), /latest \(the module's\) is written in the render/);
  // Their kin: a row's function in a .map, a state's initializer, useSyncExternalStore's getSnapshot, a JSX child, delete.
  assert.match(read('export function Box({ xs }: { xs: number[] }) { const r = useRef(0); return xs.map((x) => { r.current = x; return null; }); }'), /r.current is written/);
  assert.match(read('export function Box() { const r = useRef(0); const [s] = useState(() => { r.current = 1; return 0; }); return s; }'), /r.current is written/);
  assert.match(read('export function Box() { const r = useRef(0); useSyncExternalStore(() => () => {}, () => { r.current = 1; return 0; }); return null; }'), /r.current is written/);
  assert.match(read('export function Box() { const r = useRef({ a: 1 }); delete r.current.a; return null; }'), /r.current.a is written/);
  // Later: an effect, a handler, a subscription (useSyncExternalStore's subscribe, an on… call), a stored function,
  // a callback of an object, a timer; and a local the function made itself.
  assert.equal(read('export function Box() { const r = useRef(0); useEffect(() => { r.current = 1; }); const go = () => { r.current = 2; }; return <b onClick={() => { r.current = 3; }} />; }'), '');
  assert.equal(read('export function Box({ s }: { s: { onMove(f: () => void): () => void } }) { const n = useRef(0); useSyncExternalStore((fn) => s.onMove(() => { n.current++; fn(); }), () => n.current); return null; }'), '');
  assert.equal(read('export function Box() { const r = useRef(0); useSetting(0, { send: () => { r.current = 1; } }); setTimeout(() => { r.current = 2; }, 1); return null; }'), '');
  assert.equal(read('export function useM() { return useMemo(() => { const ctx = make(); ctx.font = "x"; return ctx; }, []); }'), '');
});

// FX2's merge (S1's last plant): a component wrapped in memo was never read; main's Stack wrote menuAnchor.current
// in its render, unflagged. Every wrapper form is read, and one the rule does not know is refused.
test('a component wrapped in memo or forwardRef, bound by a const, an assignment or a default export, is read; an unknown wrapper is refused', async () => {
  const { renderWriteProblems } = await import('./style.ts');
  const { parseTree } = await import('./ast.ts');
  const read = (src: string) => renderWriteProblems('src/kit/X.tsx', parseTree('src/kit/X.tsx', src)).join('\n');
  const body = '{ const r = useRef(0); r.current = 1; return null; }';
  assert.match(read(`export const Stack = memo(function Stack() ${body});`), /Stack: r.current is written in the render/);
  assert.match(read(`export const Field = forwardRef(function Field(p, ref) ${body});`), /Field: r.current is written/);
  assert.match(read(`export const Both = React.memo(React.forwardRef((p, ref) => ${body}));`), /Both: r.current is written/);
  assert.match(read(`let Late;\nLate = memo(function Late() ${body});`), /Late: r.current is written/);
  assert.match(read(`export default memo(function Panel() ${body});`), /Panel: r.current is written/);
  assert.match(read(`export const Odd = observer(function Odd() ${body});`), /Odd: a component wrapped in observer is not read for render writes/);
  // A loader (the component is read in its own file) and a constant are not components to read.
  assert.equal(read("const Page = lazy(() => import('./Page.tsx'));\nconst TICKS = Array.from({ length: 4 }, (_, i) => i);"), '');
});

// K2d review 3, S1: an object is the render's own only when it is made there; a stored callback the render runs
// writes in the render; an unknown wrapper is refused wherever a component sits (the reviewer's plants first).
test('K2d review 3, S1: an alias of a ref, React.useRef, a stored callback run in the render, and observer are each caught', async () => {
  const { renderWriteProblems } = await import('./style.ts');
  const { parseTree } = await import('./ast.ts');
  const read = (src: string) => renderWriteProblems('src/phone/C.tsx', parseTree('src/phone/C.tsx', src)).join('\n');
  // The reviewer's five.
  assert.match(read('function C({ value }: { value: number }) { const ref = useRef(0); const alias = ref; alias.current = value; return null; }'), /C: alias.current is written in the render/);
  assert.match(read('function C({ value }: { value: number }) { const ref = React.useRef(0); ref.current = value; return null; }'), /C: ref.current is written in the render/);
  assert.match(read('function C({ value }: { value: number }) { const ref = useRef(0); const write = () => { ref.current = value; }; write(); return null; }'), /C: ref.current is written in the render/);
  assert.match(read('export default observer(() => { ref.current = value; return null; });'), /Default: a component wrapped in observer is not read/);
  assert.match(read('const Control = memo(observer(() => { ref.current = value; return null; }));'), /Control: a component wrapped in observer is not read/);
  // Their kin: a member of a ref, a parameter, a stored callback handed to a row's map or useMemo, one stored
  // callback run by another the render runs, a camelCase const inside memo.
  assert.match(read('function C({ value }: { value: number }) { const ref = useRef({ a: 0 }); const inner = ref.current; inner.a = value; return null; }'), /inner.a is written/);
  assert.match(read('function C({ box }: { box: { a: number } }) { box.a = 1; return null; }'), /box.a is written/);
  assert.match(read('function C({ xs }: { xs: number[] }) { const ref = useRef(0); const row = (x: number) => { ref.current = x; return null; }; return xs.map(row); }'), /ref.current is written/);
  assert.match(read('function C() { const ref = useRef(0); const make = () => { ref.current = 1; return 0; }; const v = useMemo(make, []); return v; }'), /ref.current is written/);
  assert.match(read('function C() { const ref = useRef(0); const a = () => { ref.current = 1; }; const b = () => { a(); }; b(); return null; }'), /ref.current is written/);
  assert.match(read('export const x = memo(observer(function inner() { return null; }));'), /x: a component wrapped in observer/);
  // Still allowed: an object, array or new made there, a non-hook call's value, a stored callback run later (an
  // event, an effect, a report), one handed to a deferring call, and a camelCase const given to another call.
  assert.equal(read('function C({ v }: { v: number }) { const o = { a: 0 }; o.a = v; const xs = [0]; xs[0] = v; const m = new Map(); m.size; const ctx = make(); ctx.font = "x"; return null; }'), '');
  assert.equal(read('function C() { const ref = useRef(0); const go = () => { ref.current = 1; }; useEffect(go); useEffect(() => { go(); }); const on = gate.report("x", go); return <b onClick={go} onKeyDown={() => go()} />; }'), '');
  assert.equal(read('const handler = debounce(() => { x.y = 1; }, 10);'), '');
});

// K2e, FX2's review: createSetting's shown() wrote known in the render, unseen. A render calls only the kit
// objects' methods listed as reads, and each listed read writes nothing outside itself.
test("a render calls only listed reads of the kit's own objects, and a listed read writes nothing", async () => {
  const { renderWriteProblems, renderReadProblems, factoryMethods } = await import('./style.ts');
  const { parseTree, parseTrees } = await import('./ast.ts');
  // The plant: shown() as it was, assigning known.
  const kit = (shown: string) => parseTrees([['src/kit/setting.ts', `export function createSetting() { let known; return { shown: (server) => { ${shown} }, claim() { known = 1; } }; }`]]);
  const read = (src: string) => renderReadProblems(new Map(kit(src).map((t) => [t.file, t])), { shown: 'a read' }).join('\n');
  assert.match(read('known = server; return server;'), /shown: known is written in a method a render calls/);
  assert.equal(read('return server;'), '');
  assert.match(renderReadProblems(new Map(kit('return 1;').map((t) => [t.file, t])), { shown: 'a read', gone: 'x' }).join('\n'), /RENDER_READS lists gone/);
  // The render side: a direct call of a factory's method not listed is refused; one in a handler is not the render's.
  const methods = new Set(factoryMethods(kit('return 1;')[0]!).map((m) => m.name));
  assert.deepEqual([...methods].sort(), ['claim', 'shown']);
  const render = (body: string) => renderWriteProblems('src/kit/useX.ts', parseTree('src/kit/useX.ts', `export function useX(s: { claim(): void; shown(v: number): number }) { ${body} }`), methods).join('\n');
  assert.match(render('s.claim(); return null;'), /useX: s.claim is called in the render, and claim is a method of the kit's own objects/);
  assert.equal(render('const v = s.shown(1); return () => s.claim();'), '');
  // A map the render made itself is its own, whatever its method is named (FX2's merge: LooksPanel's on.set).
  assert.equal(render('const on = new Map(); on.claim(); return null;'), '');
});

// Decision 36 (K2e; review 1, M3): only the kit's stepped-value code makes an adjustment identity, read by capability.
test('an adjustment is made only by the kit stepped-value code: by any name, a namespace, a re-export or a capability handed on', async () => {
  const { adjustmentProblems } = await import('./style.ts');
  const { parseTrees } = await import('./ast.ts');
  const read = (files: [string, string][], adjusters: Record<string, string> = { 'src/kit/Dial.tsx': 'keys' }) => adjustmentProblems(new Map(parseTrees(files).map((t) => [t.file, t])), adjusters).join('\n');
  const dial: [string, string] = ['src/kit/Dial.tsx', "import { useAdjustment } from './useAdjustment.ts';\nexport function Dial() { const a = useAdjustment([]); return null; }"];
  assert.equal(read([dial]), '', 'a listed control calls it');
  // The reviewer's two: an alias, and a namespace with a property access.
  assert.match(read([dial, ['src/phone/Card.tsx', "import { useAdjustment as useVisit } from '../kit/useAdjustment.ts';\nexport function Card() { const a = useVisit([]); return null; }"]]), /Card.tsx:1: useAdjustment: only the kit's stepped-value code/);
  assert.match(read([dial, ['src/phone/Card.tsx', "import * as adjustment from '../kit/adjustment.ts';\nconst a = adjustment.createAdjustment(() => 'outside');"]]), /Card.tsx:1: import \* from adjustment.ts/);
  // A capability re-exported, and one handed on where it may be imported.
  assert.match(read([dial, ['src/kit/index.ts', "export { useAdjustment as useVisit } from './useAdjustment.ts';"]]), /index.ts:1: useAdjustment: re-exported from useAdjustment.ts/);
  assert.match(read([dial, ['src/kit/index.ts', "export * from './adjustment.ts';"]]), /index.ts:1: export \*: re-exported from adjustment.ts/);
  assert.match(read([['src/kit/Dial.tsx', "import { useAdjustment } from './useAdjustment.ts';\nexport const take = useAdjustment;\nexport function Dial() { useAdjustment([]); return null; }"]]), /Dial.tsx:2: useAdjustment: handed on/);
  // The other two capabilities outside their own place; their types are free.
  assert.match(read([dial, ['src/app/Undo.tsx', "import { noteCommand } from '../kit/adjustment.ts';\nnoteCommand('x');"]]), /Undo.tsx:1: noteCommand/);
  assert.match(read([dial, ['src/phone/Card.tsx', "import { createAdjustment as make } from '../kit/adjustment.ts';\nconst a = make(() => 'x');"]]), /Card.tsx:1: createAdjustment/);
  assert.equal(read([dial, ['src/phone/Card.tsx', "import type { StepMeta } from '../kit/useAdjustment.ts';\nimport { type Adjustment, isStepKey } from '../kit/adjustment.ts';\nexport const k = isStepKey;"]]), '', 'types and isStepKey are free');
  // A listing whose file imports none is stale.
  assert.match(read([['src/kit/Other.tsx', 'export const x = 1;']]), /ADJUSTERS lists src\/kit\/Dial.tsx, which imports no useAdjustment/);
});

// K2e review 2, M3r: a dynamic import() of the adjustment's modules, whatever is taken from it, is refused outside them.
test('an adjustment capability taken by a dynamic import() is refused, destructured, by property or kept whole', async () => {
  const { adjustmentProblems } = await import('./style.ts');
  const { parseTrees } = await import('./ast.ts');
  const read = (src: string) => adjustmentProblems(new Map(parseTrees([['src/kit/Dial.tsx', "import { useAdjustment } from './useAdjustment.ts';\nexport function Dial() { useAdjustment([]); return null; }"], ['src/phone/Card.tsx', src]]).map((t) => [t.file, t])), { 'src/kit/Dial.tsx': 'keys' }).join('\n');
  // The reviewer's probe.
  assert.match(read("export async function outside() {\n  const { createAdjustment } = await import('../kit/adjustment.ts');\n  return createAdjustment(() => 'outside');\n}"), /Card.tsx:2: import\(\) of adjustment.ts/);
  assert.match(read("export async function f() { return (await import('../kit/useAdjustment.ts')).useAdjustment; }"), /Card.tsx:1: import\(\) of useAdjustment.ts/);
  assert.match(read("export async function f(m: string) { return import(m); }"), /Card.tsx:1: import\(\) with a module named by an expression/);
  assert.equal(read("export async function f() { return import('../app/other.ts'); }"), '', 'another module, by a literal');
});
