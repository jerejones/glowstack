// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tonight on a phone (slice P1): the looks on the house as cards, read top
// down, following changes made from elsewhere (glowctl), with 12, 5, 2, 1
// and 0 looks on, the last card at least 16 px above the favorites
// (standing difference 2).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { VIEWPORTS, busy, chrome, glowctlBin, playwright, startGlowstack } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser, page, ctx;
const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });

before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  browser = await chrome(pw);
  ctx = await browser.newContext(VIEWPORTS[0]);
  page = await ctx.newPage();
  await page.goto(gs.url + '/v2/', { waitUntil: 'load' });
});
after(async () => {
  await ctx?.close();
  await browser?.close();
  await gs?.stop();
});

const cards = (n) => page.waitForFunction((k) => document.querySelectorAll('main [data-look]').length === k, n, { timeout: 15_000 });

/** layout measures what the acceptance asks of the screen as it is drawn. */
const layout = () =>
  page.evaluate(() => {
    const looks = [...document.querySelectorAll('main [data-look]')];
    const favs = document.querySelector('main section[aria-label="Favorites"] [role="group"], main section[aria-label="Looks"] [role="group"]');
    const last = looks.at(-1)?.getBoundingClientRect();
    return {
      gap: last && favs ? favs.getBoundingClientRect().top - last.bottom : null,
      wide: document.documentElement.scrollWidth > innerWidth,
      over: [...document.querySelectorAll('main ol p')].map((p) => p.textContent).filter((t) => t?.startsWith('on top of')),
      heading: document.querySelector('#tonight-on')?.textContent ?? null,
      text: document.querySelector('main')?.textContent ?? '',
    };
  });

// Twelve looks (the newest two whole, ten folded, the heading's count) are tonight.test.ts's
// ("up to three looks are full cards…", "the heading counts…"): FULL changed is red there. Nothing
// wider than the screen, and long names wrapped, not cut, are the sweep's (every route, every width,
// 130%). The 16 px above the favorites is measured below, with five cards and two.
test('cards follow glowctl: twelve, five, two, one, none, and back', { skip }, async () => {
  busy(gs.url);
  await cards(12);
  for (const id of ['busy-01', 'busy-02', 'busy-03', 'busy-04', 'busy-05', 'busy-06', 'busy-07']) ctl('rm', id);
  await cards(5);
  let l = await layout();
  assert.deepEqual(l.over, ['on top of', 'on top of 3 more']);
  assert.ok(l.gap >= 16, `gap ${l.gap}`);
  for (const id of ['busy-08', 'busy-09', 'busy-10']) ctl('rm', id);
  await cards(2);
  l = await layout();
  assert.deepEqual(l.over, ['on top of']);
  assert.equal(l.heading, 'On the house');
  assert.ok(l.gap >= 16, `gap ${l.gap}`);
  ctl('rm', 'busy-11');
  await cards(1);
  ctl('rm', 'busy-12');
  await page.waitForFunction(() => document.querySelector('main h2')?.textContent === 'The house is dark', null, { timeout: 15_000 });
  l = await layout();
  assert.equal(l.wide, false);
  ctl('push', '--id', 'e2e-one', 'porch', 'hearth-glow', 'for=10m');
  await cards(1);
  assert.match((await layout()).text, /Hearth glow on Porch\s*(9|10|11) min left/);
});

// A look changed by anyone else (glowctl edit) reaches the page the way a look put on or taken off
// does: the house topic, whole (store.ts), marked on every stack event and every power sample
// (internal/uiapi/hub.go). A plant that stopped marking the house on an edit stayed green here,
// because the next power sample sends it anyway: the case could not differ from the one above.
