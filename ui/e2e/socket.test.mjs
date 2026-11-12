// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The page's connection (slice F3b): the session the page asks for says
// the shell it shows. The socket's rules are socket.test.ts's and
// internal/uiapi's (below).
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, ownServers, playwright, startGlowstack } from './harness.mjs';

// Its tests share the browser, each with a server of its own: they run side by side.
describe('the socket tests', { concurrency: 16 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  // Each test has a server of its own: they run side by side.
  const { gs, test } = ownServers(() => startGlowstack());
  let browser;
  before(async () => {
    if (skip) return;
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
  });

  // A cut socket coming back with its session and a new epoch, "Reconnecting…" meanwhile, a
  // duplicated tab getting its own session, and nothing logged at error level are socket.test.ts's
  // ("a lost socket…", "a duplicated tab keeps the session…", "replaced…") and internal/uiapi's
  // (TestCutSocketKeepsItsSession, TestDuplicatedTabGetsItsOwnSession, TestRoutineSocketsLogNoErrors):
  // the epoch not moved on a reconnect was red there and here. A link that goes silent is
  // socket.test.ts's; the server's limit of screens is TestTooManyScreens.
  test('the session says the shell the page shows: ?shell= and the socket agree', { skip }, async () => {
    for (const [vp, query, want] of [[VIEWPORTS[0], '', 'phone'], [VIEWPORTS[0], '?shell=desktop', 'desktop'], [VIEWPORTS[1], '?shell=phone', 'phone']]) {
      const ctx = await browser.newContext(vp);
      try {
        const page = await ctx.newPage();
        const asked = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/sessions'));
        await page.goto(gs.url + '/v2/' + query, { waitUntil: 'load' });
        assert.equal(JSON.parse((await asked).postData()).device, want, `${vp.viewport.width} px ${query}`);
      } finally {
        await ctx.close();
      }
    }
  });
});
