// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The socket's timing model in a real browser (docs/architecture.md, "The
// socket", section 8; slice F3b, review 3): clock jumps either way, a
// clock constantly wrong, timers that run late on every tick, one long
// pause, a healthy idle link and a healthy hidden tab, and a command's
// stamp from the page put to the server's real gate.
//
// The page's wall clock is moved by replacing Date.now (the one thing the
// client reads it through); its monotonic clock, performance.now, is left
// alone, as a phone's is. Late timers are made by stretching the
// watchdog's 250 ms timeout; a pause by stopping the page's JavaScript in
// the debugger. A dead link is the prefix proxy frozen: nothing passes,
// nothing is closed.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, playwright, proxy, startGlowstack } from './harness.mjs';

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

/** The page's clocks and timers under the test's hand (an init script). */
function controls() {
  const realNow = Date.now.bind(Date);
  let offset = 0;
  Date.now = () => realNow() + offset;
  const realSetTimeout = window.setTimeout.bind(window);
  let watchdog = 250;
  window.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms === 250 ? watchdog : ms, ...args);
  let hidden = false;
  Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') });
  Object.defineProperty(document, 'hidden', { get: () => hidden });
  window.__test = {
    jump: (ms) => { offset += ms; },
    watchdogEvery: (ms) => { watchdog = ms; },
    hide: (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); },
  };
}

/** open loads the shell behind its own prefix proxy, with the controls, and waits for it to be live. */
async function open(opts = {}) {
  const px = await proxy(gs.url, '/prefix');
  const ctx = await browser.newContext(VIEWPORTS[1]);
  await ctx.addInitScript(controls);
  if (opts.offset) await ctx.addInitScript((ms) => window.__test.jump(ms), opts.offset);
  const page = await ctx.newPage();
  await page.goto(px.url + '/prefix/v2/', { waitUntil: 'load' });
  await live(page, 20_000);
  return { px, ctx, page, close: async () => { await ctx.close(); await px.close(); } };
}

const gate = (page) => page.evaluate(() => document.querySelector('[data-gate]')?.getAttribute('data-live'));
const live = (page, timeout = 10_000) =>
  page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout });
const bar = (page) => page.getByRole('status').filter({ hasText: 'Reconnecting to Glowstack…' }).first();

/** lostWithin waits for the reconnecting bar and returns how long it took, in seconds. */
async function lostWithin(page, seconds) {
  const t0 = Date.now();
  await bar(page).waitFor({ timeout: seconds * 1000 });
  assert.equal(await gate(page), 'false', 'every control that changes the lights is off');
  return (Date.now() - t0) / 1000;
}

/** stays checks the gate stays live for ms, sampling it. */
async function stays(page, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    assert.equal(await bar(page).count(), 0, 'no reconnecting bar on a healthy link');
    await page.waitForTimeout(250);
  }
}

/** check puts the page's own stamp to the server's gate, after waiting holdMs, as a held-up request would. */
async function check(page, stamp, holdMs = 0) {
  const { session, epoch } = await page.evaluate(() => ({ session: window.glowstack.session(), epoch: window.glowstack.epoch() }));
  if (holdMs) await new Promise((ok) => setTimeout(ok, holdMs));
  const res = await fetch(gs.url + '/api/ui/v1/do/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session, epoch, fresh: stamp }) });
  return { status: res.status, body: await res.json() };
}

test('the wall clock set back a minute: a dead link still shows lost in about 4 s', { skip }, async () => {
  const o = await open();
  try {
    await o.page.evaluate(() => window.__test.jump(-60_000));
    o.px.freeze();
    const s = await lostWithin(o.page, 8);
    assert.ok(s <= 5.5, `lost after ${s} s`);
  } finally {
    await o.close();
  }
});

test('the wall clock set forward 2.8 s: nothing may be sent until the server is heard, and a held-up press is refused', { skip }, async () => {
  const o = await open();
  try {
    const stamp = await o.page.evaluate(() => {
      window.__test.jump(2800);
      return window.glowstack.stamp();
    });
    assert.equal(stamp, null, 'a forward jump proves nothing about the link');
    await o.page.waitForFunction(() => window.glowstack.stamp() !== null, null, { timeout: 3000 });
    // The review's case: the page's own stamp, delivered 5.2 s after the
    // press, is refused by the real gate; the same stamp at once is not.
    const fresh = await o.page.evaluate(() => window.glowstack.stamp());
    const now = await check(o.page, fresh);
    assert.equal(now.status, 200, JSON.stringify(now.body));
    const held = await o.page.evaluate(() => window.glowstack.stamp());
    const late = await check(o.page, held, 5200);
    assert.equal(late.status, 409);
    assert.equal(late.body.error.code, 'stale');
  } finally {
    await o.close();
  }
});

test('a wall clock a day wrong from the start changes nothing', { skip }, async () => {
  const o = await open({ offset: 86_400_000 });
  try {
    const stamp = await o.page.evaluate(() => window.glowstack.stamp());
    assert.ok(stamp && stamp.ago >= 0 && stamp.ago <= 1500, JSON.stringify(stamp));
    const r = await check(o.page, stamp);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    o.px.freeze();
    const s = await lostWithin(o.page, 8);
    assert.ok(s <= 5.5, `lost after ${s} s`);
  } finally {
    await o.close();
  }
});

test('timers late on every tick (1.5 s), no traffic: lost within 4 s and one late tick', { skip }, async () => {
  const o = await open();
  try {
    await o.page.evaluate(() => window.__test.watchdogEvery(1500));
    await o.page.waitForTimeout(1600); // the next check runs on the late timer
    o.px.freeze();
    const s = await lostWithin(o.page, 12);
    assert.ok(s <= 6.5, `lost after ${s} s`);
  } finally {
    await o.close();
  }
});

test('timers late on every tick (1.5 s), a healthy link: never lost', { skip }, async () => {
  const o = await open();
  try {
    await o.page.evaluate(() => window.__test.watchdogEvery(1500));
    await stays(o.page, 15_000);
    assert.equal(await gate(o.page), 'true');
  } finally {
    await o.close();
  }
});

test('one long pause: the page stopped 8 s, then runs; a dead link shows lost within the grace, a healthy one never', { skip }, async () => {
  for (const dead of [true, false]) {
    const o = await open();
    try {
      const cdp = await o.ctx.newCDPSession(o.page);
      await cdp.send('Debugger.enable');
      if (dead) o.px.freeze();
      await cdp.send('Debugger.pause');
      await new Promise((ok) => setTimeout(ok, 8000));
      await cdp.send('Debugger.resume');
      const t0 = Date.now();
      if (dead) {
        const s = await lostWithin(o.page, 8);
        assert.ok(s <= 3.5, `lost ${s} s after the page ran again`);
      } else {
        await live(o.page, 3000);
        await stays(o.page, 6000);
        assert.ok(Date.now() - t0 >= 6000);
      }
      await cdp.detach();
    } finally {
      await o.close();
    }
  }
});

test('a healthy idle link is never lost', { skip }, async () => {
  const o = await open();
  try {
    await stays(o.page, 15_000);
  } finally {
    await o.close();
  }
});

test('a healthy hidden tab, its timers throttled, is never lost, and is live when shown', { skip }, async () => {
  const o = await open();
  try {
    await o.page.evaluate(() => {
      window.__test.hide(true);
      window.__test.watchdogEvery(5000);
    });
    await stays(o.page, 16_000);
    await o.page.evaluate(() => {
      window.__test.watchdogEvery(250);
      window.__test.hide(false);
    });
    await live(o.page, 3000);
    await stays(o.page, 2000);
  } finally {
    await o.close();
  }
});
