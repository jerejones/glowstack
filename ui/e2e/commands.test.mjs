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
import { VIEWPORTS, chrome, ownServers, playwright, proxy, startGlowstack } from './harness.mjs';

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

  /** open loads the shell behind its own prefix proxy, holding each command for hold.ms, and counts the commands that leave the page. */
  async function open() {
    const px = await proxy(gs.url, '/prefix');
    const ctx = await browser.newContext(VIEWPORTS[0]);
    const hold = { ms: 0 };
    const posts = [];
    await ctx.route(/\/api\/ui\/v1\/do\//, async (route) => {
      posts.push(route.request().postDataJSON());
      if (hold.ms) await new Promise((ok) => setTimeout(ok, hold.ms));
      await route.continue().catch(() => {}); // the page may have given up on it
    });
    const page = await ctx.newPage();
    await page.goto(px.url + '/prefix/v2/', { waitUntil: 'load' });
    await live(page);
    return { px, page, hold, posts, close: async () => { await ctx.close(); await px.close(); } };
  }

  const send = (page, name, args, opts) => page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]);

  test('a command from the page is done once, and its id done again answers the same', { skip }, async () => {
    await setMaster(1);
    const o = await open();
    try {
      const a = await send(o.page, 'dimmer.set', { zone: '', level: 0.6 });
      assert.equal(a.kind, 'done', JSON.stringify(a));
      assert.equal(await master(), 0.6);
      await setMaster(0.9);
      const b = await send(o.page, 'dimmer.set', { zone: '', level: 0.6 }, { id: a.id });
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
      o.px.freeze();
      o.hold.ms = 4500;
      const t0 = Date.now();
      const held = await send(o.page, 'dimmer.set', { zone: '', level: 0.2 });
      assert.equal(held.kind, 'refused', JSON.stringify(held));
      assert.equal(held.code, 'stale');
      assert.ok(Date.now() - t0 >= 4500);
      assert.equal(await master(), 1, 'the lights never changed');

      // Held past 5 s, the page gives up: it couldn't confirm, and says so;
      // whether it arrives or not, the lights don't change.
      o.hold.ms = 0;
      await o.page.waitForFunction(() => window.glowstack.stamp() === null, null, { timeout: 5000 });
      const none = await send(o.page, 'dimmer.set', { zone: '', level: 0.2 });
      assert.equal(none.kind, 'refused');
      assert.equal(none.code, 'not_live', 'with the gate shut nothing is sent');

      // The link back after about 8 s: nothing is sent on recovery.
      await new Promise((ok) => setTimeout(ok, Math.max(0, 8000 - (Date.now() - t0))));
      const sent = o.posts.length;
      o.px.thaw();
      o.px.cut(); // the frozen socket is dead; the page reconnects
      await live(o.page);
      await o.page.waitForTimeout(1000);
      assert.equal(o.posts.length, sent, 'nothing sent when the link came back');
      assert.equal(await master(), 1);

      // "Try again": the same id, a new stamp. Done once.
      const again = await send(o.page, 'dimmer.set', { zone: '', level: 0.2 }, { id: held.id });
      assert.equal(again.kind, 'done', JSON.stringify(again));
      assert.equal(await master(), 0.2);
      const twice = await send(o.page, 'dimmer.set', { zone: '', level: 0.2 }, { id: held.id });
      assert.equal(twice.reply.v, again.reply.v);
    } finally {
      await o.close();
    }
  });

  test('no answer in 5 s is "couldn\'t confirm", and the page never sends it again', { skip }, async () => {
    await setMaster(1);
    const o = await open();
    try {
      o.hold.ms = 6000;
      const out = await send(o.page, 'dimmer.set', { zone: '', level: 0.3 });
      assert.equal(out.kind, 'unconfirmed');
      await o.page.waitForTimeout(2000);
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
      for (const level of [0.8, 0.6]) assert.equal((await send(o.page, 'dimmer.set', { zone: '', level })).kind, 'done');
      const before = await o.page.evaluate(() => ({ session: window.glowstack.session(), epoch: window.glowstack.epoch() }));
      await o.page.reload({ waitUntil: 'load' });
      await live(o.page);
      const after = await o.page.evaluate(() => ({ session: window.glowstack.session(), epoch: window.glowstack.epoch() }));
      assert.equal(after.session, before.session, 'the same session');
      assert.ok(after.epoch > before.epoch);
      const out = await send(o.page, 'dimmer.set', { zone: '', level: 0 });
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
      const lost = await send(page, 'quick_light', { place: 'porch', color: 'white' });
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
      const fresh = await send(page, 'quick_light', { place: 'porch', color: 'dark' });
      assert.equal(fresh.kind, 'done', JSON.stringify(fresh));
    } finally {
      await ctx.close();
      await px.close();
      await g.stop();
      await first.stop();
    }
  });
});
