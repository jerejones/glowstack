// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// conflict.settle as pressed (decision 19; WP6 review 1, R2): it names the
// conflict the screen showed, so the server settles that one or nothing.
// Pure, so node --test runs it (conflict.test.ts). Moved from
// phone/adjust.ts, which the studio's panel shares (D3c).

import type { ConflictSettle } from '../api/types.gen.ts';

/** settleCommand is conflict.settle naming the conflict shown at the press. */
export function settleCommand(look: string, keep: 'theirs' | 'mine', shown: { version: string }): ConflictSettle {
  return { look, keep, expect: shown.version };
}
