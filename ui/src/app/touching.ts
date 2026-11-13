// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether a control on the screen is being dragged now (app/useLive.ts
// counts the thumbs that are down), so nothing else moves under it: a tag
// arriving waits (phone/useOthers.ts). Its own module, so Tonight's first
// load has it without the drag code.

import { useSyncExternalStore } from 'react';

let held = 0;
const watchers = new Set<() => void>();

/** hold counts a thumb down (+1) or up (-1). */
export function hold(d: number): void {
  held += d;
  for (const fn of watchers) fn();
}

/** useTouching says whether a control on this screen is being dragged now. */
export function useTouching(): boolean {
  return useSyncExternalStore(
    (fn) => {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    () => held > 0,
  );
}
