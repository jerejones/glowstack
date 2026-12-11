// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the app does around the server: when Glowstack stops, every control
// that changes the lights is disabled and the screen says it is
// reconnecting; when it is back, the same page works again. And the app
// works mounted under a path, behind a reverse proxy (/lights/).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { PHONE, busy, chrome, open, playwright, proxy, startGlowstack, waitReady } from './harness.mjs';

const pw = playwright();

describe('around the server', { skip: !pw && 'PLAYWRIGHT is not set' }, () => {
  let browser;
  before(async () => { browser = await chrome(pw); });
  after(() => browser?.close());

  test('a lost server disables the controls, and they work again when it is back', async (t) => {
    const gs = await startGlowstack(undefined, { fakes: true });
    t.after(() => gs.stop());
    busy(gs.url);
    const ctx = await browser.newContext(PHONE);
    t.after(() => ctx.close());
    const { page } = await open(ctx, gs.url + '/look/busy-12');
    const slider = page.getByRole('slider').first();
    assert.equal(await slider.isEnabled(), true);

    // Killed, it keeps what it last saved: wait for the looks to be in state.json.
    const state = join(gs.data, 'state.json');
    const deadline = Date.now() + 10_000;
    while (!(existsSync(state) && readFileSync(state, 'utf8').includes('busy-12'))) {
      if (Date.now() > deadline) assert.fail(`timed out waiting for busy-12 in ${state}`);
      await new Promise((ok) => setTimeout(ok, 50));
    }
    await gs.kill();
    await page.locator('[data-gate][data-live="false"]').first().waitFor();
    await page.getByRole('status').filter({ hasText: /Reconnecting/ }).first().waitFor();
    assert.equal(await slider.isDisabled(), true);

    await gs.start();
    await waitReady(page, { timeout: 30_000 });
    assert.equal(await slider.isEnabled(), true);
    assert.equal(await page.getByRole('status').filter({ hasText: /Reconnecting/ }).count(), 0);
  });

  test('mounted under /lights/ behind a proxy', async (t) => {
    const gs = await startGlowstack();
    t.after(() => gs.stop());
    const px = await proxy(gs.url, '/lights');
    t.after(() => px.close());
    const ctx = await browser.newContext(PHONE);
    t.after(() => ctx.close());
    const { page, errors } = await open(ctx, px.url + '/');
    await page.getByRole('link', { name: /^Looks/ }).first().click();
    await page.waitForURL((u) => u.pathname === '/lights/looks');
    await waitReady(page);
    assert.deepEqual(errors, []);
  });
});
