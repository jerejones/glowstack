// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { studio } from './state.ts';

test("FX2d's column: the settings' group open is the studio's, and a change of it alone is kept and told", () => {
  let told = 0;
  const off = studio.subscribe(() => told++);
  try {
    assert.equal(studio.get().group, 'own', 'the look\'s own, as the studio starts');
    studio.setGroup('every');
    assert.equal(studio.get().group, 'every', 'a change of the group alone is kept');
    assert.equal(told, 1, 'and told');
    studio.setGroup('every');
    assert.equal(told, 1, 'the same group again tells nothing');
    studio.setGroup('own');
  } finally {
    off();
  }
});
