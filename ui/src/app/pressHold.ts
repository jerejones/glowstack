// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Nothing moves under a held press on a phone screen (FX1c, review 2, R2-M2, the orchestrator's rule): while a
// pointer is down, nothing arrives that changes a height or covers what is under it, and the picture's fit does
// not run. At the lift both happen together, after the press has been delivered to the control it began on.
//
// What is held is structure: a row coming or going (the Undo row, a look, the fold's row), a claim's words
// changing their line count, a failure surface appearing. Each such part reads its value through useHeld, which
// gives the value as it was when the press began, until the lift. What is not held: values inside what is
// already drawn (a dimmer's number, a strip following the finger), read live as before.
//
// No clock is read: the gate is the pointer's own down and up (and cancel, a lost capture, the window's blur). A
// press is delivered at the lift or at the click the browser dispatches right after it, in the same task: so the
// release is posted as a task of its own (a MessageChannel message: no delay, no clock) and runs once every event of
// that lift has been dispatched. Released sooner, a look another hand took off meanwhile would leave the page before
// the click, and the press would be lost with it. A pointer's next down or move with no button held ends a hold
// whose lift was never heard. A view (tools/pointers.ts, VIEWS): it moves nothing itself and imports nothing that
// sends.

import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';

const downs = new Set<number>();
// The last pointer has lifted, and the release waits for that lift's events to be dispatched.
let lifting = false;
const watchers = new Set<() => void>();
const tell = () => {
  for (const fn of watchers) fn();
};

let listening = false;
function listen(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  const after = new MessageChannel();
  after.port1.onmessage = () => {
    if (!lifting || downs.size > 0) return;
    lifting = false;
    tell();
  };
  const press = (e: PointerEvent) => {
    const was = isPressed();
    downs.add(e.pointerId);
    lifting = false;
    if (!was) tell();
  };
  const lift = (e: PointerEvent) => {
    if (!downs.delete(e.pointerId) || downs.size > 0) return;
    lifting = true;
    after.port2.postMessage(0);
  };
  const all = () => {
    if (downs.size === 0) return;
    downs.clear();
    lifting = true;
    after.port2.postMessage(0);
  };
  // A pointer's own down and its end, heard on the window: the down as it starts (capture), the lift as it bubbles.
  window.addEventListener('pointerdown', press, true);
  window.addEventListener('pointerup', lift);
  window.addEventListener('pointercancel', lift, true);
  window.addEventListener('lostpointercapture', lift, true);
  // A lift never heard (a control kept it to itself): the pointer's next move with no button down.
  window.addEventListener('pointermove', (e: PointerEvent) => {
    if (e.buttons === 0 && downs.has(e.pointerId)) lift(e);
  }, true);
  window.addEventListener('blur', all);
}

function subscribe(fn: () => void): () => void {
  listen();
  watchers.add(fn);
  return () => watchers.delete(fn);
}

/** isPressed says whether a pointer is down on the page now. */
export function isPressed(): boolean {
  return downs.size > 0 || lifting;
}

/** onPress calls fn when a press begins and when the last pointer down lifts; its stop. */
export function onPressChange(fn: () => void): () => void {
  return subscribe(fn);
}

/** usePressed says whether a pointer is down on the page now, as a render reads it. */
export function usePressed(): boolean {
  return useSyncExternalStore(subscribe, isPressed, () => false);
}

/**
 * useHeld is value as it was when the press began, while a pointer is down; else value. A part whose arrival would
 * change a height reads its value through it, so it arrives at the lift (R2-M2). The value kept is the last one a
 * commit drew with no pointer down (written at the commit, never during a render).
 */
export function useHeld<T>(value: T): T {
  const pressed = usePressed();
  const drawn = useRef(value);
  useLayoutEffect(() => {
    if (!pressed) drawn.current = value;
  });
  return pressed ? drawn.current : value;
}
