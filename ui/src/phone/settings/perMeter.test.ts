// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { perMeter, USUAL } from './perMeter.ts';

test("a look's lights per meter, over the strips it is on", () => {
  const strips = [
    { first: 0, last: 59, lights: 60, length: 1 },
    { first: 60, last: 89, lights: 30, length: 1 },
    { first: 90, last: 99, lights: 10, length: 0 },
  ];
  assert.equal(perMeter(strips, [[0, 59]]), 60);
  assert.equal(perMeter(strips, [[60, 89]]), 30);
  assert.equal(perMeter(strips, [[0, 89]]), 45, '90 lights over 2 m');
  assert.equal(perMeter(strips, [[90, 99]]), USUAL, 'an unmeasured strip says nothing');
  assert.equal(perMeter(strips, []), USUAL);
});
