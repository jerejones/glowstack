// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule for a pointer's candidate (pointers.ts), each form tried with a
// planted program: the form behind WP7 review 3's M2 and WP8 review 3's M1
// (a pointer recorded at pointerdown, kept where nothing could end it),
// and the forms that pass.

import test from 'node:test';
import assert from 'node:assert/strict';
import { pointerProblems, type Owner } from './pointers.ts';
import { parseTrees } from './ast.ts';

const check = (files: Record<string, string>, listed: Record<string, { owner: Owner; why: string }>) =>
  pointerProblems(new Map(parseTrees(Object.entries(files)).map((t) => [t.file, t])), listed).join('\n');

const GUARD = { owner: 'guard' as const, why: 'an adapter' };

test("the form behind the findings fails: a pointer kept from its pointerdown, the guard never asked", () => {
  const range = `export function useGrip() {
  const at = { current: null as number | null };
  return { onPointerDown: (e: { pointerId: number }) => { at.current = e.pointerId; } };
}`;
  assert.match(check({ 'src/kit/grip.ts': range }, { 'kit/grip.ts useGrip': GUARD }), /useGrip keeps a pointer from its pointerdown and never asks the guard/);
  const swipe = `export function Card() {
  let at: number | null = null;
  return <div onPointerDown={(e) => { at = e.pointerId; }} />;
}`;
  assert.match(check({ 'src/phone/Card.tsx': swipe }, { 'phone/Card.tsx Card': GUARD }), /Card keeps a pointer from its pointerdown and never asks the guard/);
});

test('a pointerdown handler not listed fails, in each form; a listing with no handler fails', () => {
  assert.match(check({ 'src/kit/a.tsx': 'export function A() { return <div onPointerDownCapture={() => {}} />; }' }, {}), /a pointerdown handler in A that is not listed/);
  assert.match(check({ 'src/kit/b.ts': "export const b = (el: HTMLElement) => el.addEventListener('pointerdown', () => {});" }, {}), /a pointerdown handler in b that is not listed/);
  assert.match(check({ 'src/kit/c.ts': 'export function c() { return { onPointerDown() {} }; }' }, {}), /a pointerdown handler in c that is not listed/);
  assert.match(check({ 'src/kit/d.ts': 'export const d = 1;' }, { 'kit/d.ts gone': GUARD }), /POINTER_DOWNS lists 'kit\/d.ts gone', which no pointerdown handler/);
});

test("a view's pointer that sends fails", () => {
  const house = `import { act } from '../api/client.ts';
export function view(el: HTMLElement) { el.addEventListener('pointerdown', () => act('x', {})); }`;
  assert.match(check({ 'src/house/v.ts': house }, { 'house/v.ts view': { owner: 'view', why: 'orbit' } }), /listed as a view's pointer, but its file imports what sends/);
});

test("the forms that pass: an adapter that asks the guard, the owner's own record, a view that sends nothing", () => {
  const adapter = `export function useGrip({ holds }: { holds: (id: number) => boolean }) {
  let at: number | null = null;
  return { onPointerDown: (e: { pointerId: number }) => { if (holds(e.pointerId)) at = e.pointerId; } };
}`;
  const record = "export function listen(doc: EventTarget) { doc.addEventListener('pointerdown', () => {}, true); }";
  const view = "export function orbit(el: HTMLElement) { el.addEventListener('pointerdown', () => {}); }";
  assert.equal(
    check(
      { 'src/kit/grip.ts': adapter, 'src/kit/rec.ts': record, 'src/house/o.ts': view },
      { 'kit/grip.ts useGrip': GUARD, 'kit/rec.ts listen': { owner: 'record', why: 'the record' }, 'house/o.ts orbit': { owner: 'view', why: 'orbit' } },
    ),
    '',
  );
});
