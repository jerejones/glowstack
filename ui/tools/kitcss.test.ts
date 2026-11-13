// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the controls kit's stylesheets promise, read from them as written
// (rules(), tools/style.ts): properties of a component's CSS and of the
// tokens, which kit.test.mjs and shells.test.mjs used to measure in a
// browser. What each cannot see is said beside it; the sweep still walks
// every Tab stop and measures every target in every route at every width.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grammarProblems, rules, type Rule } from './style.ts';
import { parseColor, resolve, rootTokens } from './tokens.ts';

const UI = join(import.meta.dirname, '..');
const read = (f: string) => readFileSync(join(UI, f), 'utf8');
const tokens = rootTokens(read('src/styles/tokens.css'));
/** Every stylesheet under src/ but the tokens, by path. */
const sheets = new Map(
  readdirSync(join(UI, 'src'), { recursive: true })
    .map((f) => 'src/' + f.replaceAll('\\', '/'))
    .filter((f) => f.endsWith('.css') && f !== 'src/styles/tokens.css')
    .map((f) => [f, read(f)]),
);
const ruleSets = (f: string): Rule[] => rules(sheets.get(f) ?? '');
/** selectors splits a rule's selector list. */
const selectors = (r: Rule) => r.selector.split(',').map((s) => s.trim());
/**
 * decl is a rule's one declaration of prop. Declared twice, the browser
 * takes the last, so a read of either would be a guess: that throws
 * (grammarProblems, tools/style.ts, holds every stylesheet to once).
 */
const decl = (r: Rule, prop: string) => {
  const all = r.decls.filter((d) => d.prop === prop);
  if (all.length > 1) throw new Error(`${r.selector}: ${prop} declared ${all.length} times`);
  return all[0]?.value;
};
const px = (v: string | undefined) => Number(/^([\d.]+)px$/.exec(resolve(tokens, v ?? '') ?? '')?.[1] ?? NaN);

/**
 * pairProblems: a control that offers a demo of a transient state (pointer
 * over, pressed, keyboard focus) lists its real state beside it in the
 * same rule, so the demo cannot draw otherwise. A class with no demo of a
 * state (a menu's line, a stepper's number) is not held to one.
 */
export function pairProblems(file: string, list: Rule[]): string[] {
  const out: string[] = [];
  const twins: Record<string, string> = { '[data-hovered]': "[data-demo='hover']", '[data-pressed]': "[data-demo='pressed']", '[data-focus-visible]': "[data-demo='focus']" };
  const all = list.flatMap(selectors);
  for (const r of list) {
    const sels = selectors(r);
    for (const s of sels) {
      for (const [state, demo] of Object.entries(twins)) {
        const base = new RegExp(`^(\\.[\\w-]+)${state.replace(/[[\]]/g, '\\$&')}$`).exec(s)?.[1];
        if (!base || !all.includes(base + demo)) continue; // a compound state, or no demo of it offered
        if (!sels.includes(base + demo)) out.push(`${file}: ${s} is drawn apart from its demo, ${base + demo}`);
      }
    }
  }
  return out;
}

// M4: the pointer and the keyboard draw what /kit draws with demo. A demo
// cell is the same selector list, so it cannot draw otherwise. (The card's
// motion under reduced motion is tools/style.ts's rule 4.)
test('every pointer-over, pressed and keyboard-focus look in the kit has its demo twin in the same rule', () => {
  const kit = [...sheets.keys()].filter((f) => f.startsWith('src/kit/'));
  assert.ok(kit.length > 10);
  assert.deepEqual(kit.flatMap((f) => pairProblems(f, ruleSets(f))), []);
});

