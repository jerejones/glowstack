// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The tokens hold the design's promises: text at 4.5 to 1 or better on
// every surface it is drawn on, disabled and out-of-date text included;
// edges, tracks and the focus ring at 3 to 1; six type styles, none under
// 12 px; motion off under reduced motion. And they are the values slice
// M1a left in the mockup system's ui.css and desk.css.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contrast, over, parseColor, readCss, resolve, rootTokens, tokenColor, type CssItem, type RGBA } from './tokens.ts';

type CssBlock = Extract<CssItem, { kind: 'block' }>;

const css = readFileSync(join(import.meta.dirname, '../src/styles/tokens.css'), 'utf8');
const tokens = rootTokens(css);

function color(name: string): RGBA {
  const c = tokenColor(tokens, name);
  assert.ok(c, `${name} is a color`);
  return c;
}

/** on gives the opaque color of a token drawn over a stack of surfaces, bottom first. */
function on(...names: string[]): RGBA {
  const [first, ...rest] = names;
  let c = color(first ?? '--bg');
  assert.equal(c.a, 1, `${first} is opaque, to be drawn on`);
  for (const n of rest) c = over(color(n), c);
  return c;
}

function atLeast(min: number, fg: string, ...surface: string[]) {
  const ratio = contrast(on(...surface, fg), on(...surface));
  assert.ok(ratio >= min, `${fg} on ${surface.join(' + ')}: ${ratio.toFixed(2)} to 1, under ${min}`);
}

const SURFACES = ['--bg', '--s1', '--s2', '--s3'];

test('the values M1a left in ui.css and desk.css, and --off-dot from M1b', () => {
  const want: Record<string, string> = {
    '--bg': '#0a0908', '--s1': '#141210', '--s2': '#1c1916', '--s3': '#27231f',
    '--line': 'rgba(255, 236, 214, 0.09)', '--line2': 'rgba(255, 236, 214, 0.16)',
    '--t1': '#f4eee6', '--t2': '#b5ab9e', '--t3': '#968d82',
    '--edge': '#787168', '--track': '#787168', '--real-busy': '#cdc1ae', '--idle': '#968d82',
    '--dis-fill': '#141210', '--dis-text': '#968d82', '--dis-edge': 'rgba(255, 236, 214, 0.16)',
    '--dis-chosen-fill': '#27231f', '--dis-chosen-text': '#b5ab9e',
    '--real': '#fff1dc', '--screen': '#a3bcff', '--screen-bg': 'rgba(128, 156, 255, 0.11)',
    '--screen-line': 'rgba(163, 188, 255, 0.42)', '--warn': '#ffb224', '--warn-bg': 'rgba(255, 178, 36, 0.1)',
    '--bad': '#ff6f61', '--ok': '#7ad69a',
    // literals inside rules in ui.css and desk.css, now named
    '--on-real': '#17120b', '--on-chosen': '#15110b', '--on-warn': '#1c1200', '--trough': '#0d0c0a',
    '--unlit': '#3a352f', '--lit': '#ffb62e', '--lit-warm': '#ffd9a8', '--off-dot': '#6a635a', '--blueprint': '#7684a6', '--panel': 'rgba(20, 18, 16, 0.94)',
    '--bad-bg': 'rgba(255, 111, 97, 0.1)', '--bad-line': 'rgba(255, 111, 97, 0.4)',
    '--hatch': 'rgba(140, 154, 190, 0.55)', '--hatch-line': 'rgba(140, 154, 190, 0.8)',
    '--on-picture': 'rgba(10, 9, 8, 0.78)', '--real-glow': 'rgba(255, 220, 170, 0.22)',
    '--knob-ring': 'rgba(10, 9, 8, 0.55)', '--knob-dot': 'rgba(23, 18, 11, 0.28)', '--shadow': 'rgba(0, 0, 0, 0.6)',
    '--grab': 'rgba(255, 255, 255, 0.22)', '--bar': 'rgba(10, 9, 8, 0.86)', '--wash': 'rgba(255, 241, 220, 0.05)',
    '--screen-wash': 'rgba(128, 156, 255, 0.05)', '--screen-wash-end': 'rgba(128, 156, 255, 0.012)',
    // .stale and .held step their text down: the literals of that rule
    '--step-t1': '#b5ab9e', '--step-t2': '#968d82',
  };
  for (const [name, value] of Object.entries(want)) assert.equal(tokens.get(name), value, name);
  assert.equal(resolve(tokens, 'var(--focus)'), '#fff1dc', 'focus is the warm --real');
  assert.equal(tokens.get('--focus-width'), '2px');
  assert.equal(tokens.get('--focus-offset'), '3px');
});

