// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The looks on the house, end to end: a look put on from Looks, a pattern
// built from scratch, the phone's live edit and the desk's try-on, the
// Stack, Undo and Redo, Eyes up and "Why is this dark?". Each test has its
// own Glowstack on the large fictional site, with fakewled and the site's
// busy looks on; what changed is read back from the API.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { DESK, PHONE, busy, chrome, glowctl, open, playwright, startGlowstack, waitReady } from './harness.mjs';

const pw = playwright();
/** The busy look the tests edit: on the awning, at 100%. */
const LOOK = 'busy-12';
const NAME = 'Hoarfrost twinkle';

/** layers reads the house's layers, top first. */
const layers = async (url) => (await (await fetch(`${url}/api/v1/layers`)).json()).layers;
const layer = async (url, id) => (await layers(url)).find((l) => l.id === id);

/** until polls fn until it returns something truthy, or fails with what after 10 s. */
async function until(fn, what) {
  for (const end = Date.now() + 10_000; Date.now() < end;) {
    const v = await fn();
    if (v) return v;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  assert.fail(`not seen in 10 s: ${what}`);
}

/** pressUntil presses key until done() holds, waiting a second after each press. */
async function pressUntil(page, key, done) {
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press(key);
    for (const end = Date.now() + 1000; Date.now() < end;) {
      if (await done()) return;
      await new Promise((ok) => setTimeout(ok, 50));
    }
  }
  assert.fail(`${key} did nothing`);
}

