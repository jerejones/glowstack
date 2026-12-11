// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The smoke check: every path tools/routes.ts lists for a busy large
// fictional site, on a phone (390×844) and a desk (1440×900), loads with no
// console or page error, no failed request, nothing wider than the screen,
// and its heading. /card (the Home Assistant card) loads without the 3D
// house. Where Playwright has WebKit installed, the home screen and the
// card load in it too.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { listRoutes } from '../tools/routes.ts';
import { DESK, PHONE, busy, chrome, open, playwright, startGlowstack } from './harness.mjs';

const pw = playwright();

/** pool runs fn over xs, n at a time; it rejects with every failure. */
async function pool(xs, n, fn) {
  const failed = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < xs.length) {
      const x = xs[i++];
      try { await fn(x); } catch (e) { failed.push(`${x}: ${e.message.split('\n')[0]}`); }
    }
  }));
  assert.deepEqual(failed, []);
}

/** checks is what every screen must be, run in the page: its heading, nothing wider than the screen. */
const checks = () => {
  const html = document.documentElement;
  const wide = [...document.querySelectorAll('body *')]
    .filter((e) => e.getBoundingClientRect().right > html.clientWidth + 1 && getComputedStyle(e).position !== 'fixed')
    .slice(0, 3).map((e) => e.outerHTML.slice(0, 80));
  return {
    heading: document.querySelector('h1[data-heading]') !== null,
    overflow: html.scrollWidth > html.clientWidth ? wide : [],
  };
};

describe('every screen', { skip: !pw && 'PLAYWRIGHT is not set' }, () => {
  let gs, paths, browser;
  before(async () => {
    gs = await startGlowstack(undefined, { fakes: true });
    busy(gs.url);
    paths = await listRoutes(gs.url);
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
    await gs?.stop();
  });

  for (const [form, size] of [['phone', PHONE], ['desk', DESK]]) {
    test(`on a ${form}`, async () => {
      assert.ok(paths.length > 30, `routes: ${paths.length}`);
      await pool(paths, 8, async (path) => {
        const ctx = await browser.newContext(size);
        try {
          const { page, errors } = await open(ctx, gs.url + path);
          const { heading, overflow } = await page.evaluate(checks);
          assert.ok(heading, 'no h1[data-heading]');
          assert.deepEqual(overflow, [], 'wider than the screen');
          assert.deepEqual(errors, [], 'console or page errors');
        } finally {
          await ctx.close();
        }
      });
    });
  }

  test('the card loads without the 3D house', async () => {
    const ctx = await browser.newContext(PHONE);
    try {
      const house = [];
      ctx.on('request', (r) => { if (/\/assets\/(house|HouseStage)-/.test(r.url())) house.push(r.url()); });
      const { errors } = await open(ctx, gs.url + '/card');
      assert.deepEqual(house, []);
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });

  // Without WebKit there is no test here: scripts/check.sh says so in its last line.
  if (pw && existsSync(pw.webkit.executablePath())) test('in WebKit', async () => {
    const wk = await pw.webkit.launch();
    try {
      for (const path of ['/', '/card']) {
        const ctx = await wk.newContext(PHONE);
        const { errors } = await open(ctx, gs.url + path);
        assert.deepEqual(errors, [], path);
        await ctx.close();
      }
    } finally {
      await wk.close();
    }
  });
});