test('text tokens are opaque', () => {
  for (const t of ['--t1', '--t2', '--t3', '--dis-text', '--dis-chosen-text', '--step-t1', '--step-t2', '--on-real', '--on-chosen', '--on-warn', '--real', '--screen', '--warn', '--bad', '--ok']) {
    assert.equal(color(t).a, 1, t);
  }
});

test('text reads at 4.5 to 1 on every surface it is drawn on', () => {
  for (const s of SURFACES) for (const t of ['--t1', '--t2', '--t3']) atLeast(4.5, t, s);
  // a stale or held region: one step down, on any surface
  for (const s of SURFACES) for (const t of ['--step-t1', '--step-t2']) atLeast(4.5, t, s);
  // disabled words, on the page, on a card, on the flat fill; the chosen one in a disabled group
  for (const s of ['--bg', '--s1', '--dis-fill']) atLeast(4.5, '--dis-text', s);
  atLeast(4.5, '--dis-chosen-text', '--dis-chosen-fill');
  // words on fills
  atLeast(4.5, '--on-real', '--real');
  atLeast(4.5, '--on-real', '--real-busy');
  atLeast(4.5, '--on-chosen', '--t1');
  atLeast(4.5, '--on-warn', '--warn');
  // meaning colors on the page and on their own washes
  for (const s of ['--bg', '--s1', '--s2']) for (const t of ['--real', '--screen', '--warn', '--bad', '--ok']) atLeast(4.5, t, s);
  atLeast(4.5, '--screen', '--bg', '--screen-bg');
  atLeast(4.5, '--screen', '--s1', '--screen-bg');
  atLeast(4.5, '--warn', '--bg', '--warn-bg');
  atLeast(4.5, '--warn', '--s1', '--warn-bg');
  atLeast(4.5, '--t1', '--bg', '--bad-bg');
  // washes: primary, secondary and meaning colors on any wash over any surface; the quietest
  // text only on a wash over --bg or --s1 (review 1 of F1b, S8)
  for (const wash of ['--screen-bg', '--warn-bg', '--bad-bg']) {
    for (const s of SURFACES) {
      for (const t of ['--t1', '--t2', '--step-t1', '--real', '--screen', '--warn', '--bad', '--ok']) atLeast(4.5, t, s, wash);
    }
    for (const s of ['--bg', '--s1']) for (const t of ['--t3', '--step-t2', '--dis-text']) atLeast(4.5, t, s, wash);
  }
  // a floating panel
  for (const t of ['--t1', '--t2', '--t3']) atLeast(4.5, t, '--bg', '--panel');
});

test('edges, tracks and the focus ring reach 3 to 1', () => {
  for (const s of SURFACES) {
    atLeast(3, '--edge', s);
    atLeast(3, '--track', s);
    atLeast(3, '--focus', s);
  }
  // the filled part of a slider against its track
  assert.ok(contrast(color('--t1'), color('--track')) >= 3, 'slider fill on its track');
  // a chip on a picture: its edge against its own fill, over the dark house
  atLeast(3, '--edge', '--bg', '--on-picture');
});

// Slice F6: pointer-over and pressed are surfaces one tone up or down, so the
// words on each are drawn at the same contrast rules as at rest.
test('pointer-over and pressed keep their words at 4.5 to 1', () => {
  for (const t of ['--t1', '--t2']) atLeast(4.5, t, '--s4');
  for (const s of ['--real-hover', '--real-press']) atLeast(4.5, '--on-real', s);
  for (const s of ['--chosen-hover', '--chosen-press']) atLeast(4.5, '--on-chosen', s);
  for (const s of SURFACES) for (const w of ['--screen-hover', '--screen-press']) atLeast(4.5, '--screen', s, w);
  for (const s of ['--warn-hover', '--warn-press']) atLeast(4.5, '--on-warn', s);
  // the warm line: real light's color on its own wash
  for (const s of ['--bg', '--s1', '--s2']) atLeast(4.5, '--real', s, '--real-bg');
  // the outline of a pill that needs you, on the surfaces a pill sits on
  for (const s of ['--bg', '--s1', '--s2']) atLeast(3, '--warn-line', s);
  // the light path's warm line and its nodes (Why.module.css), an edge that carries meaning: where the light flows
  for (const s of SURFACES) atLeast(3, '--lit', s);
});

