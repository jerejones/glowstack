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
    const a = await send(o.page, 'dimmer.set', { zone: '', level: 0.6 }, { id: 'e2e-ok' });
    assert.equal(a.kind, 'done', JSON.stringify(a));
    assert.equal(await master(), 0.6);
    await setMaster(0.9);
    const b = await send(o.page, 'dimmer.set', { zone: '', level: 0.6 }, { id: 'e2e-ok' });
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
    const held = await send(o.page, 'dimmer.set', { zone: '', level: 0.2 }, { id: 'e2e-held' });
    assert.equal(held.kind, 'refused', JSON.stringify(held));
    assert.equal(held.code, 'stale');
    assert.ok(Date.now() - t0 >= 4500);
    assert.equal(await master(), 1, 'the lights never changed');

    // Held past 5 s, the page gives up: it couldn't confirm, and says so;
    // whether it arrives or not, the lights don't change.
    o.hold.ms = 0;
    await o.page.waitForFunction(() => window.glowstack.stamp() === null, null, { timeout: 5000 });
    const none = await send(o.page, 'dimmer.set', { zone: '', level: 0.2 }, { id: 'e2e-none' });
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
    const again = await send(o.page, 'dimmer.set', { zone: '', level: 0.2 }, { id: 'e2e-held' });
    assert.equal(again.kind, 'done', JSON.stringify(again));
    assert.equal(await master(), 0.2);
    const twice = await send(o.page, 'dimmer.set', { zone: '', level: 0.2 }, { id: 'e2e-held' });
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
    const out = await send(o.page, 'dimmer.set', { zone: '', level: 0.3 }, { id: 'e2e-slow' });
    assert.equal(out.kind, 'unconfirmed');
    await o.page.waitForTimeout(2000);
    assert.equal(o.posts.length, 1, 'sent once');
    assert.equal(await master(), 1, 'the page gave the request up; nothing changed');
  } finally {
    await o.close();
  }
});
