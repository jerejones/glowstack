// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Jobs E3, E7 and E4 on the phone (slices P4a, P4b), on the busy large
// site with its WLED devices on loopback:
//
//   E3  a card's brightness drags; the thumb never jumps back, on a slow
//       link too; the drag is one step for Undo.
//   E7  a look is taken off from its card's menu, and by a swipe.
//   E4  the dimmers sheet sets a zone; a change from a WLED device pulses
//       the right card or row once and tags it, never this screen's own
//       changes, and never moves what the person is touching.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, busy, chrome, playwright, startGlowstack, topics } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser, probe;
/** The looks on the house, top first, as the house topic has them. */
const layers = async () => probe.get('house')?.looks ?? [];
const layer = async (id) => (await layers()).find((l) => l.id === id);
const until = async (fn, what, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((ok) => setTimeout(ok, 150));
  }
  assert.fail(`timed out: ${what}`);
};

before(async () => {
  if (skip) return;
  gs = await startGlowstack(undefined, { fakes: true, wled: true });
  busy(gs.url);
  probe = await topics(gs.url);
  browser = await chrome(pw);
});
after(async () => {
  probe?.close();
  await browser?.close();
  await gs?.stop();
});

async function phone() {
  const ctx = await browser.newContext(VIEWPORTS[0]);
  const page = await ctx.newPage();
  await page.goto(gs.url + '/v2/', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 20_000 });
  return { ctx, page };
}

/** The top look on the house: the first card. */
async function top() {
  const l = (await layers())[0];
  return { id: l.id, name: l.name };
}

