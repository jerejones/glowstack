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

  // No answer in 5 s, the seq across a reload and a restart before the reply are commands.test.ts's
  // ("no answer in 5 s is unconfirmed…", "the seq goes on across a reload…", "restarted: …"); the
  // hub's side is internal/uiapi's. Kept here: a command done once end to end, and the hub refusing
  // a press held past its deadline, nothing sent on recovery, Try again done once.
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

});
