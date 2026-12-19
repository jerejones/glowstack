// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The show editor, at a desk and on a phone: a new show made from Looks,
// a look added as a cue, a cue's length changed, saved; what was saved is
// read back from the API. Each test has its own Glowstack on the large
// fictional site, with no output.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { parseFrame } from '../src/api/frames.ts';
import { DESK, PHONE, chrome, open, playwright, startGlowstack, waitReady } from './harness.mjs';

const pw = playwright();
const SHOW = 'night-market-act-1';

const show = async (url, id) => (await (await fetch(`${url}/api/v1/shows`)).json()).find((s) => s.id === id);

describe('the show editor', { skip: !pw && 'PLAYWRIGHT is not set' }, () => {
  let browser;
  before(async () => { browser = await chrome(pw); });
  after(() => browser?.close());

  async function session(t, form, path) {
    const gs = await startGlowstack();
    let ctx;
    let errors = [];
    // The page closes before the server stops, or its reconnecting would count as an error.
    t.after(async () => {
      const seen = [...errors];
      await ctx?.close();
      await gs.stop();
      assert.deepEqual(seen, [], 'no console or page errors');
    });
    ctx = await browser.newContext(form);
    const opened = await open(ctx, gs.url + path);
    errors = opened.errors;
    return { gs, page: opened.page };
  }

  /** addLook adds the first look in the Looks panel as a cue, by its key (as a keyboard or a tap in a narrow panel would). */
  async function addLook(page) {
    const cues = page.locator('[data-show-part=cue]');
    const n = await cues.count();
    await page.locator('[data-panel=looks] [data-look]').first().locator('button, [role=button]').first().press('Enter');
    for (const end = Date.now() + 10_000; (await cues.count()) !== n + 1;) {
      assert.ok(Date.now() < end, `a cue added to the ${n}`);
      await new Promise((ok) => setTimeout(ok, 50));
    }
  }

  /** changeLength sets the first cue's length in the show panel and saves the show, whose name the Save button says. */
  async function changeLength(page, gs, name) {
    await page.locator('[data-show-part=cue]').first().click();
    const lasts = page.locator('[data-panel=show]').getByRole('textbox', { name: 'Lasts', exact: true });
    await lasts.fill('0:20');
    await lasts.press('Enter');
    await page.keyboard.press('Escape');
    await page.locator('[data-save] button', { hasText: `Save ${name}` }).click();
    for (const end = Date.now() + 10_000; (await show(gs.url, SHOW)).cues[0].for !== '20s';) {
      assert.ok(Date.now() < end, 'the first cue saved as 20s');
      await new Promise((ok) => setTimeout(ok, 50));
    }
  }

  test('desk: a new show from Looks, with a cue, saved under its name', async (t) => {
    const { gs, page } = await session(t, DESK, '/looks');
    await page.getByRole('button', { name: 'New show', exact: true }).click();
    await page.waitForURL(/\/shows\/(%3A|:)new$/);
    await waitReady(page);
    await addLook(page);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.keyboard.press('Escape');
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('Lantern trial');
    await name.press('Tab');
    await page.locator('[data-save] button', { hasText: 'Save Lantern trial' }).click();
    // Saved, the editor moves to the show's own address.
    await page.waitForURL(/\/shows\/lantern-trial$/);
    const saved = await show(gs.url, 'lantern-trial');
    assert.equal(saved?.name, 'Lantern trial');
    assert.equal(saved.cues.length, 1);
  });

  test('desk: an open show, a cue made longer, saved', async (t) => {
    const { gs, page } = await session(t, DESK, `/shows/${SHOW}`);
    await changeLength(page, gs, 'Night market, act 1: Lanterns up');
  });

  test('desk: rehearsal loops from the last cue to the first without changing the saved show', async (t) => {
    const { gs, page } = await session(t, DESK, '/looks');
    await page.request.put(gs.url + '/api/v1/shows/two-colors', {
      data: { length: '4s', loop: false, cues: [
        { name: 'red', effect: 'solid', for: '2s', params: { color: '#ff0000' } },
        { name: 'blue', effect: 'solid', at: '2s', for: '2s', params: { color: '#0000ff' } },
      ] }, failOnStatusCode: true,
    });
    const socket = page.waitForEvent('websocket');
    await page.goto(gs.url + '/shows/two-colors');
    await waitReady(page);
    const ws = await socket;
    const color = (channel) => ws.waitForEvent('framereceived', {
      timeout: 10000,
      predicate: ({ payload }) => {
        if (typeof payload === 'string') return false;
        const frame = parseFrame(Uint8Array.from(payload).buffer);
        return frame?.own && !frame.paused && frame.rgb[channel] > 0 && frame.rgb[2 - channel] === 0;
      },
    });
    await page.getByRole('button', { name: 'Rehearsal loops: off' }).click();
    await page.getByRole('button', { name: 'Rehearsal loops: on' }).waitFor();
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await color(2); // Blue, in the second half.
    await color(0); // Red again, with the playhead back in the first half.
    await page.waitForFunction(() => Number(document.querySelector('[data-playhead]')?.ariaValueNow ?? NaN) < 2, null, { timeout: 2000 });
    assert.equal((await show(gs.url, 'two-colors')).loop ?? false, false);
  });

  test('phone: an open show, a look added from the Looks tab, a cue made longer, saved', async (t) => {
    const { gs, page } = await session(t, PHONE, `/shows/${SHOW}`);
    const before = (await show(gs.url, SHOW)).cues.length;
    await page.getByRole('button', { name: 'Looks', exact: true }).click();
    await addLook(page);
    await changeLength(page, gs, 'Night market, act 1: Lanterns up');
    assert.equal((await show(gs.url, SHOW)).cues.length, before + 1);
  });
});
