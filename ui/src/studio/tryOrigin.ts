// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The screen's one origin of its pending try-on (tryFrom.ts's rule), watching the private topic `mine` from outside
// React, so it follows the try-on on every screen of the app. Its word and its group are kept for the tab's session
// (sessionStorage), so a reload of the same group keeps it; tryFrom.seen drops it at the first sight that is not that
// group. A start's mark is the page's alone: a reload before its group is seen loses it (the group is then from nowhere).

import { store } from '../api/store.ts';
import { kept, restored, seen, settled, sightOf, type From, type Mark, type Origin } from './tryFrom.ts';

const KEY = 'glowstack.tryFrom';

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function load(): Origin {
  try {
    return restored(storage()?.getItem(KEY) ?? null);
  } catch {
    return restored(null);
  }
}

let origin: Origin = load();

function set(next: Origin): void {
  if (next === origin) return;
  const was = kept(origin);
  origin = next;
  const now = kept(next);
  if (now === was) return;
  try {
    if (now) storage()?.setItem(KEY, now);
    else storage()?.removeItem(KEY);
  } catch {
    // No storage: the origin lasts as long as the page.
  }
}

function look(): void {
  const mine = store.getSnapshot().topics.mine;
  set(seen(origin, sightOf(mine?.tryon?.looks, mine !== undefined)));
}

store.subscribe(look);
look();

/** beginTry is said once a start is admitted (the lock let it be sent), before it is sent: where it was pressed. */
export function beginTry(from: From): Mark {
  const mark: Mark = { from };
  set({ ...origin, mark });
  return mark;
}

/** settleTry is said with that start's answer: only its own refusal drops its mark; an unsure answer settles nothing. */
export function settleTry(mark: Mark, out: { kind: 'done' | 'refused' | 'unconfirmed' | 'restarted' }): void {
  set(settled(origin, mark, out.kind));
}

/** tryFrom is where the pending try-on was begun. */
export function tryFrom(): From {
  return origin.from;
}
