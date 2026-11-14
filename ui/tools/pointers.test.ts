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
const check = (files: Record<string, string>, views: Record<string, string> = {}, keys: Record<string, string> = {}) =>
  pointerProblems(new Map(parseTrees(Object.entries(files)).map((t) => [t.file, t])), OWNER, views, keys).join('\n');
const ADAPTER = "export const gripAdapter = { down: () => [null, []], on: (s: null) => [s, []] };";

test("a control that hears a pointer's later events, or the window's blur, fails, in each form", () => {
  assert.match(check({ 'src/kit/Grip.tsx': 'export function Grip() { return <div onPointerMove={() => {}} />; }' }), /onPointerMove: a pointer's later events/);
  assert.match(check({ 'src/kit/Grip.tsx': 'export function Grip() { return <div onLostPointerCapture={() => {}} />; }' }), /onLostPointerCapture/);
  assert.match(check({ 'src/kit/grip.ts': 'export function useGrip() { return { onPointerUpCapture: () => {} }; }' }), /onPointerUpCapture/);
  assert.match(check({ 'src/kit/grip.ts': "export function useGrip() { window.addEventListener('blur', () => {}); }" }), /addEventListener\('blur'\)/);
  assert.match(check({ 'src/kit/grip.ts': "export function useGrip(el: Element) { el.addEventListener('pointercancel', () => {}); }" }), /addEventListener\('pointercancel'\)/);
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
  const named = `import { act } from '../api/client.ts';
export function useGrip(el: Element) {
  let at: number | null = null;
  const event = 'pointermove';
  el.addEventListener(event, (e) => { if (at !== null) act('look.change', { at }); });
}`;
  assert.match(check({ 'src/kit/grip.ts': named }), /addEventListener with an event named by an expression/);
  const property = `export function useGrip(el: HTMLElement, onEnd: (x: number) => void) {
  let at: number | null = null;
  el.onpointerup = (e) => { if (at !== null) onEnd(e.clientX); at = null; };
}`;
  assert.match(check({ 'src/kit/grip.ts': property }), /onpointerup = …/);
  assert.match(check({ 'src/kit/grip.ts': "export function f(w: Window) { w.onblur = () => {}; }" }), /onblur = …/);
  assert.match(check({ 'src/kit/grip.ts': "export function f(el: HTMLElement) { el['onpointercancel'] = () => {}; }" }), /onpointercancel = …/);
  assert.match(check({ 'src/kit/grip.ts': "export function f(el: HTMLElement, k: string) { (el as any)[k] = () => {}; }" }), /a property named by an expression = …/);
  assert.match(check({ 'src/kit/grip.ts': "export function useGrip(k: string) { return { [k]: () => {} }; }" }), /a function under a computed property name/);
  assert.match(check({ 'src/kit/grip.ts': "export function f(el: Element, n: string) { el.setAttribute(n, 'x'); }" }), /setAttribute\(a name this rule cannot read\)/);
  assert.match(check({ 'src/kit/grip.ts': "export function f(el: Element) { el.setAttribute('onpointerup', 'go()'); }" }), /setAttribute\('onpointerup'\)/);
  // The owner's own file reads as it must.
  assert.equal(check({ 'src/kit/press.ts': "export function own(d: EventTarget) { const ev = 'pointerup'; d.addEventListener(ev, () => {}); }" }), '');
});

test("a key file hears the window's blur for a held key, and nothing of a pointer; a key file with no blur is a stale listing", () => {
  const KEYS = { 'src/studio/keys.ts': 'a held key' };
  const held = "export function useKeys() { window.addEventListener('blur', () => {}); window.addEventListener('keyup', () => {}); }";
  assert.equal(check({ 'src/studio/keys.ts': held }, {}, KEYS), '');
  assert.match(check({ 'src/studio/keys.ts': held }), /addEventListener\('blur'\)/, 'not listed: the blur is the press\'s');
  assert.match(check({ 'src/studio/keys.ts': `${held}\nexport function f(el: Element) { el.addEventListener('pointerup', () => {}); }` }, {}, KEYS), /addEventListener\('pointerup'\)/);
  assert.match(check({ 'src/studio/keys.ts': 'export function f(w: Window) { w.onblur = () => {}; }' }, {}, KEYS), /onblur = …/);
  assert.match(check({ 'src/studio/keys.ts': 'export const k = 1;' }, {}, KEYS), /KEYS lists src\/studio\/keys.ts, which listens to no blur/);
});
