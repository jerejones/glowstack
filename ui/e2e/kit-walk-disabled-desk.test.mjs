// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls kit's second property, for the whole kit (F6 reviews 4 and 5;
// kitwalk.mjs), with mouse and keys, 1440 px: a disabled control reports nothing,
// ever. Which controls the lost link (and a wait) must make inert is settled
// before it is cut, and one still enabled fails; so does one that looks
// unavailable while its guard is not inert. Every disabled part on /kit and
// in every state an opener opens is checked, and the first of each
// signature (kitwalk.mjs, parts) is pressed, tapped, dragged, keyed and
// typed at, at each hit region that can differ, with the gate restored
// while it is held (and a Shift pressed on it before release), or at once
// after; a typed number's live field is typed in and Entered while its
// Apply waits; nothing may reach a handler. A press begun on a part at its
// own limit (a stepper's minus at its least) never acts when a sibling
// clears it; a refused Apply's delayed click borrows nothing from a newer
// press held on it. A press or a key begun on an enabled gated part and
// cut while held reports nothing after the cut, released moved or in
// place, with or without a Shift between. The walk is split across pages
// that run side by side (kitwalk.mjs, sharded).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { playwright } from './harness.mjs';
import { DESK, kitServer, walkKitDisabled } from './kitwalk.mjs';

const skip = playwright() ? false : 'PLAYWRIGHT is not set';
let server;
before(async () => {
  if (!skip) server = await kitServer();
});
after(async () => {
  await server?.stop();
});

test('a disabled control reports nothing, ever (mouse and keys, 1440 px): every gated control disables, and nothing done to a disabled one reaches its handler', { skip }, async () => {
  const { problems, walked, states, fallbacks, limits } = await walkKitDisabled(server, DESK, false);
  // what went wrong first: an editor that applied ends its walk early, which the counts below would report instead
  assert.deepEqual(problems, []);
  assert.ok(walked > 60, `walked ${walked} gestures`);
  assert.ok(states >= 3, `in the page and ${states} opened states`);
  assert.ok(fallbacks >= 6, `${fallbacks} delayed clicks, in both editors`);
  assert.ok(limits >= 2, `pressed ${limits} parts at their limits`);
});
