// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A render writes nothing an event can reach (decision 34). What an event,
// a timer or an effect reads of a render goes through one door, opened at
// that render's commit: useCommitted keeps the value its render was given
// and publishes it in a layout effect, so a render React abandons,
// suspends or throws away publishes nothing. tools/style.ts
// (renderWriteProblems) refuses every other write in a render.

import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * useCommitted is the value of the render committed last, read through a stable getter (the same function for the
 * instance's whole life). Its first value is the first render's (nothing can read it before that render commits).
 */
export function useCommitted<T>(value: T): () => T {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return useCallback(() => ref.current, []);
}

/** A handler a control reports, by its name. */
type Handler = (...a: never[]) => unknown;

/** A render's own record: its handlers by name, and the offer of each action that has one. */
export interface Record_ {
  readonly handlers: Map<string, Handler>;
  readonly offers: Map<string, unknown>;
}

/** What a press keeps from its down: plain data only, never a function (decision 34). */
interface Kept {
  readonly names: ReadonlySet<string>;
  readonly offers: ReadonlyMap<string, unknown>;
}

/**
 * The press record of one control instance (decision 34, item 1). The whole rule:
 *
 *   1. A render builds its own record (render): the handlers by name (report), each action's offer if it has
 *      one (an absolute value it said it would do: a switch's next state). One layout effect publishes it whole
 *      (commit), with the control's permission (control.tsx: gestures.draw at the same commit). A render React
 *      abandons publishes nothing.
 *   2. A press's down keeps plain data (down): the names offered then, and their offers. No function.
 *   3. Every later event of the press (the up, a key's repeat, a tick, an adapter's value) runs (run): the instance
 *      still mounted, the gesture's permit not void (the guard's judge, given as permitted), a name offered at the
 *      down, then the handler of that name in the record committed now, with the offer kept at the down when the
 *      action has one, else with the event's own arguments. So a relative step steps from the committed value each
 *      time, and an absolute one does what the control showed when it was pressed.
 *
 * With no down seen (assistive technology's activation), the record committed now, its names and its offers.
 * Pure, so node --test runs it (committed.test.ts).
 */
export interface PressRecord<G> {
  /** A render begins: its own, empty record (written only by that render's reports). */
  render(): Record_;
  /** That render was committed: its record is the one published. */
  commit(r: Record_): void;
  /** The instance is gone: nothing of it runs again. */
  unmount(): void;
  /** A press went down for gesture g: the names and offers committed now are kept for it (its first down only). */
  down(g: G): void;
  /** Runs name for gesture g as the rule says; whether a handler ran. */
  run(g: G | null, permitted: boolean, name: string, args: readonly unknown[]): boolean;
}

const EMPTY: Record_ = { handlers: new Map(), offers: new Map() };

export function createPressRecord<G extends object>(): PressRecord<G> {
  let shown: Record_ = EMPTY;
  let mounted = true;
  const kept = new WeakMap<G, Kept>();
  return {
    render: () => ({ handlers: new Map(), offers: new Map() }),
    commit(r) {
      shown = { handlers: new Map(r.handlers), offers: new Map(r.offers) }; // whole, as it stood at its commit
      mounted = true;
    },
    unmount() {
      mounted = false;
    },
    down(g) {
      if (!kept.has(g)) kept.set(g, { names: new Set(shown.handlers.keys()), offers: new Map(shown.offers) });
    },
    run(g, permitted, name, args) {
      if (!mounted || !permitted) return false;
      const k = (g && kept.get(g)) ?? { names: new Set(shown.handlers.keys()), offers: shown.offers };
      if (!k.names.has(name)) return false; // not offered at the down: it cannot become so during the press
      const fn = shown.handlers.get(name) as ((...a: unknown[]) => unknown) | undefined;
      if (!fn) return false;
      if (k.offers.has(name)) fn(k.offers.get(name));
      else fn(...args);
      return true;
    },
  };
}
