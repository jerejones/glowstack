// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls kit's first property, for the whole kit (F6 reviews 4 and 5;
// kitwalk.mjs): a scroll never changes a value. A real touch scroll begins
// on the first control part of each signature on /kit (kitwalk.mjs, parts),
// at 390 px, split across pages that run side by side; the states an opener
// opens, and a mouse wheel at 1440 px, are kit-walk-scroll-states. One
// straight scroll a signature (kitwalk.mjs, WIRED's note): the slow, held
// and diagonal paths are kit.test.mjs's M1 and M7.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { playwright } from './harness.mjs';
import { kitServer, walkKitScrolls } from './kitwalk.mjs';

const skip = playwright() ? false : 'PLAYWRIGHT is not set';
let server;
before(async () => {
  if (!skip) server = await kitServer();
});
after(async () => {
  await server?.stop();
});

test('a scroll never changes a value: a touch scroll begun on every kind of control part on /kit, at 390 px', { skip }, async () => {
  const { problems, walked, parts, reps } = await walkKitScrolls(server);
  assert.ok(parts > 150, `found ${parts} control parts on the page`);
  assert.ok(walked >= reps, `${walked} touches on ${reps} parts`);
  assert.deepEqual(problems, []);
});
