// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio at a desk (WP8: D1a, D1b, D2), on the large site with its
// twelve standard looks on:
//
//   - the house, Looks and the stack, with every column of the site and a
//     row for each look, at 1440 and at 1024 px, nothing overlapping;
//   - jobs E1 and E10 by pointer and keyboard: click a look, the keyboard
//     is on Put on (no Space cap then), Enter puts it on, Ctrl Z takes it
//     back;
//   - job E5: choose a look's row, change it, see the edit in its own row,
//     Enter puts it on without changing its order;
//   - the keys: Space held on the house shows what is on now and ends on
//     release; keys typed in a text field never reach the house; Escape
//     drops what is waiting, all of it;
//   - a phone turned sideways keeps the phone shell (decision 6).
//
// Every wait is for a condition.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { busy, chrome, glowctlBin, playwright, startGlowstack } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser, site;
const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
const layers = async () => (await (await fetch(gs.url + '/api/v1/layers')).json()).layers;
const until = async (fn, what, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((ok) => setTimeout(ok, 150));
  }
  assert.fail(`timed out: ${what}`);
};

before(async () => {
  if (skip) return;
  gs = await startGlowstack(undefined, { fakes: true });
  busy(gs.url);
  browser = await chrome(pw);
  site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
});
after(async () => {
  await browser?.close();
  await gs?.stop();
});

async function desk(width = 1440, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  // Each wait is for a condition; on a machine at a load of 100 or more a condition can take longer than 30 s to arrive.
  page.setDefaultTimeout(90_000);
  const sent = [];
  page.on('request', (r) => {
    const m = /\/api\/ui\/v1\/do\/([^?]+)/.exec(r.url());
    if (m) sent.push(m[1]);
  });
  await page.goto(gs.url + '/v2/');
  await live(page);
  await page.waitForSelector('[data-stack] [data-row-name]');
  return { ctx, page, sent };
}
const live = (page) => page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 20_000 });
const mine = (page) => page.evaluate(() => window.glowstack.mine());
const waiting = async (page) => ((await mine(page))?.tryon?.looks?.length ?? 0) > 0;

/** tryOn clicks a look in Looks until its try-on is in the panel (a press dropped while the gate shuts is pressed again). */
async function tryOn(page, id) {
  await until(async () => {
    if (await waiting(page)) return true;
    await live(page);
    await page.locator(`[data-look="${id}"] button`).click().catch(() => {});
    return page.waitForSelector('[data-panel="settings"]', { timeout: 3_000 }).then(() => true, () => false);
  }, `${id} is tried on`);
  await page.waitForFunction(() => document.activeElement?.closest('[data-put-on]') !== null);
}

/** discard drops what is waiting, so the next test starts clean. */
async function discard(page) {
  if (!(await waiting(page))) return;
  await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
  await until(async () => !(await waiting(page)), 'the try-on is dropped');
}

