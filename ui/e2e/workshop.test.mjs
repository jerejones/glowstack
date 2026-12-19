// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Workshop, end to end: Health, every view's overlay, a calibration
// started, nudged, confirmed and stopped, a place renamed and a group made,
// a travel path renamed, a timed look added, switched and removed. Each
// test has its own Glowstack on the large fictional site with fakewled (two
// of its controllers do not answer, so Health has something to say); what
// changed is read back from the API or the reloaded page.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { DESK, PHONE, chrome, open, playwright, startGlowstack, waitReady } from './harness.mjs';

const pw = playwright();

const api = async (url, path) => (await fetch(url + path)).json();

/** until polls fn until it returns something truthy, or fails with what after 10 s. */
async function until(fn, what) {
  for (const end = Date.now() + 10_000; Date.now() < end;) {
    if (await fn()) return;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  assert.fail(`not seen in 10 s: ${what}`);
}

describe('the Workshop', { skip: !pw && 'PLAYWRIGHT is not set' }, () => {
  let browser;
  before(async () => { browser = await chrome(pw); });
  after(() => browser?.close());

  async function session(t, form, path, seed) {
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
    ctx = await browser.newContext(form);
    await seed?.(ctx, gs.url);
    const opened = await open(ctx, gs.url + path);
    errors = opened.errors;
    return { gs, page: opened.page };
  }

  test('Health: the controllers not answering, and the power detail', async (t) => {
    const { page } = await session(t, DESK, '/workshop');
    await page.getByRole('link', { name: /^Tower top is not answering/ }).waitFor();
    await page.getByRole('link', { name: /^Power:/ }).click();
    await page.waitForURL(/\/workshop\/health\/power$/);
    await waitReady(page);
    assert.equal(await page.locator('h1').textContent(), 'Power');
    await page.getByRole('button', { name: /^Tower top\s*Not answering/ }).waitFor();
  });

  test('Views: each view draws its overlay', async (t) => {
    const { page } = await session(t, DESK, '/workshop/views/wiring');
    const views = await page.locator('a[href*="/workshop/views/"]').evaluateAll((as) =>
      [...new Map(as.map((a) => [new URL(a.href).pathname, a.textContent.trim()])).entries()]);
    assert.ok(views.length >= 6, `views: ${views}`);
    const markFor = {
      '/workshop/views/wiring': '[data-controller-at]',
      '/workshop/views/travel': '[data-path-arrow], [data-gap], [data-join]',
      '/workshop/views/stretch': '[data-step]',
      '/workshop/views/measured': '[data-corner]',
      '/workshop/views/places': '[data-zone], [data-place-name]',
      '/workshop/views/power': '[data-mark="output"]',
    };
    for (const [path, name] of views) {
      await page.locator('a[href*="/workshop/views/"]').filter({ hasText: name }).first().click();
      await page.waitForURL((u) => u.pathname === path);
      await waitReady(page);
      await page.locator('h1[data-heading]').filter({ hasText: name }).waitFor();
      const sel = markFor[path];
      assert.ok(sel, `no overlay assertion configured for ${path}`);
      await page.locator(sel).first().waitFor();
    }
  });

  test('Calibrate: start, nudge a light, confirm the corner, stop', async (t) => {
    const { gs, page } = await session(t, PHONE, '/workshop/calibrate');
    await page.getByRole('button', { name: /^Start/ }).click();
    const toward = page.getByRole('button', { name: 'One light toward red' });
    await toward.waitFor();
    const cal = await api(gs.url, '/api/v1/calibration');
    assert.equal(cal.active, true);
    const at = cal.cursors[0].index;
    await toward.click();
    await until(async () => (await api(gs.url, '/api/v1/calibration')).cursors[0].index === at - 1, 'the light one along');
    const node = cal.target.node;
    await page.getByRole('button', { name: 'It’s on the corner' }).click();
    await until(async () => (await api(gs.url, '/api/v1/calibration')).target?.node !== node, 'the next corner');
    await page.getByRole('button', { name: /^Stop calibrating/ }).click();
    await until(async () => !(await api(gs.url, '/api/v1/calibration')).active, 'calibration stopped');
    await page.getByRole('button', { name: /^Start/ }).waitFor();
  });

  test('Places: a place renamed, a group made', async (t) => {
    const { gs, page } = await session(t, DESK, '/workshop/places');
    await page.getByRole('button', { name: 'What to do with Shed eave' }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await page.getByLabel('New name for Shed eave').fill('Lantern eave');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Lantern eave', exact: true }).waitFor();

    await page.getByRole('button', { name: 'New group' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Trial group');
    await page.getByRole('button', { name: 'Add Loft eave to the group' }).click();
    await page.getByRole('button', { name: 'Add Shed ridge to the group' }).click();
    await page.getByRole('button', { name: 'Save group' }).click();
    await until(async () => JSON.stringify(await api(gs.url, '/api/v1/site')).includes('"Trial group"'), 'the group in the site');

    await page.reload();
    await waitReady(page);
    await page.getByRole('button', { name: 'Lantern eave', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Trial group', exact: true }).waitFor();
  });

  test('Travel paths: a path renamed', async (t) => {
    const { page } = await session(t, DESK, '/workshop/travel');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await page.getByLabel('From the cart gate: its new name').fill('Lantern route');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('link', { name: /^Lantern route/ }).waitFor();
    await page.reload();
    await waitReady(page);
    await page.getByRole('link', { name: /^Lantern route/ }).waitFor();
    assert.equal(await page.getByRole('link', { name: /^From the cart gate/ }).count(), 0);
  });

  test('Schedule: enabling after the start offers the next run and leaves the house alone', async (t) => {
    const { gs, page } = await session(t, DESK, '/workshop/schedule', async (ctx, url) => {
      const entry = (await api(url, '/api/v1/schedule')).find((e) => e.id === 't3');
      // Start well inside the past in the fictional site's zone, even on a clock change.
      const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit' }));
      const at = hour >= 6 && hour < 18 ? '00:00' : '12:00';
      await ctx.request.put(url + '/api/v1/schedule/t3', {
        data: { ...entry, start: { at }, end: { for: '20 h' }, on: false }, failOnStatusCode: true,
      });
    });
    const row = page.locator('[data-timed=t3]');
    await row.getByText('Disabled').waitFor();
    await row.getByRole('switch').click();
    const status = row.locator('[data-status][data-at]', { hasText: 'Upcoming' });
    const next = Date.parse(await status.getAttribute('data-at'));
    const entry = (await api(gs.url, '/api/v1/schedule')).find((e) => e.id === 't3');
    assert.equal(entry.on, true);
    const hours = (next - Date.parse(entry.armed)) / 3600000;
    assert.ok(hours >= 4 && hours <= 20, 'armed now, next start about 6 to 18 hours away');
    assert.deepEqual((await api(gs.url, '/api/v1/layers')).layers, []);
  });

  test('Schedule: a running look with future starts off and a missed look with its reason', async (t) => {
    const { page } = await session(t, DESK, '/workshop/schedule', async (ctx) => {
      await ctx.routeWebSocket('**/api/v1/ws', (ws) => {
        ws.connectToServer().onMessage((message) => {
          if (typeof message !== 'string') return ws.send(message);
          const topic = JSON.parse(message);
          if (topic.type !== 'schedule') return ws.send(message);
          const { entries, night } = topic.data;
          entries.find((e) => e.id === 't3').on = true;
          delete night.notes.t3;
          const run = { date: night.date, start: night.from, end: night.to, runs: true };
          night.runs = [
            { ...run, timed: 't1', status: 'on', look: 'live-hearth' },
            { ...run, timed: 't3', status: 'missed', why: 'The look was unavailable.' },
          ];
          ws.send(JSON.stringify(topic));
        });
      });
    });
    const running = page.locator('[data-timed=t1]');
    await running.getByText('Running', { exact: true }).waitFor();
    assert.equal(await running.getByRole('switch').getAttribute('aria-checked'), 'false');
    await page.locator('[data-timed=t3]').getByText('Missed', { exact: true }).click();
    await page.getByText('The look was unavailable.').waitFor();
  });

  test('Schedule: a timed look added, switched off, removed', async (t) => {
    const { page } = await session(t, DESK, '/workshop/schedule');
    const switches = page.getByRole('switch', { name: /^Mint lagoon on Everything/ });
    assert.equal(await switches.count(), 0);
    await page.getByRole('button', { name: 'Add a timed look' }).click();
    await page.locator('form select').first().selectOption({ label: 'Mint lagoon' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const sw = switches.first();
    await sw.waitFor();
    assert.equal(await sw.getAttribute('aria-checked'), 'true');
    await sw.click();
    await until(async () => (await sw.getAttribute('aria-checked')) === 'false', 'switched off');
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await until(async () => (await switches.count()) === 0, 'the timed look removed');
    await page.reload();
    await waitReady(page);
    assert.equal(await switches.count(), 0);
  });
});
