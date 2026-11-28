// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the controls kit's stylesheets promise, read from them as written
// (rules(), tools/style.ts): properties of a component's CSS and of the
// tokens, which kit.test.mjs and shells.test.mjs used to measure in a
// browser. A reading of the source does not work out which declaration
// the cascade applies (a later rule, a nested at-rule, a style a library
// adds at run time), so where a value is what matters and a page the
// suite already loads shows it, the browser holds it: kit.test.mjs reads
// on /kit, as computed, touch-action, the rings of a range, a switch (its
// demo and the live one) and a menu line, the disabled token and chip,
// chosen and focused, edges and tracks at 3 to 1, a row of buttons, the
// pointer's and the keyboard's states against their demos, reduced
// motion's card and sheet, and the sheet's title with the link lost;
// tryon.test.mjs reads the try-on's touch-action;
// restart.test.mjs the phone column, the brand's name, Tonight's gap and
// the stale gate's words. Each test here named "lint" is a reading of the
// source only, with the limit just said, for what no loaded page shows;
// what else each cannot see is said beside it. The sweep still walks
// every Tab stop for a visible ring and measures every target in every
// route at every width.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rules, type Rule } from './style.ts';
import { readCss, walk } from './css.ts';
import { field, idText, jsxElements, jsxProp, jsxString, jsxTrue, list, parseTree, returnKeys, spreadKeys, str, SyntaxKind, tagName, topConst, topFunction, unwrap, up, type Node, type Tree } from './ast.ts';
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
/** tree: a source file of the kit read as TypeScript reads it (ast.ts). */
const tree = (f: string): Tree => parseTree(f, read(f));
/**
 * known: the keys of the kit's own spreads of attributes, read where they
 * are written: demoAttrs(…)'s return (control.tsx) and a range's gripProps
 * (rangeInput.ts). Any other spread is not read, so a prop after it is unknown.
 */
const control = tree('src/kit/control.tsx');
const DEMO_KEYS = returnKeys(control, topFunction(control, 'demoAttrs'));
const range = tree('src/kit/rangeInput.ts');
const GRIP_KEYS = (() => {
  const d = range.all.find((n) => n.kind === SyntaxKind.VariableDeclaration && idText(field(n, 'name')) === 'gripProps');
  return d ? spreadKeys(range, field(d, 'initializer')) : null;
})();
const known = (t: Tree) => (e: Node): Set<string> | null => {
  const x = unwrap(e);
  if (x?.kind === SyntaxKind.CallExpression && t.importOf(unwrap(field(x, 'expression'))!)?.name === 'demoAttrs') return DEMO_KEYS;
  // gripProps as useRangeInput's result is destructured: const { gripProps } = useRangeInput(…)
  const d = x?.kind === SyntaxKind.Identifier ? t.decl(x) : null;
  const v = d?.kind === SyntaxKind.BindingElement ? d.parent?.parent : undefined;
  if (idText(x) === 'gripProps' && v?.kind === SyntaxKind.VariableDeclaration && t.importOf(unwrap(field(unwrap(field(v, 'initializer')), 'expression')) ?? v)?.name === 'useRangeInput') return GRIP_KEYS;
  return null;
};

/** boundTo says whether an expression is a name bound to the component's own destructured prop of that name. */
const boundTo = (t: Tree, fn: Node, e: Node | undefined, prop: string) => {
  const x = unwrap(e);
  if (x?.kind !== SyntaxKind.Identifier) return false;
  const d = t.decl(x);
  return d?.kind === SyntaxKind.BindingElement && idText(field(d, 'name')) === prop && d.parent === field(list(fn, 'parameters')[0], 'name');
};

