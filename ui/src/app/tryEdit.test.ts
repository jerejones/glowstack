// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What of the try-on waits to be put on (tryEdit.ts).

import test from 'node:test';
import assert from 'node:assert/strict';
import type { TryOnLook } from '../api/model.ts';
import { changing } from './tryEdit.ts';

test('what waits to be put on: the try-on less a look that is gone (an edit exists only once a change made it)', () => {
  const base = { name: 'x', look: 'x', pattern: 'solid', place: { targets: [], except: [], name: '', spans: [], lights: 0 }, settings: {}, values: {}, pitch: 0.03, see_through: null, brightness: 1, lifetime: null, sets: [] } as const;
  const edit = { ...base, item: 'e1', edit: 'a', sets: ['settings/brightness'] } as unknown as TryOnLook;
  const fresh = { ...base, item: 't1' } as unknown as TryOnLook;
  const gone = { ...edit, item: 'e2', gone: true } as unknown as TryOnLook;
  assert.deepEqual(changing([edit, fresh, gone]).map((l) => l.item), ['e1', 't1']);
  assert.deepEqual(changing(null), []);
});
