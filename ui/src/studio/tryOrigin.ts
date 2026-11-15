// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The screen's one origin of its pending try-on (tryFrom.ts's rule), watching the private topic `mine` from outside
// React, so it follows the try-on on every screen of the app. Kept for the tab's session (sessionStorage), so a reload
// of a live try-on keeps it; tryFrom.seen drops it there when nothing waits.

import { store } from '../api/store.ts';
import { seen, type From, type Origin } from './tryFrom.ts';

const KEY = 'glowstack.tryFrom';

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function load(): From {
  try {
    return storage()?.getItem(KEY) === 'shows' ? 'shows' : null;
  } catch {
    return null;
  }
}

let origin: Origin = { from: load(), mark: undefined, was: undefined };

function look(): void {
  const mine = store.getSnapshot().topics.mine;
  const now = mine === undefined ? undefined : (mine?.tryon?.looks ?? []).some((l) => !l.gone);
  const next = seen(origin, now);
  if (next === origin) return;
  if (next.from !== origin.from) {
    try {
      if (next.from) storage()?.setItem(KEY, next.from);
      else storage()?.removeItem(KEY);
    } catch {
      // No storage: the origin lasts as long as the page.
    }
  }
  origin = next;
}

store.subscribe(look);
look();

/** beginTry is said as a press begins a new try-on, before its start is sent: where it is begun. */
export function beginTry(from: From): void {
  origin = { ...origin, mark: from };
}

/** startFailed is said when that start did not begin one: its mark is not the next try-on's. */
export function startFailed(): void {
  origin = { ...origin, mark: undefined };
}

/** tryFrom is where the pending try-on was begun. */
export function tryFrom(): From {
  return origin.from;
}