const decl = (r: Rule, prop: string) => {
  const all = r.decls.filter((d) => d.prop === prop);
  if (all.length > 1) throw new Error(`${r.selector}: ${prop} declared ${all.length} times`);
  return all[0]?.value;
};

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
// cell is the same selector list, so it is not drawn otherwise by the rule
// itself. The browser holds it as computed for the gray button (pointer
// over, pressed, keyboard focus) and a chip pressed (kit.test.mjs, states);
// for the rest this is a lint: a nested or later rule restyling only the
// real state or only the demo gets past it.
test('lint: every pointer-over, pressed and keyboard-focus look in the kit has its demo twin in the same rule', () => {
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

// Chosen and focused look different, and both show at once: held as
// computed on /kit (kit.test.mjs, computed: a focused chip or segment keeps
// its unfocused fill, not the chosen one, and has the ring; a chosen one
// has no ring; a chosen focused one is both; the chips' checks). What is
// left here is how the check is drawn: Chip.tsx draws it when chosen, read
// as written (the browser sees it on the chips /kit shows).
test('a chosen chip draws the check, and only a chosen one', () => {
  assert.equal(chipCheck(tree('src/kit/Chip.tsx')), true, 'a chosen chip has the check');
});

/** chipCheck: the Chip draws the check icon exactly when chosen: <Icon name="check"> behind chosen && …, chosen the Chip's own prop. */
export function chipCheck(t: Tree): boolean {
  const fn = topFunction(t, 'Chip');
  if (!fn) return false;
  const checks = jsxElements(t, fn).filter((el) => tagName(t, el) === 'Icon' && jsxString(jsxProp(t, el, 'name')) === 'check');
  if (checks.length !== 1) return false;
  let at = up(checks[0]!.kind === SyntaxKind.JsxSelfClosingElement ? checks[0]! : checks[0]!.parent);
  const and = at?.kind === SyntaxKind.BinaryExpression && field(at, 'operatorToken')?.kind === SyntaxKind.AmpersandAmpersandToken ? at : undefined;
  if (!and || !boundTo(t, fn, field(and, 'left'), 'chosen')) return false;
  at = up(and);
  return at?.kind === SyntaxKind.JsxExpression; // drawn as it is, not tested further
}

// Every Tab stop shows the warm ring: the page's own :focus-visible draws
// it, and an element that takes it away says where focus shows instead.
// The sweep walks every Tab stop of every route for a ring that can be seen
// (inspect.mjs, focusState: alpha, and 3 to 1 against what is behind it);
// that the ring is the warm one, and that an element which takes it away
// says why, is a lint: a later or nested rule changing its color gets past.
test('lint: every Tab stop shows the warm ring: base.css draws it, and only an element that says why draws none', () => {
  const base = ruleSets('src/styles/base.css');
  const ring = base.find((r) => r.selector === ':focus-visible' && r.within.length === 0);
  assert.equal(decl(ring as Rule, 'outline'), 'var(--focus-width) solid var(--focus)');
  assert.equal(decl(ring as Rule, 'outline-offset'), 'var(--focus-offset)');
  const why: Record<string, string> = {
    'src/styles/base.css :focus:not(:focus-visible)': 'a mouse or touch focus: no ring',
    'src/kit/Overlays.module.css .menu': 'the menu is the container; its items draw the ring',
    'src/kit/Overlays.module.css .item': 'the item draws its ring on [data-focus-visible] below',
    'src/kit/Overlays.module.css .popover:focus, .popover:focus-visible': 'the menu\'s box: its focused item draws the ring, with the item\'s shape (FX1, D24)',
    'src/phone/TryOn.module.css .hold:focus-visible:not([data-focus-visible])': 'a touch React Aria knows is not the keyboard: [data-focus-visible] draws the keyboard\'s ring (FX1, D36)',
    'src/kit/Overlays.module.css .modal': 'the dialog is the container; its title and buttons take focus',
    'src/kit/Overlays.module.css .dialog': 'the dialog is the container; its title and buttons take focus',
    'src/kit/Sheet.module.css .title:focus': 'the sheet\'s title takes focus as it opens; it is not a control',
    'src/app/Screens.module.css .heading:focus': 'a screen\'s heading takes focus when the screen changes; it is not a control',
    'src/studio/WhyPanel.module.css .title:focus': 'the light path panel\'s title takes focus as it opens; it is not a control',
    'src/studio/LightCard.module.css .title:focus': 'one light\'s card\'s title takes focus as it opens; it is not a control',
    'src/studio/StackMenu.module.css .popover:focus, .popover:focus-visible': 'the stack\'s row menu\'s box: its focused item draws the ring (FX2b, SB43)',
    'src/studio/StackMenu.module.css .dialog': 'the row menu\'s dialog is the container; its items take focus and draw the ring',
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

// Outlines and tracks reach 3 to 1 against what they sit on: on /kit, as
// drawn (kit.test.mjs, computed: every enabled control's opaque edge and
// every slider's and strip's track, against the fill behind it). Elsewhere
// this is a lint: tokens.test.ts holds the edge tokens at 3 to 1 on every
// surface, and here every opaque border, outline and track a stylesheet
// draws names one of them. A translucent line is a hairline on a filled
// control, known by its fill and words, not its edge. What it cannot see:
// which declaration wins, and a surface outside the tokens' list.
test('lint: every opaque edge, outline and track names a token held at 3 to 1', () => {
  const EDGE = ['--edge', '--track', '--focus', '--warn-line', '--lit']; // --lit: the light path's warm line (tokens.test.ts)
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
// (F6.11). A range's grip (rangeInput.ts, gripProps) is pan-y: up and down
// scroll, sideways drags. Every other control part pans and pinches as the
// page does: auto, or manipulation, which React Aria's usePress gives every
// pressable element in a style it adds at run time. Outside the kit, the
// house's canvas and the try-on's hold button take every touch, each for
// its reason (the canvas's none is also set by three.js's OrbitControls,
// house.ts, once the house draws).
//
// What holds this is the browser: kit.test.mjs reads every element's
// computed touch-action on /kit at 390 and 1440 px, and tryon.test.mjs's
// C1 reads the try-on's (harness.mjs, touchActions), so whatever the
// cascade or a script makes of it is what is held. Reviews 1 to 3 each
// beat the reading of the source that stood here (a second declaration, a
// brace in a string, a declaration nested in @media or @supports).
//
// What is left here is a lint, for the pages no browser case loads: every
// declaration of touch-action in any stylesheet, wherever it sits in the
// tree (css.ts's walk), is one of the four below, and an element with a
// range's pointer handling is a .grip. It does not work out which rule
// wins, and is not extended to.
test('lint: every touch-action a stylesheet declares is one of four, and a range\'s grip is a .grip', () => {
  const declared: string[] = [];
  for (const [f, css] of sheets) {
    walk(readCss(css, f), (it, within) => {
      if (it.kind === 'decl' && it.name.toLowerCase() === 'touch-action') declared.push(`${f} ${within.join(' ')}: ${it.value}`);
    });
  }
  assert.deepEqual(declared.sort(), [
    'src/app/Handles.module.css .grip: none', // a travel handle on the house: dragged any way, over the picture, which takes every touch too
    'src/app/HouseStage.module.css .canvas: none', // the house's own pan, pinch and pick (house.ts)
    // the drag surfaces (usePointerDrag.ts, data-drag): up and down scroll, sideways drags, as a range's grip
    'src/kit/Bands.module.css .handle: pan-y',
    'src/kit/Bands.module.css .strip: pan-y',
    'src/kit/BrightnessStrip.module.css .grip: pan-y',
    'src/kit/Dial.module.css .dial: pan-y',
    'src/kit/Slider.module.css .grip: pan-y',
    'src/kit/Wheel.module.css .disc: pan-y',
    'src/kitpage/KitPage.module.css .handleBox > span, .handleBox > svg: auto', // /kit's pictures of a travel handle's states (W6b): pictures, not grips, so the page's own touch
    'src/phone/EyesUp.module.css .surface: none', // Eyes up: the whole window is the dimmer, a drag either way, never a scroll (WP6)
    'src/phone/Tonight.module.css .swipe: pan-y', // a card's sideways swipe takes it off; up and down scroll the page
    'src/phone/TryOn.module.css .hold: none', // held to see the house without the try-on: a hold, not a scroll
    // the show editor's timeline (WP20): a cue, its handles, an act and the playhead are dragged either way at a desk;
    // the timeline around them scrolls as the page does
    'src/show/Timeline.module.css .actButton: none',
    'src/show/Timeline.module.css .cueButton: none',
    'src/show/Timeline.module.css .handle: none',
    // the playhead's knob in the ruler, the keyboard's slider (FX4, T7): a press on it is the ruler's scrub, as the ruler's
    'src/show/Timeline.module.css .knob: none',
    'src/show/Timeline.module.css .playhead: none',
    'src/show/Timeline.module.css .ruler: none',
    'src/studio/Stack.module.css .handle: pan-y', // a bar's end in the stack (D3a): dragged sideways; up and down scroll the rows
    'src/workshop/DeskPlaces.module.css .grip: none', // a Places row's grip: dragged up and down its list, which a touch would otherwise scroll
  ]);
  // every element given a range's pointer handling (gripProps) is a .grip, whose pan-y is above
  const tsx = readdirSync(join(UI, 'src'), { recursive: true }).map((f) => 'src/' + f.replaceAll('\\', '/')).filter((f) => f.endsWith('.tsx') && read(f).includes('gripProps'));
  const grips: string[] = [];
  for (const f of tsx) {
    const t = tree(f);
    for (const el of jsxElements(t)) {
      if (!list(field(el, 'attributes'), 'properties').some((a) => a.kind === SyntaxKind.JsxSpreadAttribute && idText(field(a, 'expression')) === 'gripProps')) continue;
      grips.push(`${f}: <${tagName(t, el)}>`);
      assert.equal(gripClass(t, el), true, `${f}: <${tagName(t, el)}>: a range's grip is a .grip, as its last word`);
    }
  }
  assert.equal(grips.length, 2, grips.join('\n'));
});

/** gripClass: an element's className is, finally, cx(styles.grip) alone. */
export function gripClass(t: Tree, el: Node): boolean {
  const c = jsxProp(t, el, 'className', known(t));
  if (c.is !== 'value') return false;
  const x = unwrap(c.node);
  if (x?.kind !== SyntaxKind.CallExpression || idText(field(x, 'expression')) !== 'cx') return false;
  const args = list(x, 'arguments');
  return args.length === 1 && unwrap(args[0])?.kind === SyntaxKind.PropertyAccessExpression && idText(field(unwrap(args[0]), 'expression')) === 'styles' && idText(field(unwrap(args[0]), 'name')) === 'grip';
}

// A sheet is inside the gate (shells' sheet case): with the link lost its connection bar is in the
// sheet, above the backdrop, and its words step down as the screen's do. That its title is inside a
// gate is the sweep's (outsideGate, on every sheet route); that its title is --t1, and --step-t1
// with the link lost, as computed, is kit.test.mjs's (states, the kit's sheet, the link cut); a
// stale screen's gate is restart.test.mjs's. Here: the order of the bar and the gate in the dialog.
test('a sheet draws its connection bar, then its gate around the title, inside the dialog', () => {
  assert.equal(sheetOrder(tree('src/kit/Sheet.tsx')), true, 'the bar, then the gate around the title, inside the dialog');
});

/** sheetOrder: the sheet's one <dialog> holds a ConnectionBar, then a GateRegion holding its <h2>. */
export function sheetOrder(t: Tree): boolean {
  const dialogs = jsxElements(t).filter((el) => tagName(t, el) === 'dialog' && el.kind === SyntaxKind.JsxOpeningElement);
  if (dialogs.length !== 1) return false;
  const dialog = dialogs[0]!.parent; // the JsxElement
  const inside = jsxElements(t, dialog);
  const bar = inside.find((el) => tagName(t, el) === 'ConnectionBar');
  const gates = inside.filter((el) => tagName(t, el) === 'GateRegion' && el.kind === SyntaxKind.JsxOpeningElement);
  const titles = inside.filter((el) => tagName(t, el) === 'h2');
  if (!bar || gates.length !== 1 || titles.length !== 1) return false;
  const gate = gates[0]!.parent;
  return bar.end <= gate.pos && titles[0]!.pos >= gate.pos && titles[0]!.end <= gate.end;
}

// What a switch and a slider are to assistive technology (kit's switch and slider cases): a <button>
// with role="switch" saying whether it is on; a native range. Pressing them is React Aria's and the
// browser's; the words a range says are units.test.ts's, and every range says some (tools/style.ts).
test('a switch is a button with role="switch" and aria-checked from its state; a slider is a native range', () => {
  assert.equal(switchRole(tree('src/kit/Switch.tsx')), true, 'the switch draws <button role="switch" aria-checked={on}>, its last words');
  for (const f of ['src/kit/Slider.tsx', 'src/kit/BrightnessStrip.tsx']) {
    const t = tree(f);
    const inputs = jsxElements(t).filter((el) => tagName(t, el) === 'input');
    assert.equal(inputs.length, 1, f);
    assert.equal(jsxString(jsxProp(t, inputs[0]!, 'type', known(t))), 'range', `${f}: a native range`);
  }
});

/** switchRole: Switch draws one <button> whose role is, finally, "switch" and aria-checked its own on. */
export function switchRole(t: Tree): boolean {
  const fn = topFunction(t, 'Switch');
  if (!fn) return false;
  const buttons = jsxElements(t, fn).filter((el) => tagName(t, el) === 'button');
  return buttons.length === 1 && jsxString(jsxProp(t, buttons[0]!, 'role', known(t))) === 'switch' && (() => {
    const c = jsxProp(t, buttons[0]!, 'aria-checked', known(t));
    return c.is === 'value' && boundTo(t, fn, c.node, 'on');
  })();
}

// The bare elements' and the type scale's styles do not depend on the width (styles.test.mjs reads
// them at one width): base.css, the type styles, the tokens and the font faces ask only for reduced
// motion.
test('the page\'s own styles and the type scale ask nothing of the width', () => {
  for (const f of ['src/styles/base.css', 'src/styles/type.module.css', 'src/styles/tokens.css', 'src/styles/fonts.css']) {
    // every at-rule, with a block or not (css.ts's tree): an @media asks only for reduced motion, and @import, @container or @supports would ask what this does not read
    walk(readCss(read(f), f), (it) => {
      const at = it.kind === 'block' ? it.prelude : it.kind === 'statement' ? it.text : '';
      if (!at.startsWith('@')) return;
      if (f === 'src/styles/fonts.css' && at === '@font-face') return;
      assert.equal(at, '@media (prefers-reduced-motion: reduce)', `${f}: ${at}`);
    });
  }
});

// The kinds of setting (kit's kinds case): six ways a pattern travels, each with its word; the
// travels and the swatches are one choice each (React Aria's ToggleButtonGroup with one selection
// is a radio group: pressing and arrowing it are the library's), and a travel is always chosen.
test('six travels, each with its word; travels and swatches are one choice each', () => {
  // Written in kit/travels.ts, pure, so the screens' tested modules read it too (Icon.tsx re-exports it).
  const each = travels(tree('src/kit/travels.ts'));
  assert.ok(each, 'TRAVELS is an array of { icon, word } written in, nothing else');
  assert.equal(each.length, 6, 'six travels');
  assert.equal(new Set(each.map((x) => x.icon)).size, 6, 'six pictograms');
  for (const x of each) assert.match(x.icon, /^travel-[\w-]+$/);
  const settings = tree('src/kit/Settings.tsx');
  assert.deepEqual(choiceProblems(settings, 'TravelTiles', true), []);
  assert.deepEqual(choiceProblems(settings, 'Swatches', false), []);
});

/** travels reads TRAVELS: an array written in of { icon, word } objects with string values and nothing else, or null. */
export function travels(t: Tree): { icon: string; word: string }[] | null {
  const d = topConst(t, 'TRAVELS');
  const arr = unwrap(field(d, 'initializer'));
  if (arr?.kind !== SyntaxKind.ArrayLiteralExpression) return null;
  const out: { icon: string; word: string }[] = [];
  for (const el of list(arr, 'elements')) {
    const o = unwrap(el);
    if (o?.kind !== SyntaxKind.ObjectLiteralExpression) return null;
    const props = list(o, 'properties');
    const val = (k: string) => { const p = props.filter((x) => x.kind === SyntaxKind.PropertyAssignment && (idText(field(x, 'name')) ?? str(field(x, 'name'))) === k); return p.length === 1 ? str(field(p[0], 'initializer')) : null; };
    const icon = val('icon'), word = val('word');
    if (props.length !== 2 || icon === null || word === null) return null;
    out.push({ icon, word });
  }
  return out;
}

/** choiceProblems: the component draws one ToggleButtonGroup whose selectionMode is, finally, "single", and (always) whose disallowEmptySelection is surely true. */
export function choiceProblems(t: Tree, component: string, always: boolean): string[] {
  const fn = topFunction(t, component);
  if (!fn) return [`${component}: not a function declaration here`];
  const groups = jsxElements(t, fn).filter((el) => tagName(t, el) === 'ToggleButtonGroup' && t.importOf(field(el, 'tagName')!)?.from === 'react-aria-components');
  if (groups.length !== 1) return [`${component}: ${groups.length} groups, not one`];
  const out: string[] = [];
  const mode = jsxProp(t, groups[0]!, 'selectionMode');
  if (jsxString(mode) !== 'single') out.push(`${component}: selectionMode is ${mode.is === 'value' ? 'not "single"' : mode.is === 'unknown' ? mode.why : mode.is}`);
  if (always) {
    const empty = jsxProp(t, groups[0]!, 'disallowEmptySelection');
    if (!jsxTrue(empty)) out.push(`${component}: disallowEmptySelection is not surely true (${empty.is === 'unknown' ? empty.why : empty.is === 'value' ? 'a value' : empty.is})`);
  }
  return out;
}