describe('looks on the house', { skip: !pw && 'PLAYWRIGHT is not set' }, () => {
  let browser;
  before(async () => { browser = await chrome(pw); });
  after(() => browser?.close());

  /** session starts a busy Glowstack and opens path on it at form. */
  async function session(t, form, path) {
    const gs = await startGlowstack(undefined, { fakes: true });
    let ctx;
    let errors = [];
    // The page closes before the server stops, or its reconnecting would count as an error.
    t.after(async () => {
      const seen = [...errors];
      await ctx?.close();
      await gs.stop();
      assert.deepEqual(seen, [], 'no console or page errors');
    });
    busy(gs.url);
    ctx = await browser.newContext(form);
    const opened = await open(ctx, gs.url + path);
    errors = opened.errors;
    return { gs, page: opened.page };
  }

  test('a look from Looks, put on the house, then Undo and Redo by button and keys', async (t) => {
    const { gs, page } = await session(t, DESK, '/looks');
    const before = (await layers(gs.url)).length;
    await page.getByRole('button', { name: /^Quiet blue/ }).click();
    await page.waitForURL(/\/try\b/);
    // A new look tried on splits the Stack: what this screen is trying, above what is on the house.
    await page.locator('[data-section=try]', { hasText: 'Trying on' }).waitFor();
    await page.locator('[data-section=house]', { hasText: /On the house now/i }).waitFor();
    await page.getByRole('button', { name: /^Put .*on the house/ }).click();
    await page.waitForURL((u) => u.pathname === '/');
    await waitReady(page);
    const first = page.locator('[data-row]').first();
    await assert.doesNotReject(first.and(page.locator('[aria-label^="Quiet blue"]')).waitFor());
    assert.equal((await layers(gs.url)).length, before + 1);

    await page.getByRole('button', { name: /^Undo: put on layers/ }).click();
    await page.locator('[data-row]').first().and(page.locator(`[aria-label^="${NAME}"]`)).waitFor();
    await until(async () => (await layers(gs.url)).length === before, 'the look taken off');

    // A key pressed while a step is still on its way does nothing (keys.ts), so a press that did nothing is pressed again.
    await pressUntil(page, 'Control+Shift+z', async () => (await layers(gs.url)).length === before + 1);
    await page.locator('[data-row]').first().and(page.locator('[aria-label^="Quiet blue"]')).waitFor();
    await pressUntil(page, 'Control+z', async () => (await layers(gs.url)).length === before);
    await page.locator('[data-row]').first().and(page.locator(`[aria-label^="${NAME}"]`)).waitFor();
  });

  for (const choice of ['Put on top', 'Put on, and take everything else off']) {
    test(`Try On: ${choice}`, async (t) => {
      const { gs, page } = await session(t, DESK, '/looks');
      const before = (await layers(gs.url)).map((l) => l.id);
      await page.getByRole('button', { name: /^Quiet blue/ }).click();
      await page.getByRole('button', { name: 'More ways to put it on' }).click();
      await page.getByRole('menuitem', { name: choice }).click();
      await page.waitForURL((u) => u.pathname === '/');
      await page.locator('[data-row][aria-label^="Quiet blue"]').waitFor();
      const [top, ...rest] = await layers(gs.url);
      assert.equal(top.preset, 'quiet-blue');
      assert.deepEqual(rest.map((l) => l.id), choice === 'Put on top' ? before : []);
    });
  }

  test('Take off here uncovers the look underneath and leaves the top look elsewhere', async (t) => {
    const { gs, page } = await session(t, PHONE, '/place/porch-steps');
    glowctl(gs.url, 'push', '--id', 'blue', 'everything', 'quiet-blue');
    const take = page.getByRole('button', { name: 'Take Quiet blue off Porch steps' });
    await take.click();
    await take.waitFor({ state: 'detached', timeout: 5000 });
    await page.locator('[data-looks] [data-look]').first().filter({ hasText: 'Hearth glow' }).waitFor();
    assert.deepEqual((await layer(gs.url, 'blue')).except, ['porch-steps']);
  });

  test('Build your own: a raw pattern put on the house', async (t) => {
    const { gs, page } = await session(t, PHONE, '/looks');
    const before = (await layers(gs.url)).length;
    await page.getByRole('button', { name: 'Build your own' }).click();
    await page.getByRole('button', { name: /^Sparkle/ }).click();
    await page.waitForURL(/\/try\b/);
    await waitReady(page);
    await page.getByRole('button', { name: /^Put .*on the house/ }).click();
    await until(async () => (await layers(gs.url)).length === before + 1, 'a new layer');
  });

  test('phone: Adjust edits the look on the house as it moves', async (t) => {
    const { gs, page } = await session(t, PHONE, '/');
    await page.getByRole('link', { name: `Adjust ${NAME}` }).click();
    await page.waitForURL(new RegExp(`/look/${LOOK}$`));
    await waitReady(page);
    const slider = page.getByRole('slider').first();
    await slider.focus();
    for (let i = 0; i < 5; i++) await slider.press('ArrowLeft');
    await until(async () => (await layer(gs.url, LOOK))?.params?.brightness === 0.95, 'brightness 0.95 live');
    await page.getByRole('radio', { name: 'Blue' }).click();
    await until(async () => (await layer(gs.url, LOOK))?.params?.color === '#0080ff', 'color #0080ff live');
  });

  test('desk: the Stack tries a change first, then puts it on the house', async (t) => {
    const { gs, page } = await session(t, DESK, '/');
    await page.locator(`[data-row][aria-label^="${NAME}"]`).click();
    await page.waitForURL(/\/try\b/);
    await waitReady(page);
    const slider = page.getByRole('slider').first();
    await slider.focus();
    for (let i = 0; i < 5; i++) await slider.press('ArrowLeft');
    const trying = page.locator('[data-row-trying]');
    await trying.waitFor();
    assert.match(await trying.getAttribute('aria-label'), /100% on the house, 95% waiting/);
    assert.equal((await layer(gs.url, LOOK)).params?.brightness, undefined, 'the house is unchanged while trying');

    await trying.click();
    assert.match(page.url(), /\/try\b/);
    await page.getByRole('button', { name: /^Put .*on the house/ }).click();
    await page.waitForURL((u) => u.pathname === '/');
    await until(async () => (await layer(gs.url, LOOK))?.params?.brightness === 0.95, 'brightness 0.95 on the house');
  });

  test('Eyes up: the night pad dims by button and by drag', async (t) => {
    const { gs, page } = await session(t, PHONE, `/look/${LOOK}/eyes-up`);
    const dimmer = page.getByRole('button', { name: 'Dimmer', exact: true });
    await dimmer.click();
    await dimmer.click();
    await until(async () => (await layer(gs.url, LOOK))?.params?.brightness === 0.9, 'brightness 0.9');
    const box = await page.locator('[data-eyes-surface]').boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 3;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(x, y + i * 20);
    await page.mouse.up();
    await until(async () => (await layer(gs.url, LOOK))?.params?.brightness < 0.9, 'dimmer after a drag down');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
  });

  test('Why is this dark? finds the dimmer and raises it', async (t) => {
    const { gs, page } = await session(t, DESK, '/');
    glowctl(gs.url, 'bri', '0');
    await page.getByRole('link', { name: new RegExp(`^Why is ${NAME} dark`) }).click();
    await page.waitForURL(new RegExp(`/why/look/${LOOK}$`));
    await waitReady(page);
    await page.getByText('A dimmer is at 0%.').waitFor();
    await page.getByRole('button', { name: 'Raise the dimmers' }).click();
    await until(async () => (await (await fetch(`${gs.url}/api/v1/dimmers`)).json()).master === 1, 'the master dimmer back at 100%');
  });
});