test('pairProblems: a state drawn on its own, or its twin in another rule, is caught', () => {
  assert.deepEqual(pairProblems('a.css', rules(".b[data-hovered], .b[data-demo='hover'] { background: var(--s4); }")), []);
  assert.equal(pairProblems('a.css', rules(".b[data-pressed] { background: var(--s4); }\n.b[data-demo='pressed'] { background: var(--s4); }")).length, 1);
  assert.equal(pairProblems('a.css', rules(".b[data-pressed] { background: var(--s4); }\n.b[data-demo='pressed'] { background: var(--s3); }")).length, 1);
  assert.deepEqual(pairProblems('a.css', rules('.item[data-hovered] { background: var(--s4); }')), [], 'no demo offered');
});

// Chosen and focused look different, and both show at once: chosen is a
// fill (and the check, drawn by the component), focus is the ring; neither
// rule touches the other's property, and no rule draws the two together
// otherwise. What it cannot see: the check's icon itself (Chip.tsx draws it
// when chosen, read below as written).
test('chosen is a fill and focus a ring, in the chips and the segments, and a chosen focused one is both', () => {
  for (const f of ['src/kit/Chip.module.css', 'src/kit/Choice.module.css']) {
    const list = ruleSets(f).filter((r) => r.within.length === 0);
    const chosen = list.filter((r) => selectors(r).some((s) => /^\.[\w-]+\[data-selected\]$/.test(s)));
    const focus = list.filter((r) => selectors(r).some((s) => s.includes('[data-focus-visible]')));
    assert.ok(chosen.length >= 1 && focus.length >= 1, f);
    for (const r of chosen) {
      assert.ok(decl(r, 'background'), `${f}: ${r.selector} is a fill`);
      assert.ok(!r.decls.some((d) => d.prop.startsWith('outline')), `${f}: ${r.selector} draws no ring`);
    }
    for (const r of focus) {
      assert.equal(decl(r, 'outline'), 'var(--focus-width) solid var(--focus)', `${f}: ${r.selector} is the ring`);
      assert.ok(!r.decls.some((d) => d.prop.startsWith('background')), `${f}: ${r.selector} leaves the fill alone`);
    }
    const both = list.filter((r) => selectors(r).some((s) => s.includes('[data-selected]') && /data-focus-visible|data-demo='focus'/.test(s)));
    assert.deepEqual(both.map((r) => r.selector), [], `${f}: nothing draws chosen-and-focused otherwise`);
  }
  assert.match(read('src/kit/Chip.tsx'), /chosen\s*&&\s*<Icon\s+name="check"/, 'a chosen chip has the check');
});

// Every Tab stop shows the warm ring: the page's own :focus-visible draws
// it, and an element that takes it away says where focus shows instead.
// The sweep walks every Tab stop of every route for the ring as drawn.
test('every Tab stop shows the warm ring: base.css draws it, and only an element that says why draws none', () => {
  const base = ruleSets('src/styles/base.css');
  const ring = base.find((r) => r.selector === ':focus-visible' && r.within.length === 0);
  assert.equal(decl(ring as Rule, 'outline'), 'var(--focus-width) solid var(--focus)');
  assert.equal(decl(ring as Rule, 'outline-offset'), 'var(--focus-offset)');
  const why: Record<string, string> = {
    'src/styles/base.css :focus:not(:focus-visible)': 'a mouse or touch focus: no ring',
    'src/kit/Overlays.module.css .menu': 'the menu is the container; its items draw the ring',
    'src/kit/Overlays.module.css .item': 'the item draws its ring on [data-focus-visible] below',
    'src/kit/Overlays.module.css .modal': 'the dialog is the container; its title and buttons take focus',
    'src/kit/Overlays.module.css .dialog': 'the dialog is the container; its title and buttons take focus',
    'src/kit/Sheet.module.css .title:focus': 'the sheet\'s title takes focus as it opens; it is not a control',
    'src/app/Screens.module.css .heading:focus': 'a screen\'s heading takes focus when the screen changes; it is not a control',
    'src/studio/DesktopShell.module.css .main:focus': 'the skip link\'s fallback target; the heading inside shows focus',
  };
  const none: string[] = [];
  for (const [f] of sheets) {
    for (const r of ruleSets(f)) {
      if (r.decls.some((d) => (d.prop === 'outline' || d.prop === 'outline-style') && /^(?:none|0)$/.test(d.value))) none.push(`${f} ${r.selector}`);
    }
  }
  assert.deepEqual(none.filter((n) => !why[n]), [], 'an element that draws no ring says where focus shows instead');
  // what draws the ring draws the warm one
  for (const [f] of sheets) {
    for (const r of ruleSets(f)) {
      const o = decl(r, 'outline');
      if (o && !/^(?:none|0)$/.test(o) && selectors(r).some((s) => /focus/.test(s))) assert.equal(o, 'var(--focus-width) solid var(--focus)', `${f} ${r.selector}`);
    }
  }
});

