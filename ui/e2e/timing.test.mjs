// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What lets the screen say the link is live, in a real browser
// (docs/architecture.md, "The socket", section 8; decision 8 in the
// records, item 8): a backlog of pongs to pings from before a pause, a
// server stopped without a close, a healthy pause, a tab hidden for
// minutes, a link delaying 1 s and 2 s each way, and clock jumps either
// way. In every Checking or Lost case a press sends nothing (stamp() is
// null and no command goes out) and a command forced with the last stamp
// the page had is refused by the hub's own gate.
//
// The page's wall clock is moved by replacing Date.now; its monotonic
// clock is left alone, as a phone's is. A hidden tab is emulated by
// visibilityState and a watchdog timer stretched as a browser throttles
// one. A pause is the page's JavaScript stopped in the debugger.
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
async function open() {
  const px = await proxy(gs.url, '/prefix');
  const ctx = await browser.newContext(VIEWPORTS[0]);
  await ctx.addInitScript(controls);
  const page = await ctx.newPage();
  const commands = [];
  page.on('request', (r) => { if (/\/api\/ui\/v1\/do\//.test(r.url())) commands.push(r.url()); });
  await page.goto(px.url + '/prefix/v2/', { waitUntil: 'load' });
  await live(page, 20_000);
  return { px, ctx, page, commands, close: async () => { await ctx.close(); await px.close(); } };
}

const gate = (page) => page.evaluate(() => document.querySelector('[data-gate]')?.getAttribute('data-live'));
const live = (page, timeout = 10_000) =>
  page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout });
const bar = (page) => page.getByRole('status').filter({ hasText: 'Reconnecting to Glowstack…' }).first();
const stamp = (page) => page.evaluate(() => window.glowstack.stamp());
const since = (t0) => (Date.now() - t0) / 1000;

/** closedWithin waits for the gate to shut and returns how long it took, in seconds. */
async function closedWithin(page, t0, seconds) {
  await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') !== 'true', null, { timeout: seconds * 1000 });
  return since(t0);
}

/** lostWithin waits for the reconnecting bar and returns how long it took, in seconds. */
async function lostWithin(page, t0, seconds) {
  await bar(page).waitFor({ timeout: seconds * 1000 });
  assert.equal(await gate(page), 'false', 'every control that changes the lights is off');
  return since(t0);
}

/** nothingSent checks a press now would send nothing: stamp() is null and no command went out. */
async function nothingSent(o) {
  assert.equal(await stamp(o.page), null, 'a press finds no stamp');
  assert.deepEqual(o.commands, [], 'no command went out');
}

/** forced puts a stamp to the hub's gate, as a command forced past the screen would be. */
async function forced(page, fresh) {
  const { session, epoch } = await page.evaluate(() => ({ session: window.glowstack.session(), epoch: window.glowstack.epoch() }));
  const res = await fetch(gs.url + '/api/ui/v1/do/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session, epoch, fresh }) });
  return { status: res.status, body: await res.json() };
}

/** refused checks the hub refuses a command forced with that stamp now. */
async function refused(page, fresh) {
  const r = await forced(page, fresh);
  assert.equal(r.status, 409, `the hub admitted a forced command: ${JSON.stringify(r.body)}`);
  assert.equal(r.body.error.code, 'stale');
}

/** stays checks the gate stays live for ms, sampling it. */
async function stays(page, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    assert.equal(await bar(page).count(), 0, 'no reconnecting bar on a healthy link');
    assert.equal(await gate(page), 'true', 'the gate stays open');
    await page.waitForTimeout(250);
  }
}

test('review 4: a resume onto a dead link, pongs from before the pause in the backlog, never opens the gate', { skip }, async (t) => {
  const o = await open();
  try {
    const before = await stamp(o.page);
    assert.ok(before, 'live before the pause');
    const cdp = await o.ctx.newCDPSession(o.page);
    await cdp.send('Debugger.enable');
    o.px.hold(); // what the hub sends from now waits in the proxy
    // Pings go out, and their pongs are held: wait until one is.
    for (const until = Date.now() + 5000; !/"type":"pong"/.test(o.px.held()); ) {
      assert.ok(Date.now() < until, 'no pong was held in 5 s');
      await o.page.waitForTimeout(50);
    }
    await cdp.send('Debugger.pause');
    await new Promise((ok) => setTimeout(ok, 8000));
    assert.match(o.px.held(), /"type":"pong"/, 'pongs to pings from before the pause are held');
    // The link dies; what was held drains, a chunk every 1.75 s.
    const chunks = o.px.release(1750);
    assert.ok(chunks >= 2, `${chunks} held chunks`);
    await cdp.send('Debugger.resume');
    const t0 = Date.now();
    await o.page.evaluate(() => document.dispatchEvent(new Event('resume')));
    // Sample through the whole drain, Lost or not: never live, never a stamp.
    let lost = null;
    while (since(t0) < (chunks + 1) * 1.75 + 0.5) {
      assert.notEqual(await gate(o.page), 'true', `the gate opened ${since(t0)} s after the resume`);
      assert.equal(await stamp(o.page), null);
      if (lost === null && (await bar(o.page).count())) lost = since(t0);
      await o.page.waitForTimeout(200);
    }
    assert.ok(lost !== null, 'Lost during the drain');
    t.diagnostic(`never live; Lost ${lost} s after the resume, ${chunks} held chunks draining`);
    assert.ok(lost <= 2.5, `Lost ${lost} s after the resume`);
    await nothingSent(o);
    await refused(o.page, before);
    await cdp.detach();
  } finally {
    await o.close();
  }
});

// The floor, alone: a pong to a ping sent just before an uncertainty,
// young enough that the 3 s limit alone would count it, arrives after the
// uncertainty. Only the floor keeps the gate shut.
test('a young pong from before an uncertainty, arriving after it, does not open the gate', { skip }, async () => {
  const o = await open();
  try {
    const before = await stamp(o.page);
    const tBefore = Date.now();
    o.px.hold();
    for (const until = Date.now() + 5000; !/"type":"pong"/.test(o.px.held()); ) {
      assert.ok(Date.now() < until, 'no pong was held in 5 s');
      await o.page.waitForTimeout(20);
    }
    // The page's ping after the uncertainty must not reach the hub, or its
    // pong would open the gate by right: the page's side drops first.
    o.px.dropUp();
    await o.page.evaluate(() => document.dispatchEvent(new Event('resume')));
    assert.equal(await stamp(o.page), null, 'the uncertainty shuts the gate');
    const t0 = Date.now();
    const chunks = o.px.release(30); // the held pong, under a second old, arrives now
    assert.ok(chunks >= 1);
    while (since(t0) < 2) {
      assert.notEqual(await gate(o.page), 'true', `the gate opened on a pong from before the uncertainty, ${since(t0)} s on`);
      assert.equal(await stamp(o.page), null);
      await o.page.waitForTimeout(50);
    }
    await lostWithin(o.page, t0, 4);
    await nothingSent(o);
    // The hub admits a stamp for 4 s after its pong: past that, refused.
    await new Promise((ok) => setTimeout(ok, Math.max(0, 4200 - (Date.now() - tBefore))));
    await refused(o.page, before);
  } finally {
    await o.close();
  }
});

test('the server stopped without a close: the gate shuts within 3.25 s, then Lost; nothing is sent', { skip }, async (t) => {
  const o = await open();
  try {
    const before = await stamp(o.page);
    process.kill(gs.pid, 'SIGSTOP');
    const t0 = Date.now();
    let shut, lost;
    try {
      shut = await closedWithin(o.page, t0, 6);
      lost = await lostWithin(o.page, t0, 8);
      await nothingSent(o);
    } finally {
      process.kill(gs.pid, 'SIGCONT');
    }
    t.diagnostic(`live ${shut} s after the server stopped; Lost after ${lost} s`);
    assert.ok(shut <= 3.5, `live ${shut} s after the server stopped`);
    // 3.25 s and 1.5 s of Checking, counted on 0.25 s timers that a busy
    // machine runs late: the bar is drawn by them, the gate is not.
    assert.ok(lost <= 5.5, `Lost ${lost} s after the server stopped`);
    await refused(o.page, before);
    await live(o.page, 20_000); // and back
  } finally {
    await o.close();
  }
});

test('a healthy 8 s pause: Checking on resume, live after one round trip, no bar', { skip }, async () => {
  const o = await open();
  try {
    const before = await stamp(o.page);
    const cdp = await o.ctx.newCDPSession(o.page);
    await cdp.send('Debugger.enable');
    await cdp.send('Debugger.pause');
    await new Promise((ok) => setTimeout(ok, 8000));
    await cdp.send('Debugger.resume');
    const t0 = Date.now();
    await live(o.page, 1500);
    assert.ok(since(t0) <= 1.5, `live ${since(t0)} s after the resume`);
    assert.equal(await bar(o.page).count(), 0, 'never Lost');
    await refused(o.page, before); // the stamp from before the pause is 8 s old
    await stays(o.page, 3000);
    await cdp.detach();
  } finally {
    await o.close();
  }
});

test('a tab hidden for minutes, its timers a minute apart, then shown: never a false loss', { skip }, async () => {
  const o = await open();
  try {
    await o.page.evaluate(() => {
      window.__test.hide(true);
      window.__test.watchdogEvery(50_000);
    });
    const t0 = Date.now();
    while (since(t0) < 150) {
      assert.equal(await bar(o.page).count(), 0, `a false loss ${since(t0)} s into hiding`);
      await o.page.waitForTimeout(2000);
    }
    await o.page.evaluate(() => {
      window.__test.watchdogEvery(250);
      window.__test.hide(false);
    });
    await live(o.page, 1500);
    await stays(o.page, 2000);
  } finally {
    await o.close();
  }
});

test('a link delaying 1 s each way stays live', { skip }, async () => {
  const o = await open();
  try {
    o.px.delay(1000);
    await stays(o.page, 15_000);
  } finally {
    await o.close();
  }
});

test('a link delaying 2 s each way goes Lost and says so; nothing is sent', { skip }, async () => {
  const o = await open();
  try {
    const before = await stamp(o.page);
    o.px.delay(2000);
    const t0 = Date.now();
    const lost = await lostWithin(o.page, t0, 10);
    assert.ok(lost <= 5.5, `Lost ${lost} s after the delay began`);
    await nothingSent(o);
    await refused(o.page, before);
  } finally {
    await o.close();
  }
});

test('the wall clock set back a minute: a dead link still shuts within 3.25 s; nothing is sent', { skip }, async () => {
  const o = await open();
  try {
    const before = await stamp(o.page);
    await o.page.evaluate(() => window.__test.jump(-60_000));
    o.px.release(0); // dead from now
    const t0 = Date.now();
    const shut = await closedWithin(o.page, t0, 6);
    assert.ok(shut <= 3.5, `live ${shut} s after the link died`);
    await lostWithin(o.page, t0, 8);
    await nothingSent(o);
    await new Promise((ok) => setTimeout(ok, 1000));
    await refused(o.page, before);
  } finally {
    await o.close();
  }
});

test('the wall clock set forward 2.8 s: Checking until a new ping is answered; a held-up press is refused', { skip }, async () => {
  const o = await open();
  try {
    const s = await o.page.evaluate(() => {
      window.__test.jump(2800);
      return window.glowstack.stamp();
    });
    assert.equal(s, null, 'a forward jump is an uncertainty');
    await live(o.page, 1500);
    const fresh = await stamp(o.page);
    const now = await forced(o.page, fresh);
    assert.equal(now.status, 200, JSON.stringify(now.body));
    // The same press held up 5.2 s on its way: refused.
    const held = await stamp(o.page);
    await new Promise((ok) => setTimeout(ok, 5200));
    await refused(o.page, held);
  } finally {
    await o.close();
  }
});
