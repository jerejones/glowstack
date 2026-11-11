// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What lets the screen say the link is live, in a real browser against
// the real hub (docs/architecture.md, "The socket", section 8; decision 8
// in the records, item 8). The rules themselves are src/api/socket.ts's,
// proven case by case on an injected clock in socket.test.ts (a backlog
// of pongs from before a pause, the floor, a server stopped without a
// close, a healthy pause, a tab hidden for minutes, a link delaying 1 s and
// 2 s each way, clock jumps either way); the hub's refusal of a stale
// stamp is internal/uiapi's TestCheckEndpoint. This file holds what only
// the browser can: that main.tsx hands the socket the page's own clocks
// (durations on performance.now, the wall on Date.now) and its own events
// (shown, pageshow, resume, online), and that the real hub's answers open
// the gate again.
//
// Time is drawn, not waited for: each page runs on Playwright's clock.
// runFor is time passing with the page's timers running (a dead link's
// seconds); fastForward is time passing while they could not run (the
// debugger's pause, a hidden tab's throttled timers): each due timer fires
// once at the end; setSystemTime moves the wall clock alone. In every
// Checking or Lost case a press would send nothing (stamp() is null) and
// no command goes out.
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

const gate = (page) => page.evaluate(() => document.querySelector('[data-gate]')?.getAttribute('data-live'));
/** live waits for the gate to open: the hub's answer to a ping, in real time (the hub is quick). */
const live = (page) => page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 10_000 });
const lostBar = (page) => page.getByRole('status').filter({ hasText: 'Reconnecting to Glowstack…' }).first();
const stamp = (page) => page.evaluate(() => window.glowstack.stamp());

/** nothingSent checks a press now would send nothing: stamp() is null and no command went out. */
async function nothingSent(o) {
  assert.equal(await stamp(o.page), null, 'a press finds no stamp');
  assert.deepEqual(o.commands, [], 'no command went out');
}

/** shutBy runs the page's timers for ms in steps and returns when the gate shut, in ms, or null. */
async function shutBy(page, ms, step = 250) {
  for (let t = step; t <= ms; t += step) {
    await page.clock.runFor(step);
    if ((await gate(page)) !== 'true') return t;
  }
  return null;
}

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

test('the server stopped without a close: the gate shuts within 3.25 s of its time, then Lost; nothing is sent; started, it comes back', { skip }, async () => {
  const o = await open();
  try {
    process.kill(gs.pid, 'SIGSTOP');
    let shut, lost;
    try {
      shut = await shutBy(o.page, 4000);
      assert.ok(shut !== null && shut <= 3250, `live ${shut} ms after the server stopped`);
      await nothingSent(o);
      for (lost = shut; lost <= shut + 2000 && !(await lostBar(o.page).count()); lost += 250) await o.page.clock.runFor(250);
      assert.ok(lost - shut <= 1500, `Lost ${lost - shut} ms after the gate shut`);
      assert.equal(await gate(o.page), 'false', 'every control that changes the lights is off');
      await nothingSent(o);
    } finally {
      process.kill(gs.pid, 'SIGCONT');
    }
    // the socket is given up 5 s into Lost and tried again within 1 s more
    await o.page.clock.runFor(7000);
    await live(o.page);
  } finally {
    await o.close();
  }
});

test('durations are on the monotonic clock: the wall clock set back a minute, a dead link still shuts within 3.25 s', { skip }, async () => {
  const o = await open();
  try {
    await o.page.clock.setSystemTime(Date.now() - 60_000);
    o.px.release(0); // dead from now
    const shut = await shutBy(o.page, 4000);
    assert.ok(shut !== null && shut <= 3250, `live ${shut} ms after the link died`);
    await nothingSent(o);
  } finally {
    await o.close();
  }
});

test('the wall clock set forward 2.8 s: Checking until a new ping is answered', { skip }, async () => {
  const o = await open();
  try {
    o.px.hold(); // no answer may come between the jump and the press
    await o.page.clock.setSystemTime(Date.now() + 2800);
    assert.equal(await stamp(o.page), null, 'a forward jump is an uncertainty');
    o.px.unhold();
    await live(o.page);
    assert.ok(await stamp(o.page), 'and the hub\'s answer opens it');
  } finally {
    await o.close();
  }
});

test('a healthy 8 s pause: Checking on resume, live after one round trip, never Lost', { skip }, async () => {
  const o = await open();
  try {
    o.px.hold(); // no answer may come between the pause and the press
    await o.page.clock.fastForward(8000); // no timer ran for 8 s; the late one runs now
    assert.equal(await stamp(o.page), null, 'Checking: what it knew is 8 s old');
    o.px.unhold();
    await live(o.page);
    assert.equal(await lostBar(o.page).count(), 0, 'never Lost');
  } finally {
    await o.close();
  }
});

test('a tab hidden for minutes, its timers a minute apart, then shown: never a false loss', { skip }, async () => {
  const o = await open();
  try {
    await o.page.evaluate(() => window.__hide(true));
    for (let i = 0; i < 3; i++) {
      await o.page.clock.fastForward(50_000); // a throttled timer, 50 s late: an uncertainty, and a ping
      await live(o.page); // answered, in real time
      assert.equal(await lostBar(o.page).count(), 0, `a false loss ${(i + 1) * 50} s into hiding`);
    }
    await o.page.evaluate(() => window.__hide(false));
    await live(o.page);
    await o.page.clock.runFor(2000);
    assert.equal(await gate(o.page), 'true', 'it stays live');
    assert.equal(await lostBar(o.page).count(), 0);
  } finally {
    await o.close();
  }
});
