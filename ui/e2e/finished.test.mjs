// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The phone, finished (WP7: slices P9a, P9b, P10a, P10b), on the large
// fictional site, against Glowstack run with no output (practice mode):
//
//   - keeping looks: a look saved from a try-on appears on a second screen
//     at once; renamed, duplicated, made a favorite and deleted there, each
//     shows on the first at once; Delete asks first and Undo brings it
//     back; none of it changes the house;
//   - a config look edited through a try-on reads "Changed here", has no
//     Delete, and "Restore original" (asked first) brings it back;
//   - three looks put on with one press are one undo step; "until a time"
//     puts a look on until that time of day;
//   - practice mode: the cool bar on every phone route;
//   - the dashboard card in an iframe: no three.js, Take off from a look's
//     menu, Undo, the reconnecting line with its strips off and Open live;
//   - This phone: ?tools=off is kept and This phone is still reachable;
//     the name given is what other screens see.
//
// What the house and the library hold is read from /api/v1, never from
// the page.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { listRoutes } from '../tools/routes.ts';
import { chrome, playwright, socketSwitch, startGlowstack, topics } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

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

const api = async (method, path, body) => {
  const r = await fetch(gs.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await r.text();
  const j = t ? JSON.parse(t) : {};
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(j)}`);
  return j;
};
const layers = async () => (await api('GET', '/api/v1/layers')).layers ?? [];
const presets = async () => (await api('GET', '/api/v1/presets')).presets ?? [];
const clear = async () => {
  for (const l of await layers()) await api('DELETE', `/api/v1/layers/${l.id}`);
};
/** house is what is on, as a comparable string: ids, looks, places and settings. */
const house = async () => JSON.stringify((await layers()).map((l) => [l.id, l.preset, l.effect, l.target, l.params]));

/** until polls fn until it returns something truthy, or fails with what it last saw. */
async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${what}: never true (last ${JSON.stringify(last)})`);
}

/**
 * pressUntil presses a control until what it opens is there: a press that
 * falls in a moment of Checking (the link's gate, under load) does nothing,
 * by design, and the person presses again.
 */
async function pressUntil(control, there, tries = 6) {
  for (let i = 0; i < tries; i++) {
    await control.click();
    try {
      await there.waitFor({ timeout: 3000 });
      return;
    } catch {
      // not there yet: press again
    }
  }
  await there.waitFor({ timeout: 1000 });
}

/** phone opens a page on the phone shell at a path. */
async function phone(path) {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await page.goto(`${gs.url}/v2/${path}`);
  return { ctx, page };
}

