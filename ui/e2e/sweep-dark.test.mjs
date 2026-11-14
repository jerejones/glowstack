// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep's second pass (sweep.test.mjs is the first), on a dark house
// (every dimmer, the whole house's too, at 0%, as scripts/dev.sh --dark):
// the try-on routes, among them a try-on on the whole house, whose amber
// line names every dimmer. Its own server, so it runs beside the first.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { listRoutes } from '../tools/routes.ts';
import { busy, chrome, glowctlBin, playwright, startGlowstack, goto } from './harness.mjs';
import { appExpect, notHeld, seedHeld } from './sweep/app.mjs';
import { NO_BOOT, WIDTHS, findings, report, sweep } from './sweep/sweep.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  busy(gs.url);
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await gs?.stop();
});

test('on a dark house, the try-on routes pass the sweep, the amber line with every dimmer among them', { skip, timeout: 15 * 60_000 }, async () => {
  const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  const site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
  ctl('bri', '0');
  for (const z of site.zones) ctl('bri', z.id, '0');
  try {
    const routes = (await listRoutes(gs.url)).filter((r) => /\/try\?/.test(r));
    const all = routes.find((r) => r.includes('on=' + encodeURIComponent(site.everything)));
    assert.ok(all, `a try-on on the whole house is among the routes (${routes.join(', ')})`);
    // The state is there: the amber line lists every dimmer, the whole house's with the zones'.
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await ctx.newPage();
      await goto(page, gs.url + all, { waitUntil: 'load' });
      await page.locator('[data-dark] li').nth(site.zones.length).waitFor({ timeout: 20_000 });
      assert.equal(await page.locator('[data-dark] li').count(), site.zones.length + 1, 'every dimmer is named under the raise');
    } finally {
      await ctx.close();
    }
    const result = await sweep(browser, gs.url, routes, { boots: NO_BOOT, expect: appExpect(site) }); // sweep.mjs, BOOT: why none
    const text = report(result);
    console.log(text);
    assert.equal(findings(result).length, 0, '\n' + text);
    // FX1b: the same routes read on purpose with their seed held (Put on waiting), at 390 px, every setting: a held
    // Put on is read here, not met by chance in its seed's window.
    const held = await sweep(browser, gs.url, routes, { widths: [WIDTHS[0]], edges: false, boots: NO_BOOT, expect: appExpect(site), hold: seedHeld });
    const heldText = report(held);
    console.log(heldText);
    assert.equal(findings(held).length, 0, '\n' + heldText);
    assert.deepEqual(notHeld(held), [], 'every screen was read while its seed was held');
  } finally {
    ctl('bri', '1');
    for (const z of site.zones) ctl('bri', z.id, '1');
  }
});
