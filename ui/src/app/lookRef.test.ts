// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { lookRef } from './lookRef.ts';

test('a look in the library is tried on by its id, a show that is only a show by its pattern (FX4, T19)', () => {
  for (const [name, l, want] of [
    ['a saved look', { id: 'ember-walk', pattern: 'comet', show: false }, { look: 'ember-walk' }],
    ['a saved look that plays a show', { id: 'harvest-look', pattern: 'harvest', show: true }, { look: 'harvest-look' }],
    ['a show saved in a session: no look of its own', { id: 'new-show', pattern: 'new-show', show: true }, { pattern: 'new-show' }],
    ['a look with no show field', { id: 'plain', pattern: 'solid' }, { look: 'plain' }],
  ] as const) {
    assert.deepEqual(lookRef(l), want, name);
  }
});