test('the control heights and icon sizes F1b.7 left to the kit', () => {
  const want: Record<string, string> = {
    '--h-btn': '52px', '--h-btn-md': '44px', '--h-btn-sm': '36px', '--h-chip': '32px', '--h-row': '52px', '--h-row-sm': '40px',
    '--icon-s': '18px', '--icon': '22px', '--icon-l': '26px', '--icon-stroke': '1.75', '--icon-xs': '14px', '--icon-xs-stroke': '2.5',
    '--pic-off-filter': 'grayscale(1)', '--pic-off-opacity': '0.5', '--pic-covered-opacity': '0.5',
    '--pic-unwired-opacity': '0.32', '--pic-glow-opacity': '0.38',
  };
  for (const [name, value] of Object.entries(want)) assert.equal(tokens.get(name), value, name);
  assert.equal(tokens.get('--hit-phone'), '44px');
});

test("a disabled Button's label reads at 4.5 to 1 against its fill, in every tone (WR43)", () => {
  // Filled when enabled (main, gray, cool, warn): its fill is --dis-fill, the same over any surface.
  atLeast(4.5, '--dis-text', '--dis-fill');
  // Outlined (pill) and quiet: no fill, so the label is read on whatever surface the button sits on, the lightest
  // (--s3) included, and on a floating panel.
  for (const s of SURFACES) atLeast(4.5, '--dis-text', s);
  atLeast(4.5, '--dis-text', '--bg', '--panel');
  // Its icon is the label's color (Button.module.css), so it is held by the same numbers.
});

test('disabled is quieter than resting', () => {
  // The hairline of a disabled outline is well under the resting edge, and the
  // disabled words well under the resting words: the two are not confused.
  const page = on('--bg');
  assert.ok(contrast(on('--bg', '--dis-edge'), page) < contrast(color('--edge'), page) / 2);
  assert.ok(contrast(color('--dis-text'), page) < contrast(color('--t1'), page) / 2);
});

test('the radii are the scale the mockups use', () => {
  const radii = [...tokens].filter(([k]) => k.startsWith('--radius-')).map(([k, v]) => `${k}=${v}`);
  assert.deepEqual(radii, ['4', '6', '8', '10', '12', '14', '16', '20', '24', '28'].map((n) => `--radius-${n}=${n}px`).concat('--radius-pill=999px'));
});

// The one named exception to the six (P6b): Eyes up's number, 96 px, and its percent sign, 44 px,
// read at arm's length in the street. Decided in that slice, used nowhere else.
// The second (W3a, as P6b's): Calibrate's pad numerals, 34 and 20 px, read with one thumb in the dark.
const EYES = ['--type-eyes-size', '--type-eyes-line', '--type-eyespct-size', '--type-eyespct-line', '--type-pad-size', '--type-pad-line', '--type-pad10-size', '--type-pad10-line'];

test('the named exceptions: Eyes up\'s number and its percent sign, and Calibrate\'s pad numerals, in rem', () => {
  assert.deepEqual(EYES.map((k) => tokens.get(k)), ['6rem', '6.25rem', '2.75rem', '2.75rem', '2.125rem', '2.5rem', '1.25rem', '1.5rem']);
});

test('six type styles, in rem, none under 12 px, three weights', () => {
  const sizes = [...tokens].filter(([k]) => /^--type-[\w]+-size$/.test(k) && !EYES.includes(k));
  assert.deepEqual(sizes.map(([k]) => k), ['--type-d1-size', '--type-d2-size', '--type-h-size', '--type-b-size', '--type-m-size', '--type-cap-size']);
  const px = sizes.map(([, v]) => {
    const m = /^([\d.]+)rem$/.exec(v);
    assert.ok(m?.[1], `${v} is in rem`);
    return Number(m[1]) * 16;
  });
  assert.deepEqual(px, [30, 22, 17, 15, 13, 12]); // the design's six
  for (const [k, v] of tokens) if (/^--type-\w+-line$/.test(k)) assert.match(v, /^[\d.]+rem$/, k);
  assert.deepEqual(['--weight-regular', '--weight-semibold', '--weight-bold'].map((w) => tokens.get(w)), ['400', '600', '700']);
});

test('Eyes up\'s night colors: opaque words at 4.5 to 1 on its screen and its buttons', () => {
  for (const t of ['--night-t1', '--night-t2']) {
    assert.equal(color(t).a, 1, t);
    atLeast(4.5, t, '--night');
    atLeast(4.5, t, '--night-s');
  }
});