// S3, S8: a disabled token is a flat fill with no ring; a menu line's ring
// sits 3 px outside it.
test('a disabled token is a flat fill with no ring; so is a disabled chip; a menu line\'s ring is 3 px outside it', () => {
  const token = ruleSets('src/kit/Settings.module.css').filter((x) => selectors(x).includes('.token[data-disabled]'));
  assert.equal(token.length, 1);
  for (const r of token) {
    assert.equal(decl(r, 'background'), 'var(--dis-fill)');
    assert.equal(decl(r, 'border-color'), 'transparent', 'its outline goes');
    assert.ok(!r.decls.some((d) => d.prop.startsWith('outline') || d.prop === 'box-shadow'), 'no ring');
  }
  for (const r of ruleSets('src/kit/Chip.module.css').filter((x) => selectors(x).includes('.chip[data-disabled]'))) {
    assert.equal(decl(r, 'background'), 'var(--dis-fill)');
    assert.ok(!r.decls.some((d) => /^(?:border(?!-radius)|outline)/.test(d.prop)), 'no edge of its own');
  }
  const item = ruleSets('src/kit/Overlays.module.css').find((r) => r.selector.includes('.item[data-focus-visible]'));
  assert.equal(decl(item as Rule, 'outline-offset'), 'var(--focus-offset)');
  assert.equal(px('var(--focus-offset)'), 3);
});

// Three buttons on one line take their widths from their words, and none
// has its words at its edge. What it cannot see: that three given words
// fit one line at 390 px (the sweep checks clipping and overlap).
test('buttons in a row take their widths from their words, each with at least 12 px inside its ends', () => {
  const list = ruleSets('src/kit/Button.module.css');
  const share = list.find((r) => selectors(r).includes('.row > *'));
  assert.equal(decl(share as Rule, 'flex'), '1 1 auto', 'grown from its words, not shared equally');
  for (const r of list) assert.ok(!r.decls.some((d) => d.prop === 'width' && r.selector.startsWith('.btn')), `${r.selector} has no fixed width`);
  const inside = list.filter((r) => /\.row/.test(r.selector) && decl(r, 'padding-inline'));
  assert.ok(inside.length >= 1);
  for (const r of inside) assert.ok(px(decl(r, 'padding-inline')) >= 12, `${r.selector}: ${decl(r, 'padding-inline')}`);
  for (const sel of ['.btn', '.md', '.sm']) {
    const r = list.find((x) => x.selector === sel && x.within.length === 0);
    const pad = decl(r as Rule, 'padding-inline') ?? decl(r as Rule, 'padding')?.split(/\s+/)[1];
    assert.ok(px(pad) >= 12, `${sel}: ${pad}`);
  }
});

// The phone is a centered column at most 480 px wide; the desktop shows
// its brand's name from 1280 px. The 900 px switch is shell.test.ts's.
test('widths: the phone column at most 480 px and centered; the brand\'s name from 1280 px', () => {
  const column = ruleSets('src/phone/PhoneShell.module.css').find((r) => r.selector === '.column' && r.within.length === 0) as Rule;
  assert.equal(px(decl(column, 'max-width')), 480);
  assert.equal(decl(column, 'margin'), '0 auto');
  const word = ruleSets('src/studio/DesktopShell.module.css').filter((r) => r.selector === '.word' && decl(r, 'display'));
  assert.deepEqual(word.map((r) => [r.within, decl(r, 'display')]), [[['@media (max-width: 1279.98px)'], 'none']]);
});

