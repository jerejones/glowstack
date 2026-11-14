// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The try-on's settings screens open their sentence's item as their
// subject (decision 31) once "the one named, or the first" is resolved:
// an omitted item is a selector, not an identity, so the boundary sits
// here, below that choice. When the first sentence changes, the screen is
// a new instance with its own sender; one that waits for the try-on opens
// '' and sends nothing (useTryScreen refuses with no sentence).

import { useRef, type ReactNode } from 'react';
import { useShownTryOn } from '../../app/putting.ts';
import { useKeepFocus } from '../../kit/members.ts';
import { Subject } from '../../kit/subject.ts';
import styles from './TryItem.module.css';

/**
 * tryItemOf is the item a try-on settings screen is for: the one named, or with none named the first; '' while
 * the try-on is not known and none is named (a screen that waits, and sends nothing).
 */
export function tryItemOf(shown: { looks?: readonly { item: string }[] | null } | null | undefined, named: string | undefined): string {
  if (named !== undefined) return named;
  return shown?.looks?.[0]?.item ?? '';
}

export function TryItem({ named, children }: { named: string | undefined; children: ReactNode }) {
  const shown = useShownTryOn();
  const item = tryItemOf(shown, named);
  // Focus after a remount (K2b, item 6): the memory of where the keyboard was is kept here, above the boundary, so
  // when the resolved sentence changes under it, the keyboard lands on the replacement's heading; never taken from
  // elsewhere (only when focus was inside and the remount took it).
  const outer = useRef<HTMLDivElement | null>(null);
  useKeepFocus(outer, item, () => {
    // Its own heading (a settings screen's), or the heading of the sheet or screen it is drawn in (For how long's).
    const el = outer.current;
    return el?.querySelector<HTMLElement>('[data-heading], h1, h2') ?? el?.closest('dialog, [role="dialog"], main')?.querySelector<HTMLElement>('[data-heading], h1, h2');
  });
  return (
    <div ref={outer} className={styles.item}>
      <Subject kind="item" id={item}>
        {children}
      </Subject>
    </div>
  );
}
