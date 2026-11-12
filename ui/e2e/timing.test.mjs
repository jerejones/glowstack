// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What lets the screen say the link is live, in a real browser against
// the real hub (docs/architecture.md, "The socket", section 8; decision 8
// in the records, item 8). The rules themselves are src/api/socket.ts's,
// proven case by case on an injected clock in socket.test.ts (a backlog
// of pongs from before a pause, the floor, a server stopped without a
// close, a healthy pause, a tab hidden for minutes, a link delaying 1 s and
// 2 s each way, clock jumps either way, and the page's own clocks when
// none is injected); the hub's refusal of a stale stamp is internal/uiapi's
// TestCheckEndpoint. This file holds what only the browser can: that
// main.tsx hands the socket the page's own events (shown, pageshow,
// resume, online), and that the real hub's answers open the gate again.
//
// Time is drawn, not waited for: the page runs on Playwright's clock.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, playwright, proxy, startGlowstack, stopClock } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await gs?.stop();
});

/** A hidden tab, under the test's hand: headless pages are always shown. */
function visibility() {
  let hidden = false;
  Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') });
  Object.defineProperty(document, 'hidden', { get: () => hidden });
  window.__hide = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
}

/** open loads the shell behind its own prefix proxy, on Playwright's clock, and waits for it to be live. */
async function open() {
  const px = await proxy(gs.url, '/prefix');
  const ctx = await browser.newContext(VIEWPORTS[0]);
  await ctx.clock.install();
  await ctx.addInitScript(visibility);
  const page = await ctx.newPage();
  const commands = [];
  page.on('request', (r) => { if (/\/api\/ui\/v1\/do\//.test(r.url())) commands.push(r.url()); });
  await page.goto(px.url + '/prefix/v2/', { waitUntil: 'load' });
  await live(page);
  return { px, ctx, page, commands, close: async () => { await ctx.close(); await px.close(); } };
}

/** live waits for the gate to open: the hub's answer to a ping, in real time (the hub is quick). */
const live = (page) => page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 10_000 });
// A healthy pause and a tab hidden for minutes are socket.ts's rule with no wiring of their own
// beyond the page's events (the first test): socket.test.ts holds both on its fake clock
// ("a healthy 8 s pause…", "hidden for minutes, timers a minute apart…").
test('the page hands the socket its events: shown, pageshow and resume are uncertainties, answered at once; online tries again at once', { skip }, async () => {
  const o = await open();
  try {
    for (const [what, fire] of [
      ['shown', () => window.__hide(false)],
      ['pageshow', () => dispatchEvent(new Event('pageshow'))],
      ['resume', () => document.dispatchEvent(new Event('resume'))],
    ]) {
      // live, the event, and the press, in one turn of the page: nothing can answer in between
      // (on a loaded machine a late check shuts the gate for a moment: it waits for it to open)
      const after = await o.page.evaluate(async (f) => {
        while (window.glowstack.stamp() === null) await new Promise((ok) => setTimeout(ok, 20));
        (0, eval)(`(${f})`)();
        return window.glowstack.stamp();
      }, fire.toString());
      assert.equal(after, null, `${what}: an uncertainty, so a press then sends nothing`);
      await live(o.page); // the ping it sent is answered
    }
    // online: a lost link tries again now, not after its wait (1 s, then 2, 4, 8, 10)
    await stopClock(o.page);
    o.px.cut();
    await o.page.getByRole('status').filter({ hasText: 'Reconnecting' }).waitFor();
    await o.page.evaluate(() => dispatchEvent(new Event('online')));
    await live(o.page); // the clock stood still: only the nudge could have tried again
    assert.deepEqual(o.commands, [], 'no command went out');
  } finally {
    await o.close();
  }
});

// The gate shutting within 3.25 s of a silent link and Lost 1.5 s later, and the clocks the page
// gives the socket (durations on performance.now, the time of day on Date.now: the wall clock set
// back a minute, or forward 2.8 s), are socket.test.ts's: "the link dies on a running page…" (on the
// contract's figures) and "with no clocks given…" (connect() with the page's own clocks). Each was
// shown by a planted defect red there before the browser cases were deleted.