// Outlines and tracks reach 3 to 1 against what they sit on: tokens.test.ts
// holds the edge tokens at 3 to 1 on every surface, and the text and
// meaning tokens at 4.5; here, every opaque border, outline and track a
// stylesheet draws names one of them. A translucent line is a hairline on
// a filled control, known by its fill and words, not its edge. What it
// cannot see: a surface outside the tokens' list (a picture), which the
// sweep's contrast reads.
test('every opaque edge, outline and track names a token held at 3 to 1', () => {
  const EDGE = ['--edge', '--track', '--focus', '--warn-line'];
  const STRONG = ['--t1', '--t2', '--t3', '--real', '--screen', '--warn', '--bad', '--ok'];
  // a ring in the page's own color, cutting a dot out of the icon under it: not an edge
  const CUT = ['--bg'];
  const bad: string[] = [];
  for (const [f] of sheets) {
    for (const r of ruleSets(f)) {
      for (const d of r.decls) {
        if (!/^(?:border(?:-(?:top|right|bottom|left))?(?:-color)?|outline(?:-color)?|--track-color)$/.test(d.prop)) continue;
        for (const [, name] of d.value.matchAll(/var\((--[\w-]+)\)/g)) {
          const c = parseColor(resolve(tokens, `var(${name})`) ?? '');
          if (!c || c.a < 1 || !name) continue; // not a color, or a hairline
          if (EDGE.includes(name) || STRONG.includes(name) || CUT.includes(name)) continue;
          if (/data-disabled|:disabled|\[disabled\]/.test(r.selector) && name.startsWith('--dis-')) continue;
          bad.push(`${f}:${d.line}: ${r.selector} { ${d.prop}: ${d.value} }`);
        }
      }
    }
  }
  assert.deepEqual(bad, []);
  for (const t of EDGE) assert.equal(parseColor(resolve(tokens, `var(${t})`) ?? '')?.a, 1, `${t} is opaque`);
});

// A scroll is the browser's choice, from the touch-action around a part
// (F6.11): so which parts declare one is fixed here. A range's grip
// (rangeInput.ts, gripProps) is pan-y: up and down scroll, sideways drags;
// nothing else in the kit declares one, so every other control part is the
// browser's default and scrolls as the page does. Outside the kit, the
// house's canvas and the try-on's hold button take every touch, each for
// its reason. Every declaration of touch-action is listed, not each rule's
// first, so a second one in a rule, a later rule, a nested rule or an
// at-rule's rule overriding a grip shows here; and the grammar every
// stylesheet is held to has no all, no !important and no escape, which
// could reset or hide one (grammarProblems).
test('every control part\'s touch-action: a range\'s grip is pan-y, and nothing else in the kit declares one', () => {
  const declared: string[] = [];
  for (const [f, css] of sheets) {
    assert.deepEqual(grammarProblems(f, css), [], 'every stylesheet within the grammar read here');
    for (const r of ruleSets(f)) {
      for (const d of r.decls) if (d.prop === 'touch-action') declared.push(`${f} ${[...r.within, r.selector].join(' ')}: ${d.value}`);
    }
  }
  assert.deepEqual(declared.sort(), [
    'src/app/HouseStage.module.css .canvas: none', // the house's own pan, pinch and pick (house.ts)
    'src/kit/BrightnessStrip.module.css .grip: pan-y',
    'src/kit/Slider.module.css .grip: pan-y',
    'src/phone/TryOn.module.css .hold: none', // held to see the house without the try-on: a hold, not a scroll
  ]);
  // every element given a range's pointer handling (gripProps) is a .grip, whose pan-y is above
  const tsx = readdirSync(join(UI, 'src'), { recursive: true }).map((f) => 'src/' + f.replaceAll('\\', '/')).filter((f) => f.endsWith('.tsx'));
  const spread = tsx.flatMap((f) => [...read(f).matchAll(/<(\w+)([^<>]*?)\{\.\.\.gripProps\}/g)].map((m) => `${f}: <${m[1]}${m[2]}`));
  assert.equal(spread.length, 2, spread.join('\n'));
  for (const g of spread) assert.match(g, /className=\{cx\(styles\.grip\)\}\s*$/, `${g}: a range's grip is a .grip`);
});

