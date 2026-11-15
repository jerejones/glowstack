// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The bands pinned at the phone's foot stand on each other by their measured heights (FX1c, M4): the tab bar says its
// height (--tabs-h, taller at 130% text or with a safe area), a screen's pinned band above it (a place's quick-light
// dock, Tonight's favorites) says its own (--pinned-h), and the screen's dock for a change that did not take stands
// above both (Failed.module.css). Each is set on the phone's column while its element is drawn, as it is measured.

import { useLayoutEffect, type RefObject } from 'react';

/** usePinnedHeight sets name on the phone's column to the element's height, while it is drawn, as it resizes. */
export function usePinnedHeight(ref: RefObject<HTMLElement | null>, name: '--tabs-h' | '--pinned-h'): void {
  useLayoutEffect(() => {
    const el = ref.current;
    const column = el?.closest<HTMLElement>('[data-column]');
    if (!el || !column || typeof ResizeObserver === 'undefined') return;
    const set = () => {
      const h = `${el.getBoundingClientRect().height}px`;
      if (name === '--tabs-h') column.style.setProperty('--tabs-h', h);
      else column.style.setProperty('--pinned-h', h);
    };
    set();
    const watch = new ResizeObserver(set);
    watch.observe(el);
    return () => {
      watch.disconnect();
      if (name === '--tabs-h') column.style.removeProperty('--tabs-h');
      else column.style.removeProperty('--pinned-h');
    };
  }, [ref, name]);
}
