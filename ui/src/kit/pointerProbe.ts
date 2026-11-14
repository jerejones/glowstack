// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A page's pointers without a DOM, for the unit tests of the adapters that
// keep one (the range, the pointer drag, the card's swipe): the guard's
// gestures (gestures.ts) wired to plain EventTargets by listenTo, the same
// wiring control.tsx gives the page, and one control's guard, fed each
// event in the order the page gives them (the document's capture listeners,
// then the control's guard, then the adapter). Tests only: nothing in the
// app imports it.

import { createGestures, listenTo, type Seen } from './gestures.ts';

export interface ProbeControl {
  /** useGated's report: fn is called only with the permit of the event being handled. */
  report: <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => void;
  /** useGated's holds. */
  holds: (pointerId: number) => boolean;
  /** The control becomes inert (the link lost, disabled), then able again. */
  inert(on: boolean): void;
}

export interface ProbePage {
  doc: EventTarget;
  win: EventTarget;
  /** A control on the page, with its guard. */
  control(): ProbeControl;
  /** A pointer goes down on c (the document hears it first, then c's guard), then on runs (the adapter's handler). */
  down(c: ProbeControl, id: number, run: () => void): void;
  move(id: number, run: () => void): void;
  up(c: ProbeControl, id: number, run: () => void): void;
  /** The system cancels pointer id. */
  cancel(c: ProbeControl, id: number, run: () => void): void;
  /** The window loses focus. */
  blur(): void;
}

const seenOf = new WeakMap<ProbeControl, Seen>();

export function probePage(): ProbePage {
  const doc = new EventTarget();
  const win = new EventTarget();
  const g = createGestures();
  listenTo(g, { doc, win });
  const fire = (type: string, fields: Record<string, unknown>) => doc.dispatchEvent(Object.assign(new Event(type), fields));
  return {
    doc,
    win,
    control() {
      const seen = g.seen(false);
      const c: ProbeControl = {
        report: (fn) => (...a) => {
          if (g.judge(g.current, seen)) fn(...a);
        },
        holds: (id) => g.holds(id, seen),
        inert(on) {
          g.draw(seen, on);
        },
      };
      seenOf.set(c, seen);
      return c;
    },
    down(c, id, run) {
      fire('pointerdown', { pointerId: id, button: 0 });
      g.downOn(seenOf.get(c)!, false);
      run();
    },
    move(id, run) {
      fire('pointermove', { pointerId: id });
      run();
    },
    up(c, id, run) {
      fire('pointerup', { pointerId: id });
      g.upOn(seenOf.get(c)!);
      run();
    },
    cancel(c, id, run) {
      fire('pointercancel', { pointerId: id });
      g.cancelOn(seenOf.get(c)!);
      run();
    },
    blur() {
      win.dispatchEvent(new Event('blur'));
    },
  };
}