// Tonight (slice P1, standing difference 2): the favorites sit at least 16 px below the last card.
// The gap is the favorites' own top padding, pushed down by margin-top: auto, never pulled up.
test('Tonight: the favorites start at least 16 px below the last card', () => {
  const favs = ruleSets('src/phone/Tonight.module.css').filter((r) => selectors(r).includes('.favs'));
  assert.equal(favs.length, 1, 'one rule for .favs');
  const r = favs[0] as Rule;
  const top = decl(r, 'padding-top') ?? decl(r, 'padding')?.split(/\s+/)[0];
  assert.ok(px(top) >= 16, `.favs's top padding is ${top} (${px(top)} px)`);
  const margin = decl(r, 'margin-top') ?? decl(r, 'margin')?.split(/\s+/)[0] ?? '0';
  assert.ok(margin === 'auto' || px(margin) >= 0, `.favs's top margin ${margin} never pulls it up`);
  for (const s of ['.cards', '.card']) for (const c of ruleSets('src/phone/Tonight.module.css').filter((x) => selectors(x).includes(s))) {
    const b = decl(c, 'margin-bottom') ?? decl(c, 'margin')?.split(/\s+/)[2] ?? '0';
    assert.ok(!/^-/.test(resolve(tokens, b) ?? b), `${s} has no negative bottom margin`);
  }
});

// A sheet is inside the gate (shells' sheet case): with the link lost its connection bar is in the
// sheet, above the backdrop, and its words step down as the screen's do. That its title is inside a
// gate is the sweep's (outsideGate, on every sheet route); the rest is here.
test('a sheet draws its connection bar and its gate inside the dialog, and the stale gate steps its words down', () => {
  const stale = ruleSets('src/app/LightsGate.module.css').find((r) => selectors(r).includes('.gate[data-stale]'));
  assert.ok(stale, 'a rule for the stale gate');
  assert.equal(decl(stale, '--t1'), 'var(--step-t1)');
  assert.equal(decl(stale, '--t2'), 'var(--step-t2)');
  assert.equal(decl(stale, 'color'), 'var(--t1)');
  // the title takes its color from the gate around it: nothing between sets one of its own
  for (const r of ruleSets('src/kit/Sheet.module.css').filter((x) => selectors(x).some((s) => /^\.title\b/.test(s)))) assert.equal(decl(r, 'color'), undefined, `${r.selector} sets no color`);
  const sheet = read('src/kit/Sheet.tsx');
  const dialog = sheet.slice(sheet.indexOf('<dialog'), sheet.indexOf('</dialog>'));
  assert.match(dialog, /<ConnectionBar\b[\s\S]*<GateRegion>[\s\S]*<h2\b[\s\S]*<\/GateRegion>/, 'the bar, then the gate around the title, inside the dialog');
});

