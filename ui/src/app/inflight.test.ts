// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { held, track } from './inflight.ts';
import type { Outcome } from '../api/commands.ts';

test('what is unanswered holds every other control, not its own, until it is answered', async () => {
  let answer!: (o: Outcome) => void;
  const out = new Promise<Outcome>((ok) => (answer = ok));
  assert.equal(held(), false);
  track(out, 'strip:a');
  assert.equal(held(), true, 'anything else waits');
  assert.equal(held('strip:a'), false, 'the strip being dragged goes on');
  assert.equal(held('strip:b'), true);
  answer({ kind: 'refused', code: 'x', text: 'no' });
  await out;
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(held(), false, 'a refusal is an answer too');
});
