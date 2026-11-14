// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule for a pointer (pointers.ts, decision 29), each form tried with
// a planted program: the forms behind the five findings (a handler beside
// the owner that keeps part of a pointer or hears part of its ending), and
// the forms that pass.

import test from 'node:test';
import assert from 'node:assert/strict';
import { pointerProblems } from './pointers.ts';
import { parseTrees } from './ast.ts';

const OWNER = { 'src/kit/press.ts': 'the owner' };
const check = (files: Record<string, string>, views: Record<string, string> = {}, keys: Record<string, string> = {}, computed: Record<string, string> = {}, outside: Record<string, string> = {}) =>
  pointerProblems(new Map(parseTrees(Object.entries(files)).map((t) => [t.file, t])), OWNER, views, keys, computed, outside).join('\n');
/** (a)'s message: a name of a pointer's later event, or the blur, written outside the owner. */
const named = (name: string) => new RegExp(`${name}: a pointer's later events and the window's blur are the press's`);
const ADAPTER = "export const gripAdapter = { down: () => [null, []], on: (s: null) => [s, []] };";

test("a control that hears a pointer's later events, or the window's blur, fails, in each form (a)", () => {
  assert.match(check({ 'src/kit/Grip.tsx': 'export function Grip() { return <div onPointerMove={() => {}} />; }' }), named('onPointerMove'));
  assert.match(check({ 'src/kit/Grip.tsx': 'export function Grip() { return <div onLostPointerCapture={() => {}} />; }' }), named('onLostPointerCapture'));
  assert.match(check({ 'src/kit/Grip.tsx': 'export function Grip() { return <div onGotPointerCaptureCapture={() => {}} />; }' }), named('onGotPointerCaptureCapture'));
  assert.match(check({ 'src/kit/grip.ts': 'export function useGrip() { return { onPointerUpCapture: () => {} }; }' }), named('onPointerUpCapture'));
  assert.match(check({ 'src/kit/grip.ts': "export function useGrip() { window.addEventListener('blur', () => {}); }" }), named('blur'));
  assert.match(check({ 'src/kit/grip.ts': "export function useGrip(el: Element) { el.addEventListener('pointercancel', () => {}); }" }), named('pointercancel'));
  // A string is a name, whatever it is given to; so is an identifier, in any case.
  assert.match(check({ 'src/kit/grip.ts': "export const EVENTS = ['PointerUp'.toLowerCase(), 'pointermove'];" }), named('pointermove'));
  assert.match(check({ 'src/kit/grip.ts': "export function f(o: { onpointerup?: () => void }) { return o.onpointerup; }" }), named('onpointerup'));
  // JSX's onBlur (an element's focus leaving) and an element's blur() are not the window's blur.
  assert.equal(check({ 'src/kit/Field.tsx': 'export function Field() { const blur = (el: HTMLElement) => el.blur(); return <input onBlur={() => {}} onFocus={(e) => blur(e.currentTarget)} />; }' }), '');
});

test("the form behind the findings fails: a pointerdown handler that keeps the pointer and does not claim it", () => {
  const range = `export function useGrip() {
  const at = { current: null as number | null };
  return { onPointerDown: (e: { pointerId: number }) => { at.current = e.pointerId; } };
}`;
  assert.match(check({ 'src/kit/grip.ts': range }), /onPointerDown: a pointerdown handler that does not claim/);
  assert.match(check({ 'src/phone/Card.tsx': 'export function Card() { let at = 0; return <div onPointerDownCapture={(e) => { at = e.pointerId; }} />; }' }), /onPointerDownCapture: a pointerdown handler that does not claim/);
  assert.match(check({ 'src/kit/grip.ts': "export function useGrip(el: Element) { el.addEventListener('pointerdown', () => {}); }" }), /addEventListener\('pointerdown'\)/);
  // A handler the rule cannot follow is a problem: fail closed.
  assert.match(check({ 'src/kit/Grip.tsx': 'export function Grip({ h }: { h: () => void }) { return <div onPointerDown={h} />; }' }), /does not claim, or that this rule cannot follow/);
});

