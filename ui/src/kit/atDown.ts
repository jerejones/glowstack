// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A completed press runs what it went down on (K2b, item 1; decision 31's
// addendum, item 1, made the kit's rule). Every control reports its
// completed presses through its guard (control.tsx's useGated, report):
// each render, the handlers it reports are recorded in order (render,
// slot, commit); at a press's down (the guard's pointerdown capture, and
// its keydown capture, a key's first down only) the guard keeps the
// handlers of the render then shown, for that gesture; and when the press
// completes, the handler it runs is that one, never a later render's
// (choose). A press on "Remove" under Red removes Red; a press on "White on
// Porch rail" lights Porch rail. If the slot no longer holds the handler it
// held at the down (another handler in its place: a render that reported in
// another order), the press is refused rather than run a guess.
//
// What a handler kept at the down may still read that is newer: what it
// reads through a ref or a store at the moment it runs (a version it names
// is the one it read, and decision 19's refusals protect what changed
// since), and the value a control computes from the event itself (a row's
// id from the row pressed). A control that went inert or away between the
// down and the release runs nothing: the guard's permit (draw, judge) and
// the unmount stand before this rule is asked. A held stepper's ticks are
// not presses of this kind (take, which keeps the gesture and not the
// handler: each tick steps from the value shown then).
//
// Pure, so node --test runs it (atDown.test.ts).

export interface AtDown<G> {
  /** A render begins: its handlers are recorded afresh. */
  render(): void;
  /** A handler reported in the render now: its slot, or -1 outside a render (a handler's own nested report). */
  slot(fn: unknown): number;
  /** The render was committed (shown): its handlers are the ones a down keeps. */
  commit(): void;
  /** A press went down on the control, for gesture g: the shown render's handlers are kept for it (its first down only). */
  down(g: G): void;
  /** What the press of gesture g runs for slot k, reported now as fn: the handler kept at its down, fn when it kept none, or null (refused). */
  choose<F>(g: G | null, k: number, fn: F): F | null;
}

/** The source of a handler, to know it is still the same handler in its slot. */
const sourceOf = (f: unknown) => (typeof f === 'function' ? Function.prototype.toString.call(f) : String(f));

export function createAtDown<G extends object>(): AtDown<G> {
  let rendering: unknown[] | null = null;
  let shown: unknown[] = [];
  const kept = new WeakMap<G, unknown[]>();
  return {
    render() {
      rendering = [];
    },
    slot(fn) {
      if (!rendering) return -1;
      rendering.push(fn);
      return rendering.length - 1;
    },
    commit() {
      if (rendering) shown = rendering;
      rendering = null;
    },
    down(g) {
      if (!kept.has(g)) kept.set(g, [...shown]);
    },
    choose(g, k, fn) {
      if (k < 0 || !g) return fn;
      const at = kept.get(g);
      if (!at) return fn; // no down seen here (assistive technology's activation): the handler shown now
      if (k >= at.length) return null;
      const then = at[k];
      if (then === undefined || sourceOf(then) !== sourceOf(fn)) return null; // another handler in its slot: refused
      return then as typeof fn;
    },
  };
}