test('the studio: Looks, the house and the stack with every column and every look, at 1440 and 1024 px', { skip }, async () => {
  const want = (site.zones ?? []).reduce((n, z) => n + (z.columns?.length ?? 0), 0) + site.columns.filter((c) => !site.zones.some((z) => z.columns.some((x) => x.place === c.place))).length;
  for (const [w, h] of [[1440, 900], [1024, 768]]) {
    const { ctx, page } = await desk(w, h);
    assert.ok(await page.locator('[data-panel="looks"]').isVisible(), 'Looks');
    assert.ok(await page.locator('[data-house]').isVisible(), 'the house');
    const rows = await page.locator('[data-stack] [data-row-name]').count();
    assert.equal(rows, (await layers()).length, `a row for each look at ${w}`);
    assert.equal(await page.locator('[data-stack] [data-col]').count(), want, `every column at ${w}`);
    // The house keeps at least 240 px; the studio fits the window; the result row is in view.
    const box = await page.locator('[data-house]').boundingBox();
    assert.ok(box && box.height >= 240, `the house is ${box?.height} px tall at ${w}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), true, `the page does not scroll at ${w}×${h}`);
    const res = await page.locator('[data-stack] [data-result]').first().boundingBox();
    assert.ok(res && res.y + res.height <= h, 'the result row is in view');
    // The pill moves one zone along, and the columns' names are never under it.
    const pill = page.getByRole('button', { name: /more places? to the right/ });
    if (await pill.count()) {
      const left = await page.locator('[data-stack-scroller]').evaluate((el) => el.scrollLeft);
      await pill.click();
      await until(() => page.locator('[data-stack-scroller]').evaluate((el, l) => el.scrollLeft > l, left), 'the columns moved');
    }
    // The Looks list ends above its footer.
    const list = await page.locator('[data-panel="looks"] ul').boundingBox();
    const foot = await page.locator('[data-panel="looks"] > div').last().boundingBox();
    assert.ok(list && foot && list.y + list.height <= foot.y + 1, 'the list ends above the footer');
    await ctx.close();
  }
});

test('E1 and E10 at a desk: click a look, Enter puts it on, Ctrl Z takes it back; the keyboard is on Put on with no Space cap', { skip }, async () => {
  const { ctx, page, sent } = await desk();
  const before = (await layers()).map((l) => l.id);
  await tryOn(page, 'quiet-blue');
  // After a click the keyboard is on the warm button: Space there presses it (rule 2), so the hold chip has no Space cap (rule 4).
  assert.equal(await page.locator('[data-hold] [data-cap="space"]').count(), 0, 'no Space cap while the keyboard is on Put on');
  assert.equal(await page.locator('[data-put-on] [data-cap="enter"]').count(), 1, 'Put on shows Enter');
  assert.equal((await layers()).length, before.length, 'a try-on changes nothing on the house');
  // The try-on is in the stack under its own heading, and the result row says what comes after.
  assert.ok(await page.locator('[data-stack]').getByText('Trying on · this screen only').isVisible());
  assert.ok(await page.locator('[data-stack]').getByText('After you put it on').isVisible());
  await page.keyboard.press('Enter');
  await until(async () => (await layers()).length === before.length + 1, 'Enter put it on');
  assert.equal((await layers())[0].preset, 'quiet-blue', 'on top');
  await until(async () => !(await waiting(page)) && (await page.locator('[data-panel="settings"]').count()) === 0, 'the panel gives way to Looks');
  // Ctrl Z, with the keyboard on no control: the house's Undo.
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await until(async () => (await mine(page))?.undo, 'Undo has a step');
  await page.keyboard.press('Control+z');
  await until(async () => JSON.stringify((await layers()).map((l) => l.id)) === JSON.stringify(before), 'Ctrl Z took it back');
  assert.ok(sent.includes('undo'));
  await ctx.close();
});

test('E5 at a desk: an edit to a look that is on is tried on in its row, and Enter puts it on in its place', { skip }, async () => {
  const { ctx, page } = await desk();
  const before = await layers();
  const second = before[1];
  await until(async () => {
    await page.locator(`[data-row-name="${second.id}"] button`).click().catch(() => {});
    return page.waitForSelector(`[data-panel="settings"][data-subject="${second.id}"]`, { timeout: 3_000 }).then(() => true, () => false);
  }, 'the row is chosen');
  assert.match(new URL(page.url()).pathname, new RegExp(`/look/${second.id}$`));
  assert.equal(await waiting(page), false, 'choosing a row starts nothing');
  const strip = page.locator('[data-panel="settings"] input[type=range]').first();
  await strip.focus();
  const was = Number(await strip.inputValue());
  await page.keyboard.press(was > 10 ? 'ArrowLeft' : 'ArrowRight');
  await until(async () => (await mine(page))?.tryon?.looks?.[0]?.edit === second.id, 'the edit is tried on');
  // In place in its own row, the value as it will be, in the cool color; the house unchanged.
  const row = page.locator(`[data-row-name="${second.id}"]`);
  await until(() => row.getByText('This screen only · Enter puts it on the house · Esc drops it').isVisible(), 'the row says an edit is waiting');
  assert.deepEqual((await layers()).map((l) => [l.id, l.params?.brightness]), before.map((l) => [l.id, l.params?.brightness]), 'nothing changed on the house yet');
  await page.keyboard.press('Enter');
  await until(async () => !(await waiting(page)), 'Enter put the edit on');
  const after = await layers();
  assert.deepEqual(after.map((l) => l.id), before.map((l) => l.id), 'the look kept its place in the stack');
  assert.notEqual(after[1].params?.brightness, before[1].params?.brightness, 'its brightness changed');
  // Ctrl Z takes the edit back.
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.press('Control+z');
  await until(async () => (await layers())[1].params?.brightness === before[1].params?.brightness, 'Ctrl Z took the edit back');
  await ctx.close();
});

test('Space held on the house shows what is on now, and ends on release or when focus moves', { skip }, async () => {
  const { ctx, page } = await desk();
  await tryOn(page, 'quiet-blue');
  const shows = () => page.locator('[data-house]').first().getAttribute('data-show');
  assert.equal(await shows(), 'mine', 'the try-on');
  await page.locator('[data-house] canvas').focus();
  assert.equal(await page.locator('[data-hold] [data-cap="space"]').count(), 1, 'the Space cap, with the keyboard on the house');
  await page.keyboard.down(' ');
  await until(async () => (await shows()) === 'house', 'what is on now while held');
  assert.equal(await waiting(page), true, 'holding changes nothing');
  await page.keyboard.up(' ');
  await until(async () => (await shows()) === 'mine', 'the try-on again on release');
  await page.keyboard.down(' ');
  await until(async () => (await shows()) === 'house', 'held again');
  await page.keyboard.press('Tab');
  await until(async () => (await shows()) === 'mine', 'focus moved: it ends');
  await page.keyboard.up(' ');
  await discard(page);
  await ctx.close();
});

test('keys typed in a field of the settings panel never reach the house; Escape drops everything waiting', { skip }, async () => {
  const { ctx, page, sent } = await desk();
  const before = await layers();
  await tryOn(page, 'quiet-blue');
  // Every look has an offset, which can be typed.
  const typeIt = page.locator('[data-panel="settings"]').getByRole('button', { name: /Type it in/ }).first();
  await typeIt.scrollIntoViewIfNeeded();
  await typeIt.click();
  const field = page.locator('[data-panel="settings"] input[type=text], [data-panel="settings"] input[inputmode]').first();
  await field.waitFor();
  await field.focus();
  const count = sent.length;
  for (const k of ['Delete', 'Backspace', 'ArrowLeft', 'ArrowRight', 'Space', 'Control+z', '1', 'Backspace']) await page.keyboard.press(k);
  assert.deepEqual(sent.slice(count).filter((c) => c === 'undo' || c === 'tryon.put_on' || c === 'tryon.clear'), [], 'nothing went to the house');
  assert.equal(await waiting(page), true, 'still waiting');
  assert.deepEqual((await layers()).map((l) => l.id), before.map((l) => l.id));
  // Escape in the field cancels the field, one step; the try-on stays.
  await page.keyboard.press('Escape');
  await until(async () => (await field.count()) === 0 || !(await field.isVisible()), 'the field closed');
  assert.equal(await waiting(page), true, 'the try-on is still waiting after one Escape');
  // A second look added to the try-on (an edit of a look that is on) is dropped with it: Escape drops them all together.
  await page.evaluate((id) => window.glowstack.send('tryon.add', { edit: id, settings: { brightness: 0.5 } }), before[0].id);
  await until(async () => (await mine(page))?.tryon?.looks?.length === 2, 'two things waiting');
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.press('Escape');
  await until(async () => !(await waiting(page)), 'Escape dropped both');
  assert.deepEqual((await layers()).map((l) => [l.id, l.params?.brightness]), before.map((l) => [l.id, l.params?.brightness]), 'the house never changed');
  await ctx.close();
});

test('a look dropped on the house is tried on at the place it was dropped on', { skip }, async () => {
  const { ctx, page } = await desk();
  await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn');
  // Find a point on a strip, from the renderer's own pick.
  const box = await page.locator('[data-house] canvas').boundingBox();
  const target = await page.evaluate(([w, h]) => {
    for (let y = 8; y < h; y += 6) for (let x = 8; x < w; x += 6) {
      const p = window.glowstack.house().pick(x, y);
      if (p && p.strip !== null) return { x, y, strip: p.strip };
    }
    return null;
  }, [box.width, box.height]);
  assert.ok(target, 'a strip on screen');
  const strip = site.strips[target.strip];
  const want = strip.ladder.find((r) => !r.strip)?.place ?? strip.place;
  await page.locator('[data-look="quiet-blue"]').dragTo(page.locator('[data-house] canvas'), { targetPosition: { x: target.x, y: target.y } });
  await until(async () => (await mine(page))?.tryon?.looks?.[0]?.place?.targets?.[0]?.id === want, `tried on at ${want}`);
  assert.equal((await mine(page)).tryon.looks[0].look, 'quiet-blue');
  await discard(page);
  await ctx.close();
});

test('E1 from a dark house, from a link: the amber line says what the raise sets; raise, then Enter', { skip }, async () => {
  ctl('rm', '--all');
  for (const z of site.zones) ctl('bri', z.id, '0');
  await until(async () => (await layers()).length === 0, 'the house is dark');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  // A link that starts a try-on (plan decision 8) works at a desk too.
  await page.goto(gs.url + '/v2/try?look=quiet-blue&on=shed-ridge');
  await live(page);
  await page.waitForSelector('[data-panel="settings"]');
  await page.getByText("Shed is at 0% now, so this won't show.", { exact: false }).waitFor();
  assert.equal(await page.getByText(/also lights/i).count(), 0, 'nothing says what will light');
  await page.getByRole('button', { name: /^Raise Shed to \d+%$/ }).click();
  await page.getByText('Shed is at 0% now', { exact: false }).waitFor({ state: 'detached', timeout: 15_000 });
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await until(async () => {
    if ((await layers()).length === 1) return true;
    await page.keyboard.press('Enter');
    return (await layers()).length === 1;
  }, 'Enter put it on');
  assert.equal((await layers())[0].preset, 'quiet-blue');
  await ctx.close();
});

test('a phone turned sideways keeps the phone shell (decision 6); a desk window gets the studio', { skip }, async () => {
  for (const viewport of [{ width: 932, height: 430 }, { width: 430, height: 932 }]) {
    const ctx = await browser.newContext({ viewport, screen: { width: viewport.width, height: viewport.height }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.goto(gs.url + '/v2/');
    await page.waitForSelector('nav[aria-label="Tabs"]');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.shell), 'phone', `${viewport.width}×${viewport.height}`);
    await ctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 932, height: 700 } });
  const page = await ctx.newPage();
  await page.goto(gs.url + '/v2/');
  await page.waitForSelector('[data-studio]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.shell), 'desktop');
  await ctx.close();
});
