// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the reconnecting bar and the gate's reason say after
// "Reconnecting to Glowstack…" while the link is lost (LightsGate.tsx).

import type { Link } from '../api/connection.ts';
import type { Shell } from './routes.ts';
import { WORDS } from '../words.ts';

/**
 * lostWords is the rest of the lost link's line: when the house was as
 * shown, only for a screen that has had the house, and why nothing can be
 * changed, in the server's own words when it serves as many screens as it
 * can.
 */
export function lostWords(link: Link, shell: Shell): { lookedAt: string | null; why: string } {
  return {
    lookedAt: link.seen && link.since !== null ? WORDS.lookedAt(link.since) : null,
    why: link.tooMany ?? WORDS.reconnectingWhy(shell),
  };
}
