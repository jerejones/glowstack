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
const check = (files: Record<string, string>, views: Record<string, string> = {}) =>
  pointerProblems(new Map(parseTrees(Object.entries(files)).map((t) => [t.file, t])), OWNER, views).join('\n');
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
