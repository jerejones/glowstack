// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What this screen has sent and not yet had answered (the rule WP3's
// second review set for every screen that changes the lights: a command is
// built, complete, at the press, from what is on screen then; and nothing
// on the screen can be changed while something it sent is unanswered, so
// nothing pressed meanwhile is built on a state the house may not be in).
//
// Each command a control sends is tracked under its owner (a card's strip,
// a card's take-off, a dimmer). useHeld(owner) says whether the controls
// that are not that owner wait: a thumb dragging a strip keeps dragging it
// (its values go one at a time, the newest waiting: plan 3.2, "Order"),
// while every other control waits for the answer.

import { useSyncExternalStore } from 'react';
import type { Outcome } from '../api/commands.ts';

const open = new Map<string, number>();
let version = 0;
const watchers = new Set<() => void>();
const changed = () => {
  version++;
  for (const fn of watchers) fn();
};

/** track counts an outcome as unanswered, under its owner, until it settles. */
export function track(outcome: Promise<Outcome>, owner: string): void {
  open.set(owner, (open.get(owner) ?? 0) + 1);
  changed();
  void outcome.finally(() => {
    const n = (open.get(owner) ?? 1) - 1;
    if (n <= 0) open.delete(owner);
    else open.set(owner, n);
    changed();
  });
}

/** held says whether anything but `owner` is unanswered. */
export function held(owner?: string): boolean {
  for (const k of open.keys()) if (k !== owner) return true;
  return false;
}

/** useHeld is held(owner), kept current. */
export function useHeld(owner?: string): boolean {
  useSyncExternalStore(
    (fn) => {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    () => version,
  );
  return held(owner);
}
