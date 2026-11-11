// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Parts of the phone loaded after the first paint (plan 3.4: the first
// load stays under its budget), fetched once the page is idle, so they
// are here when the server is not: a screen opened, or Undo drawn, while
// the link is lost or Glowstack is restarting does not wait on a fetch
// that cannot answer. A load that fails all the same never takes the app
// down: the part says it could not be loaded (`failed`), until the page
// is loaded again (React keeps a lazy part's first answer).

import { lazy, type ComponentType } from 'react';
import { loadIcons } from '../kit/Icon.tsx';

const loads: (() => Promise<unknown>)[] = [];
let started = false;

/**
 * later is React's lazy() for a part of the phone, preloaded once the page
 * is idle, never rejecting: a failed load gives `failed` in the part's
 * place.
 */
export function later<P extends object>(load: () => Promise<ComponentType<P>>, failed: ComponentType<P>): ComponentType<P> {
  let once: Promise<ComponentType<P>> | null = null;
  const get = () => (once ??= load().catch((err: unknown) => {
    once = null; // asked again later, it tries again
    throw err;
  }));
  loads.push(get);
  // A part registered after the preload began (one later part inside another) is fetched at once.
  if (started) void get().catch(() => undefined);
  // The rest of the icon family is asked for with each part, but nothing waits for it: an icon drawn
  // before its shape is in is drawn when it arrives (kit/Icon.tsx). A part never waits on decoration,
  // as the picture of the house must not when Glowstack stops mid-fetch.
  return lazy(() => {
    void loadIcons().catch(() => undefined);
    return get().then((c) => ({ default: c }), () => ({ default: failed }));
  });
}

/** preload fetches every later part once, when the page is idle after its first paint. */
export function preload(): void {
  if (started) return;
  started = true;
  const go = () => {
    void loadIcons().catch(() => undefined);
    for (const load of loads) void load().catch(() => undefined);
  };
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 3000 });
  else setTimeout(go, 1500);
}
