// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The private topic `mine` (slice F5b): this screen's try-on, what its
// Undo takes back, and a conflict to settle. Sent only to this screen.
//
// A try-on lives in the server's memory with the screen's session. When
// the session is lost (the server restarted, or another tab took the
// screen over: the store's sessionLost), the try-on is gone, and the
// screen says so once, by name, until the person dismisses it or starts
// another.

import { useSyncExternalStore } from 'react';
import { store } from './store.ts';
import { useTopic } from './useTopic.ts';
import type { Mine } from './types.gen.ts';

/** useMine is this screen's private topic; undefined until it comes. */
export function useMine(): Mine | undefined {
  return useTopic('mine');
}

let seen: string | null = null;
let lost: string | null = null;
const listeners = new Set<() => void>();
const setLost = (name: string | null) => {
  if (name === lost) return;
  lost = name;
  for (const fn of listeners) fn();
};

store.subscribe(() => {
  const s = store.getSnapshot();
  const mine = s.topics.mine;
  const now = mine?.tryon?.looks?.[0]?.name ?? null;
  if (s.sessionLost && seen !== null) {
    setLost(seen);
    seen = null;
    return;
  }
  if (mine === undefined) return;
  seen = now;
  if (now !== null) setLost(null);
});

/** lostTryOn is the name of the look whose try-on was lost with the session, or null; dismiss forgets it. */
export function useLostTryOn(): { name: string | null; dismiss: () => void } {
  const name = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => lost,
  );
  return { name, dismiss: () => setLost(null) };
}
