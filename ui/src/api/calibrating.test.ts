// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHolds } from './calibrating.ts';

test('the screen shows Calibrate while any part holds it; the watch is told only when that changes', () => {
  let told = 0;
  const h = createHolds(() => told++);
  assert.equal(h.now(), false);
  const a = h.hold();
  const b = h.hold();
  assert.deepEqual([h.now(), told], [true, 1]);
  a();
  a(); // a second call does nothing
  assert.deepEqual([h.now(), told], [true, 1]);
  b();
  assert.deepEqual([h.now(), told], [false, 2]);
});