test('every motion token is 0s under reduced motion', () => {
  const durations = [...tokens].filter(([k]) => k.startsWith('--dur-')).map(([k]) => k);
  assert.ok(durations.length >= 5);
  const reduced = reducedRoot();
  for (const d of durations) assert.equal(reduced.get(d), '0s', d);
  assert.equal(reduced.get('--press-scale'), '1');
});

/** reducedRoot: the custom properties tokens.css's :root sets under @media (prefers-reduced-motion: reduce), read with readCss. */
function reducedRoot(): Map<string, string> {
  const media = readCss(css).filter((it): it is CssBlock => it.kind === 'block' && it.prelude === '@media (prefers-reduced-motion: reduce)');
  assert.equal(media.length, 1, 'one reduced-motion block');
  const roots = media[0]!.items.filter((it): it is CssBlock => it.kind === 'block' && it.prelude === ':root');
  assert.equal(roots.length, 1, 'one :root inside it');
  const out = new Map<string, string>();
  for (const d of roots[0]!.items) if (d.kind === 'decl') out.set(d.name, d.value);
  return out;
}

test('parseColor and contrast', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('#0000'), { r: 0, g: 0, b: 0, a: 0 });
  assert.deepEqual(parseColor('rgba(10, 9, 8, 0.5)'), { r: 10, g: 9, b: 8, a: 0.5 });
  assert.deepEqual(parseColor('rgb(10 9 8 / 50%)'), { r: 10, g: 9, b: 8, a: 0.5 });
  assert.equal(parseColor('red'), null);
  assert.equal(contrast(parseColor('#000') as RGBA, parseColor('#fff') as RGBA), 21);
  // M1a's figures
  assert.equal(contrast(color('--t1'), color('--bg')).toFixed(2), '17.26');
  assert.equal(contrast(color('--t3'), color('--s3')).toFixed(2), '4.77');
  assert.equal(contrast(color('--edge'), color('--s3')).toFixed(2), '3.24');
});

// Review 2 of F1b, S1: the file holds the one :root block and the reduced-motion
// block and nothing else, and the type is exactly what the design names.
test('tokens.css holds the tokens and nothing else', () => {
  const items = readCss(css);
  // the top-level blocks, by their selector or at-rule, and nothing else at the top
  assert.deepEqual(items.map((it) => (it.kind === 'block' ? it.prelude : `${it.kind}: ${it.kind === 'decl' ? it.name : it.text}`)), [':root', '@media (prefers-reduced-motion: reduce)']);
  // every declaration in the file is a custom property, and nothing else is in a block
  const walk = (list: readonly CssItem[]): void => {
    for (const it of list) {
      if (it.kind === 'decl') assert.match(it.name, /^--/, `${it.name} in tokens.css`);
      else if (it.kind === 'statement') throw new Error(`${it.text} in tokens.css is not a declaration`);
      else walk(it.items);
    }
  };
  walk(items);
  // the reduced-motion block sets only durations and the pressed scale
  for (const k of reducedRoot().keys()) assert.match(k, /^--(?:dur-[\w-]+|press-scale)$/, `${k} under reduced motion`);
  // exactly six sizes, six lines, three weights, two families, and nothing else of the type
  const type = [...tokens.keys()].filter((k) => /^--(?:type-|weight-|text$|display$)/.test(k) && !EYES.includes(k));
  assert.deepEqual(type.sort(), [
    '--display', '--text',
    '--type-b-line', '--type-b-size', '--type-cap-line', '--type-cap-size', '--type-cap-tracking',
    '--type-d1-line', '--type-d1-size', '--type-d1-tracking', '--type-d2-line', '--type-d2-size', '--type-d2-tracking',
    '--type-h-line', '--type-h-size', '--type-m-line', '--type-m-size',
    '--weight-bold', '--weight-regular', '--weight-semibold',
  ]);
  const lines = [...tokens].filter(([k]) => /-line$/.test(k) && k.startsWith('--type-') && !EYES.includes(k)).map(([, v]) => Number(/^([\d.]+)rem$/.exec(v)?.[1]) * 16);
  assert.deepEqual(lines, [34, 28, 22, 20, 18, 16]);
});

// Review 3 of F1b, S5: inside tokens.css too, every var() names a token.
test('every var() in tokens.css names a token', () => {
  for (const [k, v] of tokens) for (const [, ref] of v.matchAll(/var\(\s*(--[\w-]+)/g)) assert.ok(ref && tokens.has(ref), `${k}: var(${ref})`);
});
