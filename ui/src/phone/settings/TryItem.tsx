// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The try-on's settings screens are for one sentence: the one named, or the
// first. Its children are drawn for that item, keyed by it, so when the first
// sentence changes the screen is a new one with its own sender. One that waits
// for the try-on gets '' and sends nothing (useTryScreen refuses with no sentence).

import { Fragment, type ReactNode } from 'react';
import { useShownTryOn } from '../../app/saving.ts';

/**
 * tryItemOf is the item a try-on settings screen is for: the one named, or with none named the first; '' while
 * the try-on is not known and none is named (a screen that waits, and sends nothing).
 */
export function tryItemOf(shown: { looks?: readonly { item: string }[] | null } | null | undefined, named: string | undefined): string {
  if (named !== undefined) return named;
  return shown?.looks?.[0]?.item ?? '';
}

export function TryItem({ named, children }: { named: string | undefined; children: (item: string) => ReactNode }) {
  const item = tryItemOf(useShownTryOn(), named);
  return <Fragment key={item}>{children(item)}</Fragment>;
}
