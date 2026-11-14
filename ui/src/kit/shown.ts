// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A completed press runs what it went down on (decision 31's addendum,
// item 1, the kit's rule; K2c, after K2b review 1, M1). The whole rule:
//
//   1. A control reports each of its handlers in its render, by a name it
//      gives (useGated's report('press', onPress), control.tsx). They go into
//      that render's own record, a map made for it, and nowhere else.
//   2. A render's record is the shown one from that render's commit (its
//      layout effect). A render React abandons, suspends or throws away
//      commits nothing, so nothing it wrote is ever seen by an event.
//   3. At a press's down (the guard's pointerdown capture, a key's first
//      keydown) the record shown then is kept for that press's gesture.
//   4. When the press completes, the handler its report runs is the kept
//      record's of the same name: the one shown when it went down, never a
//      later render's. With no down seen on the control (an activation by
//      assistive technology), the one shown now.
//
// Identity is the name the control's source gives the handler, not its
// order in a render nor its text: two handlers alike in their source are two
// names. A name the kept record lacks was offered by no render shown at the
// down: the press runs nothing, which is what it went down on (a control with
// no such action then). Nothing is refused, so nothing is refused silently.
//
// What a kept handler may still read that is newer is unchanged: what it
// reads through a ref or a store when it runs (a version it names is the one
// it read; decision 19's refusals protect what changed since), and what the
// control computes from the event (a row's index from the row pressed). A
// control gone inert or away between the down and the release runs nothing:
// the guard's permit (draw, judge) and the unmount stand before this rule.
// tools/style.ts holds every control to reporting in its render, by a name
// used once (a report made inside a function would be no render's).
//
// Pure, so node --test runs it (shown.test.ts).

/** A render's own record of the handlers it reports, by name. */
export type Reported = Map<string, unknown>;

export interface Shown<G> {
  /** A render begins: its own, empty record (written only by that render's reports). */
  render(): Reported;
  /** That render was committed (its layout effect): its record, as it stands now, is the one shown. */
  commit(r: Reported): void;
  /** A press went down for gesture g: the record shown now is kept for it (its first down only). */
  down(g: G): void;
  /** The handler named for gesture g: its kept record's, or, with nothing kept for it, the shown record's. */
  pick(g: G | null, name: string): unknown;
}

export function createShown<G extends object>(): Shown<G> {
  let shown: Reported = new Map();
  const kept = new WeakMap<G, Reported>();
  return {
    render: () => new Map(),
    commit(r) {
      shown = new Map(r); // what the render wrote, as it stood at its commit: a report made later writes nothing shown
    },
    down(g) {
      if (!kept.has(g)) kept.set(g, shown);
    },
    pick(g, name) {
      return ((g && kept.get(g)) ?? shown).get(name);
    },
  };
}
