// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The try-on's settings screens open their sentence's item as their
// subject (decision 31) once "the one named, or the first" is resolved:
// an omitted item is a selector, not an identity, so the boundary sits
// here, below that choice. When the first sentence changes, the screen is
// a new instance with its own sender; one that waits for the try-on opens
// '' and sends nothing (useTryScreen refuses with no sentence).

import type { ReactNode } from 'react';
import { useShownTryOn } from '../../app/putting.ts';
import { Subject } from '../../kit/subject.ts';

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
  return (
    <Subject kind="item" id={tryItemOf(shown, named)}>
      {children}
    </Subject>
  );
}