// A ring follows the drawn part, 3 px outside it (kit's slider and switch cases read it computed): a
// native range is inset from its row by its padding (--p) at each end, so its ring's offset is
// --focus-offset less --p; the switch's track is inset 6 px from its box, so its ring's is less 6 px.
test('a range\'s and a switch\'s ring is 3 px outside the part drawn, not the box', () => {
  const calc = (r: Rule) => /^calc\(var\(--focus-offset\) - (.+)\)$/.exec(decl(r, 'outline-offset') ?? '')?.[1];
  for (const [f, cls] of [['src/kit/Slider.module.css', '.range'], ['src/kit/BrightnessStrip.module.css', '.strip']] as const) {
    const range = ruleSets(f).find((r) => selectors(r).includes(cls) && decl(r, 'padding'));
    assert.equal(decl(range as Rule, 'padding'), '0 var(--p)', `${f}: the range is inset by --p at its ends`);
    const ring = ruleSets(f).find((r) => selectors(r).includes(`${cls}:focus-visible`));
    assert.equal(calc(ring as Rule), 'var(--p)', `${f}: its ring is 3 px outside the painted part`);
  }
  const f = 'src/kit/Switch.module.css';
  const track = ruleSets(f).find((r) => selectors(r).includes('.switch::before'));
  const ring = ruleSets(f).find((r) => selectors(r).includes('.switch[data-focus-visible]'));
  assert.equal(calc(ring as Rule), decl(track as Rule, 'inset'), 'the switch\'s ring is 3 px outside its track');
  assert.equal(px('var(--focus-offset)'), 3);
});

// What a switch and a slider are to assistive technology (kit's switch and slider cases): a <button>
// with role="switch" saying whether it is on; a native range. Pressing them is React Aria's and the
// browser's; the words a range says are units.test.ts's, and every range says some (tools/style.ts).
test('a switch is a button with role="switch" and aria-checked from its state; a slider is a native range', () => {
  assert.match(read('src/kit/Switch.tsx'), /render=\{\(props\) => <button \{\.\.\.props\} role="switch" aria-checked=\{on\} \/>\}/);
  for (const f of ['src/kit/Slider.tsx', 'src/kit/BrightnessStrip.tsx']) assert.match(read(f), /<input[^>]*\btype="range"/, f);
});

// The bare elements' and the type scale's styles do not depend on the width (styles.test.mjs reads
// them at one width): base.css, the type styles, the tokens and the font faces ask only for reduced
// motion.
test('the page\'s own styles and the type scale ask nothing of the width', () => {
  for (const f of ['src/styles/base.css', 'src/styles/type.module.css', 'src/styles/tokens.css', 'src/styles/fonts.css']) {
    for (const m of read(f).matchAll(/@media\s*([^{]*)\{/g)) assert.match(m[1] ?? '', /^\(prefers-reduced-motion: reduce\)\s*$/, `${f}: @media ${m[1]}`);
  }
});

// The kinds of setting (kit's kinds case): six ways a pattern travels, each with its word; the
// travels and the swatches are one choice each (React Aria's ToggleButtonGroup with one selection
// is a radio group: pressing and arrowing it are the library's), and a travel is always chosen.
test('six travels, each with its word; travels and swatches are one choice each', () => {
  const icon = read('src/kit/Icon.tsx');
  const travels = /export const TRAVELS[^=]*=\s*\[([\s\S]*?)\];/.exec(icon)?.[1] ?? '';
  const each = [...travels.matchAll(/\{\s*icon:\s*'(travel-[\w-]+)',\s*word:\s*'([^']+)'\s*\}/g)];
  assert.equal(each.length, 6, 'six travels');
  assert.equal(new Set(each.map((m) => m[1])).size, 6, 'six pictograms');
  assert.equal(travels.replace(/\{[^}]*\}/g, '').replace(/[\s,]/g, ''), '', 'nothing in TRAVELS but the six');
  const settings = read('src/kit/Settings.tsx');
  for (const name of ['TravelTiles', 'Swatches']) {
    const body = new RegExp(`export function ${name}\\b[\\s\\S]*?\\n}\\n`).exec(settings)?.[0] ?? '';
    const groups = [...body.matchAll(/<ToggleButtonGroup\b[\s\S]*?\n\s*>\n/g)].map((m) => m[0]); // its props, to the line that closes the tag
    assert.equal(groups.length, 1, `${name}: one group`);
    assert.match(groups[0] ?? '', /selectionMode="single"/, `${name}: one choice`);
    if (name === 'TravelTiles') assert.match(groups[0] ?? '', /\bdisallowEmptySelection\b/, 'a travel is always chosen');
  }
});