/** opener is a Manage looks row's own button, open or closed. */
const opener = (page, name) => page.getByRole('button', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: (show|hide) what you can do with it$`) });

test('keeping looks: saved from a try-on, then renamed, duplicated, made a favorite and deleted, each seen on a second screen at once; the house never changes', { skip, timeout: 120_000 }, async () => {
  await clear();
  await api('POST', '/api/v1/layers', { preset: 'hearth-glow', target: 'porch' });
  const before = await house();
  const a = await phone('try?look=tide-breath&on=shed');
  const b = await phone('looks/manage');
  try {
    // Saved from the try-on's sentence menu: a new look, which the second screen lists at once.
    await a.page.locator('[data-part="look"][data-look="tide-breath"]').waitFor();
    await a.page.getByRole('button', { name: 'More for Tide breath' }).click();
    await a.page.getByRole('menuitem', { name: /^Save as a look/ }).click();
    await a.page.getByRole('textbox', { name: 'Name' }).fill('Kept tide');
    await a.page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await b.page.getByRole('textbox', { name: 'Search looks' }).fill('kept tide');
    await opener(b.page, 'Kept tide').click();
    assert.ok((await presets()).some((p) => p.name === 'Kept tide'));

    // Renamed on the second screen: the first screen's list has the new name.
    await b.page.getByRole('button', { name: 'Rename' }).click();
    await b.page.getByRole('textbox', { name: 'Name' }).fill('Kept tide, renamed');
    await b.page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await opener(b.page, 'Kept tide, renamed').waitFor();
    await a.page.goto(`${gs.url}/v2/looks/manage`);
    await a.page.getByRole('textbox', { name: 'Search looks' }).fill('kept tide');
    await opener(a.page, 'Kept tide, renamed').waitFor();

    // A favorite on one screen is a favorite on the other.
    await b.page.getByRole('button', { name: 'Favorite, off: Kept tide, renamed' }).click();
    await a.page.getByRole('button', { name: 'Favorite, on: Kept tide, renamed' }).waitFor();

    // Duplicated: the copy opens, and the other screen lists it.
    await b.page.getByRole('button', { name: 'Duplicate' }).click();
    await opener(b.page, 'Kept tide, renamed copy').waitFor();
    await opener(a.page, 'Kept tide, renamed copy').waitFor();

    // Deleted after asking: gone from both; Undo brings it back.
    await b.page.getByRole('button', { name: 'Delete' }).click();
    const ask = b.page.getByRole('dialog');
    await ask.getByText('Undo brings it back').waitFor();
    await ask.getByRole('button', { name: 'Delete' }).click();
    await until(async () => (await opener(a.page, 'Kept tide, renamed copy').count()) === 0, 'the copy gone from the first screen');
    await b.page.getByRole('button', { name: /^Undo: / }).click();
    await opener(a.page, 'Kept tide, renamed copy').waitFor();

    assert.equal(await house(), before, 'nothing in the library changed the lights');
  } finally {
    await a.ctx.close();
    await b.ctx.close();
  }
});

test('a config look edited through a try-on reads "Changed here", has no Delete, and Restore original brings it back after asking', { skip, timeout: 90_000 }, async () => {
  await clear();
  const { ctx, page } = await phone('looks/manage');
  try {
    await page.getByRole('textbox', { name: 'Search looks' }).fill('signal amber');
    await opener(page, 'Signal amber').click();
    const row = page.locator('[data-manage="signal-amber"]');
    await row.getByText("can't be deleted here").waitFor();
    assert.equal(await row.getByRole('button', { name: 'Delete' }).count(), 0, 'a config look has no Delete');

    // Edit in a try-on, change its brightness, save the changes to it.
    await row.getByRole('button', { name: 'Edit in a try-on' }).click();
    await page.locator('[data-part="look"][data-look="signal-amber"]').waitFor();
    await page.getByRole('slider', { name: 'Brightness of Signal amber' }).focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
    await until(async () => (await page.evaluate(() => window.glowstack.mine()?.tryon?.looks?.[0]?.brightness)) < 1, 'the try-on dimmed');
    await page.getByRole('button', { name: 'More for Signal amber' }).click();
    await page.getByRole('menuitem', { name: /^Save the changes to Signal amber/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    await page.goto(`${gs.url}/v2/looks/manage`);
    await page.getByRole('textbox', { name: 'Search looks' }).fill('signal amber');
    await opener(page, 'Signal amber').click();
    await row.getByText('Changed here').waitFor();
    assert.equal(await row.getByRole('button', { name: 'Delete' }).count(), 0);
    await row.getByRole('button', { name: 'Restore original' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Restore original' }).click();
    await until(async () => (await row.getByText('Changed here').count()) === 0, 'Changed here gone after the restore');
    assert.equal((await layers()).length, 0, 'nothing went on the house');
  } finally {
    await ctx.close();
  }
});

test('three looks put on with one press are one undo step; until a time puts one on until then', { skip, timeout: 120_000 }, async () => {
  await clear();
  const { ctx, page } = await phone('try?look=hearth-glow&on=porch');
  try {
    await page.locator('[data-part="look"][data-look="hearth-glow"]').waitFor();
    for (const look of ['tide-breath', 'signal-amber']) {
      await pressUntil(page.getByRole('button', { name: 'Try another look with it' }), page.getByRole('link', { name: 'Back to the try-on, adding nothing' }));
      // All looks, not only the favorites (the first test made one).
      await page.getByRole('button', { name: 'All', exact: true }).click();
      await page.getByRole('textbox', { name: 'Search looks' }).fill(look.replace('-', ' '));
      try {
        await page.locator(`a[href*="look=${look}"]`).first().click({ timeout: 15_000 });
      } catch (e) {
        throw new Error(`${e.message}\nthe screen said: ${await page.getByRole('main').innerText()}\n${page.url()}`);
      }
      await page.locator(`[data-part="look"][data-look="${look}"]`).waitFor();
    }
    assert.equal(await page.locator('[data-item]').count(), 3);

    // The second sentence until a time of day: the time sheet's fourth row.
    await page.locator('[data-item]').nth(1).locator('[data-part="time"]').click();
    await page.getByLabel('Until').fill('23:30');
    await page.getByRole('button', { name: 'Until then' }).click();
    await page.locator('[data-item]').nth(1).locator('[data-part="time"][data-time="at"]').waitFor();
    assert.match(await page.locator('[data-item]').nth(1).locator('[data-part="time"]').textContent(), /until 11:30/i);

    // One press puts all three on, in order, top last.
    await page.getByRole('button', { name: /^Put 3 looks on the house/ }).click();
    const on = await until(async () => {
      const l = await layers();
      return l.length === 3 && l;
    }, 'three looks on the house');
    assert.deepEqual(on.map((l) => l.preset).sort(), ['hearth-glow', 'signal-amber', 'tide-breath']);
    const timed = on.find((l) => l.preset === 'tide-breath');
    assert.ok(timed.lifetime?.until || timed.lifetime?.for || timed.expires, `tide-breath has an end: ${JSON.stringify(timed)}`);

    // Tonight's one Undo takes all three back.
    await page.waitForURL((u) => u.pathname.endsWith('/v2/'));
    const undo = page.getByRole('button', { name: /^Undo: / });
    assert.match(await undo.textContent(), /Hearth glow.*Tide breath.*Signal amber/);
    await undo.click();
    await until(async () => (await layers()).length === 0, 'one undo takes the three off');
  } finally {
    await ctx.close();
  }
});

test('practice mode: every phone route has the cool bar under the header', { skip, timeout: 180_000 }, async () => {
  const routes = (await listRoutes(gs.url)).filter((r) => !/\/kit\b/.test(r));
  const { ctx, page } = await phone('');
  try {
    for (const r of routes) {
      await page.goto(gs.url + r);
      await until(async () => (await page.locator('[data-practice]').count()) > 0, `the practice bar on ${r}`);
      assert.match(await page.locator('[data-practice]').first().textContent(), /Practice mode: the real lights are not connected/);
    }
  } finally {
    await ctx.close();
  }
});

test('the dashboard card in an iframe: no three.js; Take off from a look’s menu, then Undo; reconnecting turns the strips off and leaves Open', { skip, timeout: 90_000 }, async () => {
  await clear();
  await api('POST', '/api/v1/layers', { preset: 'hearth-glow', target: 'porch' });
  const ctx = await browser.newContext(PHONE);
  const sock = await socketSwitch(ctx);
  const page = await ctx.newPage();
  const asked = [];
  page.on('request', (r) => asked.push(r.url()));
  try {
    // A dashboard on another origin of the same local network (as a home-automation server is):
    // localhost's page, holding 127.0.0.1's card in a frame. (A public origin may not frame a
    // loopback one at all: Chrome's private network rules.)
    // The page is written into a document of that origin served by a real local server (a page
    // made up by the test has no address, and Chrome then treats it as public).
    await page.goto(gs.url.replace('127.0.0.1', 'localhost') + '/api/v1/layers');
    await page.setContent(`<!doctype html><title>Home</title><iframe src="${gs.url}/v2/card" style="width:380px;height:900px;border:0"></iframe>`);
    const card = page.frameLocator('iframe');
    await card.getByRole('slider', { name: 'Brightness of Hearth glow' }).waitFor();
    await card.getByRole('link', { name: 'Open Glowstack' }).waitFor();
    const frame = page.frames().find((f) => f.url().includes('/v2/card'));
    assert.equal(await frame.evaluate(() => typeof window.__THREE__), 'undefined', 'three.js was not loaded');
    assert.ok(!asked.some((u) => /\/assets\/(house|HouseStage|three)[-.]/.test(u)), `no house chunk was fetched: ${asked.filter((u) => u.includes('/assets/')).join(' ')}`);
    // Its arrows open Glowstack in a window of its own.
    assert.equal(await card.getByRole('link', { name: 'Open Hearth glow in Glowstack' }).getAttribute('target'), '_blank');

    // Take off from the menu (a dashboard may swipe between its own pages), then Undo.
    await card.getByRole('button', { name: 'More for Hearth glow' }).click();
    await card.getByRole('menuitem', { name: /^Take off/ }).click();
    await until(async () => (await layers()).length === 0, 'taken off from the card');
    await card.getByText('The house is dark.').waitFor();
    if (process.env.DBG) await page.screenshot({ path: process.env.DBG });
    await card.getByRole('button', { name: /^Undo/ }).click();
    await until(async () => (await layers()).length === 1, 'Undo put it back');
    await card.getByRole('slider', { name: 'Brightness of Hearth glow' }).waitFor();

    // The link down: the card's own line, the strip and Undo off, Open live.
    await sock.down();
    await card.getByText('Reconnecting…').waitFor({ timeout: 15_000 });
    assert.ok(await card.getByRole('slider', { name: 'Brightness of Hearth glow' }).isDisabled());
    assert.ok(await card.getByRole('link', { name: 'Open Glowstack' }).isVisible());
    sock.up();
    await until(async () => !(await card.getByRole('slider', { name: 'Brightness of Hearth glow' }).isDisabled()), 'the strip back on after reconnecting', 20_000);
  } finally {
    await ctx.close();
  }
});

test('This phone: ?tools=off is kept and This phone stays reachable; the name given is what other screens see', { skip, timeout: 60_000 }, async () => {
  const probe = await topics(gs.url);
  const { ctx, page } = await phone('?tools=off');
  try {
    await page.getByRole('link', { name: 'This phone' }).click();
    await page.waitForURL(/\/v2\/device$/);
    const tools = page.getByRole('switch', { name: 'Owner tools on this phone' });
    assert.equal(await tools.getAttribute('aria-checked'), 'false', '?tools=off was kept');
    await page.reload();
    assert.equal(await page.getByRole('switch', { name: 'Owner tools on this phone' }).getAttribute('aria-checked'), 'false', 'and stays after a reload');

    await page.getByRole('textbox', { name: 'This screen’s name' }).fill('Porch tablet');
    await page.getByRole('button', { name: 'Save the name' }).click();
    await page.getByText('Saved.').waitFor();
    await until(() => (probe.get('presence')?.screens ?? []).some((s) => s.label === 'Porch tablet'), 'another screen sees the name');
    await page.getByRole('textbox', { name: 'This screen’s name' }).fill('');
    await page.getByRole('button', { name: 'Save the name' }).click();
    await until(() => !(probe.get('presence')?.screens ?? []).some((s) => s.label === 'Porch tablet'), 'the name cleared');

    // Try changes on screen first: a card's arrow then tries the look on.
    await clear();
    await api('POST', '/api/v1/layers', { preset: 'hearth-glow', target: 'porch' });
    await page.getByRole('switch', { name: 'Try changes on screen first' }).click();
    await page.goto(`${gs.url}/v2/`);
    await pressUntil(page.getByRole('link', { name: 'Try changes to Hearth glow on this screen first' }), page.getByRole('heading', { level: 1, name: 'Not on the house yet' }));
    await until(async () => (await page.evaluate(() => window.glowstack.mine()?.tryon?.looks?.[0]?.edit)) !== undefined, 'a try-on that edits the look', 20_000);
  } finally {
    probe.close();
    await ctx.close();
  }
});
