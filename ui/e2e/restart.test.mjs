// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The phone with the server stopped and started again (package WP3; the
// build's decisions, section 11, item 5). A try-on left for Tonight stays
// as the cool bar above the tabs and comes back whole. With the server
// stopped the house grays, the bar says it is reconnecting and no control
// that changes the lights can be used. After the restart, Undo reads
// "Nothing to undo" with the restart's line, and the try-on says it was
// lost.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, playwright, startGlowstack } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let browser;
before(async () => {
  if (skip) return;
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
});

const live = (page, timeout = 20_000) =>
  page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout });

/**
 * reach presses until the page is where url says: a condition, not a
 * moment. A press that falls in a moment of Checking is dropped, as it
 * should be; a person presses again, and so does this. Pressing Put on
 * again is safe: a press while it is putting on is ignored, and once it
 * is on the button is gone.
 */
async function reach(page, press, url, { needsLive = true } = {}) {
  const at = (u) => (typeof url === 'function' ? url(u) : url.test(u.pathname));
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    if (at(new URL(page.url()))) return;
    if (needsLive) await live(page).catch(() => {});
    await press().catch(() => {});
    if (await page.waitForURL(at, { timeout: 2_000 }).then(() => true, () => false)) return;
  }
  assert.fail(`the page did not reach ${url}`);
}
const tonight = (u) => u.pathname.endsWith('/v2/');

test('a try-on kept across screens; the server stopped and started again', { skip }, async () => {
  let gs = await startGlowstack();
  const first = gs;
  const ctx = await browser.newContext(VIEWPORTS[0]);
  try {
    const page = await ctx.newPage();
    // Put one look on, so Undo has a step.
    await page.goto(gs.url + '/v2/try?look=hearth-glow&on=porch', { waitUntil: 'load' });
    await live(page);
    await page.getByRole('button', { name: /^Porch/ }).waitFor();
    await reach(page, () => page.getByRole('button', { name: /^Put on (the house|\(practice\))$/ }).click({ timeout: 2_000 }), tonight);
    const undo = page.getByRole('button', { name: /^Undo: Take Hearth glow off Porch/ });
    await undo.waitFor();

    // Try another on, leave it for Tonight: the cool bar keeps it, and brings it back.
    await page.goto(gs.url + '/v2/try?look=signal-amber&on=shed', { waitUntil: 'load' });
    await page.getByRole('button', { name: /^Shed/ }).waitFor();
    await page.getByRole('button', { name: 'Leave, and drop the try-on' }).waitFor();
    await page.goBack(); // to Tonight, keeping the try-on
    const bar = page.getByRole('link', { name: /^Trying on Signal amber/ });
    await bar.waitFor();
    await reach(page, () => bar.click({ timeout: 2_000 }), /\/try$/);
    await page.getByRole('button', { name: /^Signal amber/ }).waitFor();
    await page.goBack();
    await page.waitForURL((u) => u.pathname.endsWith('/v2/'));
    await undo.waitFor();

    // Stopped: the house grays, the bar says so, and Undo cannot be used.
    await gs.kill();
    await page.getByText('Reconnecting to Glowstack…', { exact: false }).first().waitFor({ timeout: 15_000 });
    await page.waitForSelector('[data-house][data-link="lost"]');
    assert.equal(await undo.isDisabled(), true, 'Undo is off while the server is gone');
    // Moving between screens still works, a screen loaded after the first paint included: it was
    // fetched while the server answered, so opening it now does not wait on one that cannot.
    await reach(page, () => page.getByRole('link', { name: 'Looks', exact: true }).last().click({ timeout: 2_000 }), /\/looks$/, { needsLive: false });
    await page.locator('main h1').filter({ hasText: 'Looks' }).waitFor();
    await reach(page, () => page.getByRole('link', { name: 'Tonight' }).last().click({ timeout: 2_000 }), tonight, { needsLive: false });

    // Started again: the restart's lines.
    gs = await startGlowstack(undefined, { data: first.data, addr: new URL(first.url).host });
    await live(page, 40_000);
    const nothing = page.getByRole('button', { name: /^Nothing to undo/ });
    await nothing.waitFor({ timeout: 10_000 });
    assert.equal(await nothing.isDisabled(), true);
    await page.getByText("Glowstack restarted. Undo can't take back changes made before that.").waitFor();
    // The look that was put on is still on (the stack survives a restart); the try-on does not.
    await page.getByText('Hearth glow on Porch').waitFor();
    assert.equal(await page.getByRole('link', { name: /^Trying on/ }).count(), 0);
    await page.getByText('Your try-on of Signal amber was lost', { exact: false }).waitFor({ timeout: 10_000 });
  } finally {
    await ctx.close();
    await gs.stop();
    await first.stop();
  }
});
