// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backFromTry } from './tryFrom.ts';

test('FX2c, TB10: a try-on begun on the shows goes back to them; any other to the studio', () => {
  assert.equal(backFromTry('?from=shows'), 'looks?only=shows');
  assert.equal(backFromTry('?look=lanterns&from=shows'), 'looks?only=shows');
  assert.equal(backFromTry(''), '');
  assert.equal(backFromTry('?look=lanterns'), '');
  assert.equal(backFromTry('?from=elsewhere'), '');
});
