// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A held button's press as its adapter (press.ts, decision 29): a stepper's
// minus or plus. It has no moves of its own: it is held, and it ends. Its
// steps are pressRepeat.ts's, on the press's own timer.

import type { Adapter } from './press.ts';

export const holdAdapter: Adapter<null, null> = { down: () => [null, []], on: (s) => [s, []] };
