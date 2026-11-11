// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// lazyRetry is React's lazy() for a part of a screen whose code may be
// asked for while Glowstack cannot answer (a restart, a lost link): the
// load is tried again, 1 s, 2 s, 4 s … then every 10 s apart, and the
// part's fallback (its shape in gray, or its still picture) stays in its
// place meanwhile. A failed load never reaches React, where it would take
// the whole screen down with it.

import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

/** How long to wait before the first retry, and the most between two. */
const FIRST_MS = 1000;
const MOST_MS = 10_000;

// The component's type is React's own lazy() constraint, props of any kind.
export function lazyRetry<T extends ComponentType<any>>(load: () => Promise<{ default: T }>): LazyExoticComponent<T> {
  return lazy(
    () =>
      new Promise<{ default: T }>((ok) => {
        const go = (wait: number) =>
          load().then(ok, () => {
            setTimeout(() => go(Math.min(wait * 2, MOST_MS)), wait);
          });
        go(FIRST_MS);
      }),
  );
}
