// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The open settings panel's sender, for Discard (decision 28): Discard
// retires what of a gesture is not sent yet before it clears the try-on,
// so nothing of it goes after. An end already let go of still goes, as
// decision 27 has it, and the server makes nothing of it: it was pressed
// before the clear (its seq is below the clear's mark).

import type { Sender } from '../api/sender.ts';

let open: Sender | null = null;

export const openPanel = {
  /** hold makes s the open panel's sender while it lasts; the function it returns lets it go, and leaves it. */
  hold(s: Sender): () => void {
    open = s;
    return () => {
      if (open === s) open = null;
      s.leave();
    };
  },
  /** leave retires the open panel's unsent steps (Discard). */
  leave(): void {
    open?.leave();
  },
};
