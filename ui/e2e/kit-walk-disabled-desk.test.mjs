// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls kit's second property, for the whole kit (F6 reviews 4 and 5;
// kitwalk.mjs), with mouse and keys, 1440 px: a disabled control reports nothing, ever. The
// rule itself (which gesture may act, for every order of events) is
// ui/src/kit/gestures.ts's, held by gestures.test.ts; that every control
// reports through its guard and sits in one is tools/style.ts's
// (guardProblems). This walk holds what only a page shows: which controls
// the lost link (and a wait) must make inert is settled before it is cut,
// and one still enabled fails, as does one that looks unavailable while
// its guard is not inert (every part on /kit and in every state an opener
// opens); and, as the wiring's backstop, the first disabled part of each
// kind of control is tapped (React Aria's delayed click included) with
// nothing reaching a handler. A part at its own limit, an editor's refused
// Apply, a typed number's live field and each kind of enabled gated
// control cut while held are pressed once. The walk is split across pages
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

test('a disabled control reports nothing, ever (mouse and keys, 1440 px): every gated control disables, and nothing done to a disabled one reaches its handler', { skip }, async (t) => {
  const { problems, walked, states, fallbacks, limits } = await walkKitDisabled(server, DESK, false);
  t.diagnostic(`walked ${walked}: ${JSON.stringify({ walked, states, fallbacks, limits })}`);
  // what went wrong first: an editor that applied ends its walk early, which the counts below would report instead
  assert.deepEqual(problems, []);
  assert.ok(walked >= 20, `walked ${walked} gestures, one or two a kind of control`);
  assert.ok(states >= 3, `in the page and ${states} opened states`);
  assert.ok(fallbacks >= 2, `${fallbacks} delayed clicks, in both editors`);
  assert.ok(limits >= 2, `pressed ${limits} parts at their limits`);
});
