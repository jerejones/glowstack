// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls kit's first property (kitwalk.mjs), in the states an opener
// on /kit opens: a touch scroll on the first control part of each scroll
// signature in every one, at 390 px, split across pages that run side by
// side.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { playwright } from './harness.mjs';
import { kitServer, walkKitStates } from './kitwalk.mjs';

const skip = playwright() ? false : 'PLAYWRIGHT is not set';
let server;
before(async () => {
  if (!skip) server = await kitServer();
});
after(async () => {
  await server?.stop();
});

test('a scroll never changes a value: a touch scroll begun on every kind of control part in every state an opener on /kit opens, at 390 px', { skip }, async (t) => {
  const { problems, walked, states } = await walkKitStates(server);
  t.diagnostic(`walked ${walked}: ${JSON.stringify({ walked, states })}`);
  assert.ok(states >= 4, `the controls of ${states} opened states (the sheet, the question, the menu, the editors)`);
  assert.ok(walked >= 8, `${walked} touches over ${states} states`);
  assert.deepEqual(problems, []);
});

// A mouse wheel never changes a value: nothing of Glowstack's listens to a wheel, and no control is
// one a wheel steps (tools/style.ts: no wheel handler, no NumberField, no number input). A slider
// given an onWheel that set its value, through the guard or around it, was red there and green in
// the wheel walk this file had, which turned the wheel over every native range at 1440 px.
