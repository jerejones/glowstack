// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What of a try-on waits to be put on, for the studio's panel and stack.

import type { TryOnLook } from '../api/model.ts';

/** changing is what of the try-on waits to be put on: its looks less one that is gone (an edit exists only once a change made it, decision 28). */
export function changing(looks: readonly TryOnLook[] | null | undefined): TryOnLook[] {
  return (looks ?? []).filter((l) => !l.gone);
}
