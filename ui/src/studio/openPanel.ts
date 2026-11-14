// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The open settings panel's senders, for Discard (decision 28): Discard
// retires what of a gesture is not sent yet before it clears the try-on,
// so nothing of it goes after. An end already let go of still goes, as
// decision 27 has it, and the server makes nothing of it: it was pressed
// before the clear (its seq is below the clear's mark).

import type { Sender } from '../api/sender.ts';

// Every sender open on the try-on's edits: the panel's, and the chosen row's strip's and handles' in the stack
// (WP9: one instance per subject, decision 31, each with its own sender).
const open = new Set<Sender>();

export const openPanel = {
  /** hold keeps s among the open senders while it lasts; the function it returns lets it go, and leaves it. */
  hold(s: Sender): () => void {
    open.add(s);
    return () => {
      open.delete(s);
      s.leave();
    };
  },
  /** leave retires every open sender's unsent steps (Discard). */
  leave(): void {
    for (const s of [...open]) s.leave();
  },
};
