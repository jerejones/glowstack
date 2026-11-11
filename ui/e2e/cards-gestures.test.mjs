// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The kit's two properties for the gestures Tonight's cards add (WP4
// review 1, M1 and M2; the kit's are F6.11 and F6.12):
//
//   One touch is one thing, decided once: a drag on a card's brightness is
//   never also a swipe that takes the look off, from its thumb or its
//   track, either way; a scroll that starts on a card changes nothing.
//   An action needs a permit from its own gesture: a swipe begun while the
//   link is lost, or interrupted by losing it, takes nothing off, even when
//   the finger lifts after the link is back.
//
// Real touch, through CDP, on the busy large site; the link is cut and
// restored by the harness's socket switch. Every command the page sends is
// recorded.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { VIEWPORTS, busy, chrome, glowctlBin, playwright, socketSwitch, startGlowstack, topics } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser, probe;
const looks = () => probe.get('house')?.looks ?? [];
const until = async (fn, what, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.fail(`timed out: ${what}`);
};

before(async () => {
  if (skip) return;
  gs = await startGlowstack(undefined, { fakes: true });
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
  const link = await socketSwitch(ctx);
  const page = await ctx.newPage();
  const sent = [];
  page.on('request', (r) => {
    const m = /\/api\/ui\/v1\/do\/([\w.]+)$/.exec(new URL(r.url()).pathname);
    if (m && r.method() === 'POST') sent.push({ name: m[1], body: r.postDataJSON() });
  });
  await page.goto(gs.url + '/v2/', { waitUntil: 'load' });
  await live(page);
  await page.waitForFunction(() => window.glowstack?.house()?.state === 'drawn', null, { timeout: 30_000 });
  // The card's controls are loaded after the first paint.
  await page.getByRole('slider', { name: /^Brightness of / }).first().waitFor();
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  const finger = {
    async drag(x0, y0, x1, y1, steps = 12, hold = false) {
      await touch('touchStart', x0, y0);
      for (let k = 1; k <= steps; k++) {
        await touch('touchMove', x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps);
        await new Promise((ok) => setTimeout(ok, 16));
      }
      if (!hold) await touch('touchEnd');
    },
    up: () => touch('touchEnd'),
  };
  return { ctx, page, link, sent, finger };
}

const live = (page, want = 'true') => page.waitForFunction((w) => document.querySelector('[data-gate]')?.getAttribute('data-live') === w, want, { timeout: 20_000 });
const lose = async (page, link) => {
  await link.down();
  await live(page, 'false');
};
const restore = async (page, link) => {
  link.up();
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await live(page);
};

/** firstCard is the top full card with a strip: its look, and its slider's box. */
async function firstCard(page) {
  const slider = page.getByRole('slider', { name: /^Brightness of / }).first();
  const label = await slider.getAttribute('aria-label');
  const name = label.replace(/^Brightness of /, '');
  const look = looks().find((l) => l.name === name);
  await slider.scrollIntoViewIfNeeded();
  return { look, slider, box: await slider.boundingBox(), card: page.locator(`li[data-look="${look.id}"]`) };
}

/** swipeStart is where a swipe on a card starts: its title line, near its right end but clear of its "more" button. */
async function swipeStart(card, look) {
  const words = await card.getByText(look.name, { exact: true }).boundingBox();
  const box = await card.boundingBox();
  // On the title's line, left of the card's own controls there (its menu, and its arrow to Adjust),
  // which take their own touches: a swipe never starts on one.
  const lefts = await card.locator('[data-own-touch] a, [data-own-touch] button').evaluateAll((els, y) => els.map((e) => e.getBoundingClientRect()).filter((r) => r.top <= y && r.bottom >= y).map((r) => r.left), words.y + words.height / 2);
  const controls = lefts.length ? Math.min(...lefts) : box.x + box.width;
  return { x0: Math.min(box.x + box.width - 90, controls - 16), y: words.y + words.height / 2 };
}

test('M1: a touch drag on a card\'s brightness, from its thumb and from its track, either way, changes the brightness and never takes the look off', { skip }, async () => {
  const { ctx, page, sent, finger } = await phone();
  try {
    const cases = [
      ['from the thumb, to the left', (b, v) => b.x + b.width * v, (b) => b.x + b.width * 0.35],
      ['from the track, to the right', (b) => b.x + b.width * 0.2, (b) => b.x + b.width * 0.8],
      ['from the track, to the left', (b) => b.x + b.width * 0.7, (b) => b.x + b.width * 0.15],
    ];
    for (const [what, from, to] of cases) {
      const { look, slider, box } = await firstCard(page);
      const before = sent.length;
      const v = Number(await slider.inputValue()) / 100;
      const y = box.y + box.height / 2;
      await finger.drag(from(box, Math.min(0.97, Math.max(0.03, v))), y, to(box), y);
      await until(async () => sent.length > before, `${what}: something was sent`);
      await new Promise((ok) => setTimeout(ok, 800));
      const mine = sent.slice(before);
      assert.equal(mine.filter((c) => c.name === 'look.take_off').length, 0, `${what}: a take-off was sent: ${JSON.stringify(mine)}`);
      assert.ok(mine.some((c) => c.name === 'look.change'), `${what}: no brightness was sent`);
      assert.equal(new Set(mine.map((c) => c.body.group)).size, 1, `${what}: one drag, one undo group`);
      const still = looks().find((l) => l.id === look.id);
      assert.ok(still, `${what}: the look is still on`);
      const want = Number(await slider.inputValue()) / 100;
      await until(async () => Math.abs(looks().find((l) => l.id === look.id).brightness - want) < 0.011, `${what}: the house holds ${want}`);
      // One Undo takes the whole drag back.
      await page.getByRole('button', { name: /^Undo: / }).click();
      await until(async () => Math.abs(looks().find((l) => l.id === look.id).brightness - v) < 0.011, `${what}: one Undo puts it back to ${v}`);
    }
  } finally {
    await ctx.close();
  }
});

test('M1: a scroll that starts anywhere on any card or line, its strip included, sends nothing (every look on Tonight)', { skip }, async () => {
  const { ctx, page, sent, finger } = await phone();
  try {
    const ids = await page.locator('li[data-look]').evaluateAll((ls) => ls.map((l) => l.dataset.look));
    assert.ok(ids.length >= 10, `walked ${ids.length} looks`);
    for (const id of ids) {
      const item = page.locator(`li[data-look="${id}"]`);
      await item.scrollIntoViewIfNeeded();
      const spots = [await item.boundingBox()];
      const strip = item.getByRole('slider');
      if (await strip.count()) spots.push(await strip.boundingBox());
      for (const b of spots) {
        const x = b.x + b.width / 2;
        const y = b.y + b.height / 2;
        // Up the screen from a resting finger, as a scroll: nearly straight, a few pixels sideways either way.
        await finger.drag(x, y, x - 8, y - 140, 10);
        await finger.drag(x, y - 60, x + 8, y + 80, 10);
        await new Promise((ok) => setTimeout(ok, 150));
      }
    }
    await new Promise((ok) => setTimeout(ok, 800));
    assert.deepEqual(sent, [], 'a scroll sent a command');
  } finally {
    await ctx.close();
  }
});

test('M2: a swipe begun while the link is lost takes nothing off, released after it is back', { skip }, async () => {
  const { ctx, page, link, sent, finger } = await phone();
  try {
    const { look, card } = await firstCard(page);
    await lose(page, link);
    // Measured with the link lost: the reconnecting bar moves the screen down.
    const { x0, y } = await swipeStart(card, look);
    await finger.drag(x0, y, 30, y, 12, true);
    await restore(page, link);
    await finger.up();
    await new Promise((ok) => setTimeout(ok, 1500));
    assert.deepEqual(sent.filter((c) => c.name === 'look.take_off'), [], 'a take-off was sent');
    assert.ok(looks().some((l) => l.id === look.id), 'the look is still on');
  } finally {
    await ctx.close();
  }
});

test('M2: a swipe begun live and interrupted by a lost link takes nothing off, released after it is back', { skip }, async () => {
  const { ctx, page, link, sent, finger } = await phone();
  try {
    const { look, card } = await firstCard(page);
    const { x0, y } = await swipeStart(card, look);
    await finger.drag(x0, y, x0 - 60, y, 6, true);
    await lose(page, link);
    await restore(page, link);
    await finger.drag(x0 - 60, y, 30, y, 6, true);
    await finger.up();
    await new Promise((ok) => setTimeout(ok, 1500));
    assert.deepEqual(sent.filter((c) => c.name === 'look.take_off'), [], 'a take-off was sent');
    assert.ok(looks().some((l) => l.id === look.id), 'the look is still on');
    // A fresh swipe, begun live, still takes it off.
    await finger.drag(x0, y, 30, y);
    await until(async () => !looks().some((l) => l.id === look.id), 'a fresh live swipe takes it off');
  } finally {
    await ctx.close();
  }
});

test('M3: a dimmer drag cut short by a lost link shows the server\'s value once it is back, and other hands\' tags show again', { skip }, async () => {
  const { ctx, page, link, sent, finger } = await phone();
  const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    ctl('bri', 'porch', '1');
    await page.getByRole('button', { name: /^Dimmers/ }).click();
    await page.waitForURL(/\/dimmers$/);
    const porch = page.getByRole('slider', { name: 'Porch dimmer' });
    await porch.waitFor();
    await porch.scrollIntoViewIfNeeded();
    const b = await porch.boundingBox();
    const y = b.y + b.height / 2;
    // Down and dragging to about half, held there.
    await finger.drag(b.x + b.width * 0.96, y, b.x + b.width * 0.5, y, 12, true);
    await until(async () => Number(await porch.inputValue()) < 70, 'the thumb follows the drag');
    await lose(page, link);
    await finger.up(); // lifted while disabled
    ctl('bri', 'porch', '0');
    await restore(page, link);
    await until(async () => (await porch.inputValue()) === '0', `the row shows the server's 0%, not the drag's ${await porch.inputValue()}`);
    const row = page.locator('li[data-zone="porch"]');
    assert.match(await row.innerText(), /\b0%/);
    // Others' changes are tagged again: nothing holds tags back for a drag that ended.
    ctl('bri', 'porch', '0.3');
    await row.getByText(/Command line · just now/).waitFor({ timeout: 10_000 });
    assert.ok(sent.every((c) => c.name === 'dimmer.set'), JSON.stringify(sent));
  } finally {
    await ctx.close();
  }
});

test('S2: the whole house changed elsewhere: the Dimmers pill says who, as its row in the sheet does', { skip }, async () => {
  const { ctx, page } = await phone();
  const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    ctl('bri', '0.8');
    const between = page.getByRole('heading', { name: /^On the house/ }).locator('xpath=..');
    await between.getByText(/Command line · just now/).waitFor({ timeout: 10_000 });
  } finally {
    ctl('bri', '1');
    await ctx.close();
  }
});
