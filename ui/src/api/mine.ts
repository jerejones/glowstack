// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The private topic `mine` (slice F5b): this screen's try-on, what its
// Undo takes back, and a conflict to settle. Sent only to this screen.

import { useTopic } from './useTopic.ts';
import type { Mine } from './types.gen.ts';

/** useMine is this screen's private topic; undefined until it comes. */
export function useMine(): Mine | undefined {
  return useTopic('mine');
}