/** drag moves a slider with the mouse from its thumb to a share of its width, in steps, and lets go. */
async function drag(page, slider, to, { hold = false } = {}) {
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  const at = (share) => box.x + box.width * share;
  const now = Number(await slider.inputValue()) / 100;
  await page.mouse.move(at(Math.max(0.03, Math.min(0.97, now))), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(at(to), box.y + box.height / 2, { steps: 12 });
  if (!hold) await page.mouse.up();
  return box;
}

test('E3: a card\'s brightness drags, never jumps back on a slow link, and is one step for Undo', { skip }, async () => {
  const { ctx, page } = await phone();
  try {
    const { id, name } = await top();
    const slider = page.getByRole('slider', { name: `Brightness of ${name}` });
    await slider.waitFor();
    // A slow link: every command answers 1.5 s late.
    await page.route('**/api/ui/v1/do/look.change', async (route) => {
      await new Promise((ok) => setTimeout(ok, 1500));
      await route.continue();
    });
    await drag(page, slider, 0.4);
    const shown = Number(await slider.inputValue());
    assert.ok(shown >= 30 && shown <= 50, `the thumb is at ${shown}`);
    // Until the house holds it, and after, the thumb stays where it was let go.
    const seen = new Set();
    const end = Date.now() + 4000;
    while (Date.now() < end) {
      seen.add(Number(await slider.inputValue()));
      await new Promise((ok) => setTimeout(ok, 50));
    }
    assert.deepEqual([...seen], [shown], `the thumb moved after it was let go: ${[...seen]}`);
    await until(async () => Math.round((await layer(id)).brightness * 100) === shown, 'the house holds the dragged brightness');
    await page.unroute('**/api/ui/v1/do/look.change');
    // One step for Undo: the whole drag comes back with one press.
    const undo = page.getByRole('button', { name: /^Undo: / });
    await undo.waitFor();
    await undo.click();
    await until(async () => (await layer(id)).brightness === 1, 'one Undo puts the brightness back');
    await until(async () => Number(await slider.inputValue()) === 100, 'the thumb follows the house back');
  } finally {
    await ctx.close();
  }
});

test('E7: a look comes off from its card\'s menu, and by a swipe; Undo puts it back', { skip }, async () => {
  const { ctx, page } = await phone();
  try {
    let { id, name } = await top();
    await page.getByRole('button', { name: `More for ${name}` }).first().click();
    await page.getByRole('menuitem', { name: /^Take off/ }).click();
    await until(async () => !(await layer(id)), 'the look is off the house');
    await page.locator(`li[data-look="${id}"]`).waitFor({ state: 'detached' });
    await page.getByRole('button', { name: /^Undo: / }).click();
    await until(async () => Boolean(await layer(id)), 'Undo puts it back');

    // While a take-off is unanswered, nothing else on the screen that changes the lights can be used.
    ({ id, name } = await top());
    let release;
    const gate = new Promise((ok) => (release = ok));
    await page.route('**/api/ui/v1/do/look.take_off', async (route) => {
      await gate;
      await route.continue();
    });
    await page.getByRole('button', { name: `More for ${name}` }).first().click();
    await page.getByRole('menuitem', { name: /^Take off/ }).click();
    const other = page.getByRole('slider', { name: /^Brightness of / }).last();
    await page.waitForFunction(() => [...document.querySelectorAll('input[type=range]')].every((i) => i.disabled), null, { timeout: 5000 });
    release();
    await until(async () => !(await layer(id)), 'the held take-off went through');
    await page.unroute('**/api/ui/v1/do/look.take_off');
    await page.waitForFunction(() => [...document.querySelectorAll('input[type=range]')].some((i) => !i.disabled), null, { timeout: 5000 });
    assert.equal(await other.isDisabled(), false, 'answered: the strips are back');
    await page.getByRole('button', { name: /^Undo: / }).click();
    await until(async () => Boolean(await layer(id)), 'Undo puts it back');

    // A swipe to the left, by touch, from the middle of the card's name.
    ({ id, name } = await top());
    const card = page.locator(`li[data-look="${id}"]`);
    const words = card.getByText(name, { exact: true });
    await words.waitFor();
    const box = await words.boundingBox();
    const cdp = await ctx.newCDPSession(page);
    const y = box.y + box.height / 2;
    const x0 = Math.max(60, box.x + box.width / 2);
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    await touch('touchStart', x0);
    for (let k = 1; k <= 12; k++) await touch('touchMove', x0 - k * 20);
    await touch('touchEnd', x0 - 240);
    await until(async () => !(await layer(id)), 'the swiped look is off the house');
  } finally {
    await ctx.close();
  }
});

test('E4: the dimmers sheet sets a zone; a WLED device\'s change pulses the right card and row once, and waits while a thumb is down', { skip }, async () => {
  const { ctx, page } = await phone();
  try {
    await page.getByRole('button', { name: /^Dimmers/ }).click();
    const porch = page.getByRole('slider', { name: 'Porch dimmer' });
    await porch.waitFor();
    await drag(page, porch, 0.5);
    await until(async () => {
      const level = (await (await fetch(gs.url + '/api/v1/brightness')).json()).zones.porch;
      return level > 0.3 && level < 0.7;
    }, 'the porch dimmer moved');
    // Our own change gets no tag.
    assert.equal(await page.locator('li[data-zone="porch"]').getByText(/just now/).count(), 0, 'no tag on our own change');

    // The porch's WLED device turns the porch down (a dimmer, never off).
    const device = gs.wled().porch;
    assert.ok(device, 'the porch WLED device listens');
    const pulses = await page.evaluate(() => {
      window.__pulses = [];
      new MutationObserver((ms) => {
        for (const m of ms) if (m.attributeName === 'data-pulse' && m.target.hasAttribute('data-pulse')) window.__pulses.push(m.target.dataset.zone ?? m.target.closest('li')?.dataset.look ?? '?');
      }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['data-pulse'] });
      return true;
    });
    assert.ok(pulses);
    await fetch(device + '/json/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bri: 77 }) });
    const row = page.locator('li[data-zone="porch"]');
    await row.getByText(/· just now/).waitFor();
    await page.waitForTimeout(1200);
    assert.deepEqual(await page.evaluate(() => window.__pulses), ['porch'], 'the porch row pulsed once, and nothing else did');
    await page.getByRole('button', { name: 'Close' }).first().click();

    // A look the porch device owns: its segment changes from the device, and its card pulses.
    const owned = (await layers()).find((l) => (l.owner ?? '').startsWith('wled-device:porch/'));
    assert.ok(owned, 'a look owned by the porch device');
    const seg = Number(owned.owner.split('/')[1]);
    // Hold a thumb down on the top card meanwhile: nothing moves under it.
    const slider = page.getByRole('slider', { name: /^Brightness of / }).first();
    await drag(page, slider, 0.7, { hold: true });
    await page.waitForTimeout(600);
    const before = await slider.boundingBox();
    await page.evaluate(() => (window.__pulses = []));
    await fetch(device + '/json/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seg: [{ id: seg, sx: 40 }] }) });
    await page.waitForFunction((id) => window.__pulses.includes(id), owned.id, { timeout: 10_000 });
    await page.waitForTimeout(800);
    const during = await slider.boundingBox();
    assert.equal(during.y, before.y, 'the strip under the thumb did not move');
    assert.equal(await page.locator(`li[data-look="${owned.id}"]`).getByText(/just now/).count(), 0, 'the tag waits while the thumb is down');
    await page.mouse.up();
    await page.locator(`li[data-look="${owned.id}"]`).getByText(/just now/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.__pulses), [owned.id], 'that card pulsed, once');
  } finally {
    await ctx.close();
  }
});
