// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls kit's first property, for the whole kit (F6 reviews 4 and 5;
// kitwalk.mjs): a scroll never changes a value. A real touch scroll begins
// on every control part on /kit, at 390 px. The page's parts are shared
// between kit-walk-scroll-a and -b, which run side by side; the states an
// opener opens, and a mouse wheel at 1440 px, are kit-walk-scroll-states.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { playwright } from './harness.mjs';
import { DESK, PHONE, fingerOf, kitServer, openState, openersOf, parts, pointsOf, walkScrolls, watchKit } from './kitwalk.mjs';

const skip = playwright() ? false : 'PLAYWRIGHT is not set';
let server;
before(async () => {
  if (!skip) server = await kitServer();
});
after(async () => {
  await server?.stop();
});

test(`a scroll never changes a value: a touch scroll begun on every control part on /kit (its even-numbered half), at 390 px`, { skip }, async () => {
  const { ctx, page } = await server.open(PHONE);
  try {
    const kit = await watchKit(page);
    const finger = await fingerOf(page);
    const problems = [];
    const onPage = await parts(page, 'main');
    // the page's parts are shared between two files that run side by side
    const mine = onPage.filter((c) => c.i % 2 === 0);
    const walked = await walkScrolls(page, kit, finger, mine, problems, new Set(), null);
    assert.ok(onPage.length > 150, `found ${onPage.length} control parts on the page`);
    assert.ok(walked >= mine.length, `${walked} touches`);
    assert.deepEqual(problems, []);
  } finally {
    await ctx.close();
  }
});
