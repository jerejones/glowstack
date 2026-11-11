// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Commands from a real page (api/commands.ts through window.glowstack.send,
// as a control would send them) against the real hub, on a silenced link
// (decision F3b.10; slice F5a): a press made before the screen notices the
// link died, held on its way, never changes the lights late; nothing is
// sent again when the link comes back; the person's "Try again", with the
// same id, does it once.
//
// The link is the prefix proxy frozen (nothing passes, nothing closes); a
// request held on its way is the page's request delayed by a route before
// it leaves the browser.
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, ownServers, playwright, proxy, startGlowstack, stopClock } from './harness.mjs';

// Its tests share the browser, each with a server of its own: they run side by side.
describe('the commands', { concurrency: 16 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  // Each test has a server of its own: they run side by side.
  const { gs, test } = ownServers();
  let browser;
  before(async () => {
    if (skip) return;
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
  });

  const master = async () => (await (await fetch(gs.url + '/api/v1/brightness')).json()).master;
  const setMaster = (v) => fetch(gs.url + '/api/v1/brightness', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ master: v }) });
  const live = (page, timeout = 20_000) =>
    page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout });

  /**
   * open loads the shell behind its own prefix proxy, on Playwright's clock,
   * and counts the commands that leave the page. While hold.until is a
   * promise, each command waits on its way for it: the page's time moves
   * only as the test moves it, so what the page gives up on is decided by
   * its own clock, never by a busy machine.
   */
  async function open() {
    const px = await proxy(gs.url, '/prefix');
    const ctx = await browser.newContext(VIEWPORTS[0]);
    await ctx.clock.install();
    const hold = { until: null };
    const posts = [];
    await ctx.route(/\/api\/ui\/v1\/do\//, async (route) => {
      posts.push(route.request().postDataJSON());
      if (hold.until) await hold.until;
      await route.continue().catch(() => {}); // the page may have given up on it
    });
    const page = await ctx.newPage();
    await page.goto(px.url + '/prefix/v2/', { waitUntil: 'load' });
    await live(page);
    return { px, page, hold, posts, close: async () => { await ctx.close(); await px.close(); } };
  }

  const send = (page, name, args, opts) => page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]);
  /**
   * press is a press made while the gate is open, as a person makes it on
   * an enabled control: it waits in the page for a stamp and sends in the
   * same turn, so the gate cannot shut in between (on a loaded machine a
   * late check shuts it for a moment, by design: F3b.8).
   */
  const press = (page, name, args, opts) => page.evaluate(async ([n, a, o]) => {
    while (window.glowstack.stamp() === null) await new Promise((ok) => setTimeout(ok, 20));
    return window.glowstack.send(n, a, o);
  }, [name, args, opts]);

  test('a command from the page is done once, and its id done again answers the same', { skip }, async () => {
    await setMaster(1);
    const o = await open();
    try {
      const a = await press(o.page, 'dimmer.set', { zone: '', level: 0.6 });
      assert.equal(a.kind, 'done', JSON.stringify(a));
      assert.equal(await master(), 0.6);
      await setMaster(0.9);
      const b = await press(o.page, 'dimmer.set', { zone: '', level: 0.6 }, { id: a.id });
      assert.equal(b.kind, 'done');
      assert.equal(b.reply.v, a.reply.v, 'the first reply');
      assert.equal(await master(), 0.9, 'nothing done twice');
    } finally {
      await o.close();
    }
  });

  test('a silenced link: a press held on its way is refused, nothing is sent on recovery, Try again does it once', { skip }, async () => {
    await setMaster(1);
    const o = await open();
    try {
      // The link goes silent; the screen has not noticed yet, so the control
      // is live, and the press is sent: held 4.5 s on its way, it reaches
      // the hub past its deadline.
      // The page's clock stops: only the hub's real time passes while the press is on its way.
      await stopClock(o.page);
      o.px.freeze();
      // The hub's deadline is on its own clock (4 s; internal/uiapi's
      // TestCheckEndpoint holds it): the press waits on its way until the
      // hub has passed it, then goes.
      o.hold.until = new Promise((ok) => setTimeout(ok, 4500));
      const held = await send(o.page, 'dimmer.set', { zone: '', level: 0.2 });
      o.hold.until = null;
      assert.equal(held.kind, 'refused', JSON.stringify(held));
      assert.equal(held.code, 'stale');
      assert.equal(await master(), 1, 'the lights never changed');

      // The silence noticed, in the page's time: the gate shuts, and nothing is sent.
      await o.page.clock.runFor(3500);
      assert.equal(await o.page.evaluate(() => window.glowstack.stamp()), null, 'the gate shut 3 s into the silence');
      const none = await send(o.page, 'dimmer.set', { zone: '', level: 0.2 });
      assert.equal(none.kind, 'refused');
      assert.equal(none.code, 'not_live', 'with the gate shut nothing is sent');

      // The link back after about 8 s of the page's time: nothing is sent on recovery.
      await o.page.clock.runFor(4500);
      const sent = o.posts.length;
      o.px.thaw();
      o.px.cut(); // the frozen socket is dead; the page reconnects
      await o.page.clock.resume();
      await live(o.page);
      await o.page.clock.runFor(1000);
      assert.equal(o.posts.length, sent, 'nothing sent when the link came back');
      assert.equal(await master(), 1);

      // "Try again": the same id, a new stamp. Done once.
      const again = await press(o.page, 'dimmer.set', { zone: '', level: 0.2 }, { id: held.id });
      assert.equal(again.kind, 'done', JSON.stringify(again));
      assert.equal(await master(), 0.2);
      const twice = await press(o.page, 'dimmer.set', { zone: '', level: 0.2 }, { id: held.id });
      assert.equal(twice.reply.v, again.reply.v);
    } finally {
      await o.close();
    }
  });

  test('no answer in 5 s is "couldn\'t confirm", and the page never sends it again', { skip }, async () => {
    await setMaster(1);
    const o = await open();
    try {
      // the command is held on its way for good: no answer ever comes (one that came late is the hub's deadline, TestCheckEndpoint)
      o.hold.until = new Promise(() => {});
      await stopClock(o.page);
      const sent = o.page.waitForRequest(/\/api\/ui\/v1\/do\//);
      const sending = send(o.page, 'dimmer.set', { zone: '', level: 0.3 });
      await sent;
      await o.page.clock.runFor(5000); // 5 s of the page's time, no answer
      // the page answers in order: a send settled during those 5 s has said so before the next answer
      const out = await Promise.race([sending, o.page.evaluate(() => ({ kind: 'still waiting after 5 s of its time' }))]);
      assert.equal(out.kind, 'unconfirmed');
      await o.page.clock.runFor(2000);
      assert.equal(o.posts.length, 1, 'sent once');
      assert.equal(await master(), 1, 'the page gave the request up; nothing changed');
    } finally {
      await o.close();
    }
  });

  test('a reloaded screen keeps its session and its order: a new press is done, not skipped', { skip }, async () => {
    await setMaster(1);
    const o = await open();
    try {
      for (const level of [0.8, 0.6]) assert.equal((await press(o.page, 'dimmer.set', { zone: '', level })).kind, 'done');
      const before = await o.page.evaluate(() => ({ session: window.glowstack.session(), epoch: window.glowstack.epoch() }));
      await o.page.reload({ waitUntil: 'load' });
      await live(o.page);
      const after = await o.page.evaluate(() => ({ session: window.glowstack.session(), epoch: window.glowstack.epoch() }));
      assert.equal(after.session, before.session, 'the same session');
      assert.ok(after.epoch > before.epoch);
      const out = await press(o.page, 'dimmer.set', { zone: '', level: 0 });
      assert.equal(out.kind, 'done', JSON.stringify(out));
      assert.ok(!out.reply.skipped, 'not taken for an older value');
      assert.equal(await master(), 0);
    } finally {
      await o.close();
    }
  });

  test('the server killed between applying a change and replying: restarted, no Try again, the screen shows what is on', { skip }, async () => {
    let g = await startGlowstack();
    const first = g;
    const px = await proxy(g.url, '/prefix');
    const ctx = await browser.newContext(VIEWPORTS[0]);
    let posts = 0;
    let kill = true;
    await ctx.route(/\/api\/ui\/v1\/do\//, async (route) => {
      posts++;
      if (!kill) return route.continue();
      kill = false;
      await route.fetch(); // applied, and answered to the proxy...
      await g.kill(); // ...but the server dies before the page hears it
      await route.abort('connectionreset');
    });
    try {
      const page = await ctx.newPage();
      await page.goto(px.url + '/prefix/v2/', { waitUntil: 'load' });
      await live(page);
      const lost = await press(page, 'quick_light', { place: 'porch', color: 'white' });
      assert.equal(lost.kind, 'unconfirmed', JSON.stringify(lost));
      g = await startGlowstack(undefined, { data: first.data, addr: new URL(first.url).host });
      await live(page, 30_000);
      await page.waitForFunction(() => window.glowstack.restart() !== null, null, { timeout: 10_000 });
      const left = await page.evaluate(() => window.glowstack.restart());
      assert.equal(left.hadPending, true, 'it says the server restarted before it answered');
      // "Try again" is gone: the old id is never sent again.
      const sent = posts;
      const again = await send(page, 'quick_light', { place: 'porch', color: 'white' }, { id: lost.id });
      assert.equal(again.kind, 'restarted');
      assert.equal(posts, sent, 'nothing sent');
      // The screen shows what is on now: its house is the server's.
      const server = (await (await fetch(g.url + '/api/v1/layers')).json()).layers.map((l) => l.id).sort();
      await page.waitForFunction((ids) => {
        return JSON.stringify(window.glowstack.looksOn()) === JSON.stringify(ids);
      }, server, { timeout: 5000 });
      // A new press is a new command, done under the new boot.
      const fresh = await press(page, 'quick_light', { place: 'porch', color: 'dark' });
      assert.equal(fresh.kind, 'done', JSON.stringify(fresh));
    } finally {
      await ctx.close();
      await px.close();
      await g.stop();
      await first.stop();
    }
  });
});