test("a claim's adapter must be a reducer: from a module that imports no React and nothing that sends, and keeps no timer", () => {
  const claimIt = (from: string) => `import { gripAdapter } from '${from}';
export function Grip({ claim }: { claim: (e: unknown, s: unknown) => boolean }) { return <div onPointerDown={(e) => claim(e, { adapter: gripAdapter, ctx: null })} />; }`;
  assert.match(check({ 'src/kit/Grip.tsx': claimIt('./grip.ts'), 'src/kit/grip.ts': `import { useRef } from 'react';\n${ADAPTER}` }), /its adapter's module \(src\/kit\/grip.ts\) imports react/);
  assert.match(check({ 'src/kit/Grip.tsx': claimIt('./grip.ts'), 'src/kit/grip.ts': `${ADAPTER}\nsetTimeout(() => {}, 1);` }), /listens or keeps a timer/);
  assert.match(check({ 'src/kit/Grip.tsx': claimIt('../api/sender.ts') }), /is not a name imported from a module of src/);
  const local = `const gripAdapter = { down: () => [null, []], on: (s: null) => [s, []] };
export function Grip({ claim }: { claim: (e: unknown, s: unknown) => boolean }) { return <div onPointerDown={(e) => claim(e, { adapter: gripAdapter, ctx: null })} />; }`;
  assert.match(check({ 'src/kit/Grip.tsx': local }), /its adapter is not a name imported/);
});

test('a view that sends fails; a view listed that listens to nothing is a stale listing', () => {
  const view = `import { act } from '../api/client.ts';\nexport function orbit(el: Element) { el.addEventListener('pointermove', () => {}); }`;
  assert.match(check({ 'src/house/v.ts': view }, { 'src/house/v.ts': 'orbit' }), /listed in VIEWS .* but it imports what sends/);
  assert.match(check({ 'src/house/v.ts': 'export const v = 1;' }, { 'src/house/v.ts': 'orbit' }), /VIEWS lists src\/house\/v.ts, which listens to no pointer/);
});

test("WP9 review 2, M2: a view's pointer listener keeps no timer, written there or named", () => {
  const hold = "export function pick(el: Element) { const onDown = () => { setTimeout(() => {}, 500); }; el.addEventListener('pointerdown', onDown); }";
  assert.match(check({ 'src/house/v.ts': hold }, { 'src/house/v.ts': 'orbit' }), /setTimeout in a view's pointerdown listener: a timer that outlives its press/);
  const inline = "export function pick(el: Element) { el.addEventListener('pointerup', function () { requestAnimationFrame(() => {}); }); }";
  assert.match(check({ 'src/house/v.ts': inline }, { 'src/house/v.ts': 'orbit' }), /requestAnimationFrame in a view's pointerup listener/);
  const hover = "export function hover(el: Element) { const t = setTimeout(() => {}, 1); el.addEventListener('pointermove', () => {}); }";
  assert.equal(check({ 'src/house/v.ts': hover }, { 'src/house/v.ts': 'orbit' }), '', 'a timer elsewhere in the view is not its pointer listener\'s');
});

test("the forms that pass: a function that claims, a claiming hook's handler (named, destructured, chosen), a view that sends nothing", () => {
  const files = {
    'src/kit/grip.ts': ADAPTER,
    'src/kit/Grip.tsx': `import { gripAdapter } from './grip.ts';
import { usePointerDrag } from './usePointerDrag.ts';
import { usePressRepeat } from './Settings.tsx';
export function Grip({ claim }: { claim: (e: unknown, s: unknown) => boolean }) {
  const left = usePointerDrag({});
  const right = usePointerDrag({});
  const { hold: lessHold } = usePressRepeat();
  const d = Math.random() > 0.5 ? left : right;
  const surface = { onPointerDownCapture: (e: unknown) => { claim(e, { adapter: gripAdapter, ctx: null }); } };
  return (
    <div onPointerDown={(e) => claim(e, { adapter: gripAdapter, ctx: null })} {...surface}>
      <span onPointerDown={d.onPointerDown} />
      <span onPointerDown={(e) => left.onPointerDown(e)} />
      <span onPointerDownCapture={lessHold} />
    </div>
  );
}`,
    'src/house/o.ts': "export function orbit(el: Element) { el.addEventListener('pointerdown', () => {}); el.addEventListener('pointermove', () => {}); }",
  };
  assert.equal(check(files, { 'src/house/o.ts': 'orbit' }), '');
});

test("review 6, M2: what the rule cannot read fails, each with an old candidate's handler in it", () => {
  // The review's two forms: an event named by a variable, and a DOM handler property.
  const named6 = `import { act } from '../api/client.ts';
export function useGrip(el: Element) {
  let at: number | null = null;
  const event = 'pointermove';
  el.addEventListener(event, (e) => { if (at !== null) act('look.change', { at }); });
}`;
  assert.match(check({ 'src/kit/grip.ts': named6 }), named('pointermove'));
  const property = `export function useGrip(el: HTMLElement, onEnd: (x: number) => void) {
  let at: number | null = null;
  el.onpointerup = (e) => { if (at !== null) onEnd(e.clientX); at = null; };
}`;
  assert.match(check({ 'src/kit/grip.ts': property }), named('onpointerup'));
  assert.match(check({ 'src/kit/grip.ts': "export function f(w: Window) { w.onblur = () => {}; }" }), named('onblur'));
  assert.match(check({ 'src/kit/grip.ts': "export function f(el: HTMLElement) { el['onpointercancel'] = () => {}; }" }), named('onpointercancel'));
  assert.match(check({ 'src/kit/grip.ts': "export function f(el: HTMLElement, k: string) { (el as any)[k] = () => {}; }" }), /a property named by an expression = what may be a function/);
  assert.match(check({ 'src/kit/grip.ts': "export function useGrip(k: string) { return { [k]: () => {} }; }" }), /a computed key with what may be a function under it/);
  assert.match(check({ 'src/kit/grip.ts': "export function f(el: Element, n: string) { el.setAttribute(n, 'x'); }" }), /setAttribute\(a name this rule cannot read\)/);
  assert.match(check({ 'src/kit/grip.ts': "export function f(el: Element) { el.setAttribute('onpointerup', 'go()'); }" }), named('onpointerup'));
  // The owner's own file reads as it must.
  assert.equal(check({ 'src/kit/press.ts': "export function own(d: EventTarget) { const ev = 'pointerup'; d.addEventListener(ev, () => {}); }" }), '');
});

test("review 7, M2: the reviewer's five probes, and the rule's two statements each closing a family", () => {
  const old = 'declare const old: { end(): void }; declare const el: HTMLElement;\n';
  // 1. a computed key from a variable naming the handler, spread onto an element: the name is written, (a)
  assert.match(check({ 'src/kit/probe.tsx': old + 'const handler = () => old.end(); const name = "onPointerUp"; const props = { [name]: handler }; export const e = <div {...props} />;' }), named('onPointerUp'));
  // 2. Reflect.set with the name a string: (a); with a name it cannot read: (b)
  assert.match(check({ 'src/kit/probe.ts': old + "Reflect.set(el, 'onpointerup', () => old.end());" }), named('onpointerup'));
  assert.match(check({ 'src/kit/probe.ts': old + "declare const k: string; Reflect.set(el, k, () => old.end());" }), /Reflect\.set with a name that is not a literal/);
  // 3. a template that builds the event: not a literal, (b)
  assert.match(check({ 'src/kit/probe.ts': old + 'el.addEventListener(`pointer${"up"}`, () => old.end());' }), /addEventListener with an event named by an expression/);
  // 4. a helper that registers what it is given: the event's name is written where the helper is called, (a)
  assert.match(check({ 'src/kit/probe.ts': old + "function listen(t: HTMLElement, event: string, h: () => void) { t.addEventListener(event, h); } listen(el, 'pointerup', () => old.end());" }), named('pointerup'));
  // 5. el[name] = handler, the name a const: (a) reads the name; with the name built, (b) reads the handler
  assert.match(check({ 'src/kit/probe.ts': old + "const handler = () => old.end(); const name = 'onpointerup'; (el as any)[name] = handler;" }), named('onpointerup'));
  assert.match(check({ 'src/kit/probe.ts': old + "const handler = () => old.end(); const name = 'on' + 'pointer' + 'up'; (el as any)[name] = handler;" }), /a property named by an expression = what may be a function/);
  // The same with the name built, as a computed key or a reflective call: (b)
  assert.match(check({ 'src/kit/probe.tsx': old + "const handler = () => old.end(); const name = ['on', 'Pointer', 'Up'].join(''); export const e = <div {...{ [name]: handler }} />;" }), /a computed key with what may be a function/);
  assert.match(check({ 'src/kit/probe.ts': old + "declare const k: string; Object.defineProperty(el, k, { value: () => old.end() });" }), /Object\.defineProperty with a name that is not a literal/);
  assert.match(check({ 'src/kit/probe.ts': old + "declare const k: string; Object.assign(el, Object.fromEntries([[k, () => old.end()]]));" }), /Object\.assign: makes property names this rule does not read/);
  // Data under a computed key passes: a value shown not to be a function, here or through a const.
  assert.equal(check({ 'src/kit/data.ts': "export function f(k: string, n: number) { const label = `#${n}`; const o: Record<string, unknown> = { [k]: n * 2, [k + 'x']: label }; o[k] = n > 1 ? 'a' : 'b'; return o; }" }), '');
  // A computed key whose value the rule cannot show to be plain fails, unless its file is listed with a reason; a stale listing fails.
  const data = 'export function f(k: string, v: unknown) { return { [k]: v }; }';
  assert.match(check({ 'src/kit/data.ts': data }), /a computed key with what may be a function under it/);
  assert.equal(check({ 'src/kit/data.ts': data }, {}, {}, { 'src/kit/data.ts': 'a value under its key: data' }), '');
  assert.match(check({ 'src/kit/data.ts': 'export const k = 1;' }, {}, {}, { 'src/kit/data.ts': 'x' }), /COMPUTED lists src\/kit\/data.ts, which computes no key/);
});

test("a key file hears the window's blur for a held key, and nothing of a pointer; a key file with no blur is a stale listing", () => {
  const KEYS = { 'src/studio/keys.ts': 'a held key' };
  const held = "export function useKeys() { const blur = () => {}; window.addEventListener('blur', blur); window.addEventListener('keyup', () => {}); return () => window.removeEventListener('blur', blur); }";
  assert.equal(check({ 'src/studio/keys.ts': held }, {}, KEYS), '');
  assert.match(check({ 'src/studio/keys.ts': held }), named('blur'), "not listed: the blur is the press's");
  assert.match(check({ 'src/studio/keys.ts': `${held}\nexport function f(el: Element) { el.addEventListener('pointerup', () => {}); }` }, {}, KEYS), named('pointerup'));
  assert.match(check({ 'src/studio/keys.ts': `${held}\nexport const ev = 'blur';` }, {}, KEYS), named('blur'), 'a key file gives blur to its listeners and nothing else');
  assert.match(check({ 'src/studio/keys.ts': 'export function f(w: Window) { w.onblur = () => {}; }' }, {}, KEYS), named('onblur'));
  assert.match(check({ 'src/studio/keys.ts': 'export const k = 1;' }, {}, KEYS), /KEYS lists src\/studio\/keys.ts, which listens to no blur/);
});

test("a key that is a const string is a literal; a file in OUTSIDE adds a pointerdown listener for a press outside, and nothing later of the pointer", () => {
  assert.equal(check({ 'src/kit/k.ts': "const KEY = 'bar'; export function f(v: unknown) { return { [KEY]: v }; }" }), '');
  assert.equal(check({ 'src/kit/keys.ts': "export const KEY = 'bar';", 'src/kit/k.ts': "import { KEY } from './keys.ts'; export function f(v: unknown) { return { [KEY]: v }; }" }), '', 'a const imported from a module of src/');
  assert.match(check({ 'src/kit/k.ts': "let KEY = 'bar'; export function f(v: unknown) { return { [KEY]: v }; }" }), /a computed key with what may be a function/, 'a let can change');
  const OUT = { 'src/studio/Bar.tsx': 'a press outside closes it' };
  const away = "export function useAway(close: () => void) { const away = () => close(); document.addEventListener('pointerdown', away, true); return () => document.removeEventListener('pointerdown', away, true); }";
  assert.equal(check({ 'src/studio/Bar.tsx': away }, {}, {}, {}, OUT), '');
  assert.match(check({ 'src/studio/Bar.tsx': away }), /addEventListener\('pointerdown'\)/, 'not listed');
  assert.match(check({ 'src/studio/Bar.tsx': `${away}\nexport function g() { document.addEventListener('pointerup', () => {}); }` }, {}, {}, {}, OUT), named('pointerup'));
  assert.match(check({ 'src/studio/Bar.tsx': 'export const x = 1;' }, {}, {}, {}, OUT), /OUTSIDE lists src\/studio\/Bar.tsx, which adds no pointerdown listener/);
});
