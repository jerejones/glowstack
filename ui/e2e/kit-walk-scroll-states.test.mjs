// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls kit's first property (kitwalk.mjs), in the states an opener
// on /kit opens: a touch scroll on the first control part of each
// signature in every one, at 390 px, and a mouse wheel over the native
// ranges, the page's and the states', at 1440 px (nothing else can take a
// wheel: tools/style.ts), each split across pages that run side by side.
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

test('a scroll never changes a value: a touch scroll begun on every kind of control part in every state an opener on /kit opens, at 390 px', { skip }, async () => {
  const { problems, walked, states } = await walkKitStates(server, false);
  assert.ok(states >= 4, `the controls of ${states} opened states (the sheet, the question, the menu, the editors)`);
  assert.ok(walked > 20, `${walked} touches`);
  assert.deepEqual(problems, []);
});

test('a scroll never changes a value: a mouse wheel over every native range on /kit and in every state an opener opens, at 1440 px', { skip }, async () => {
  const { problems, walked, states } = await walkKitStates(server, true);
  assert.ok(states >= 4, `the controls of ${states} opened states`);
  assert.ok(walked >= 2, `${walked} turns of the wheel`);
  assert.deepEqual(problems, []);
});
