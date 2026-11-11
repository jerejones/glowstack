// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls kit's first property, for the whole kit (F6 reviews 4 and 5;
// kitwalk.mjs): a scroll never changes a value. A real touch scroll begins
// on every control part in every state an opener on /kit opens (the sheet,
// the question, the menu, the typed-number editors), at 390 px, and a mouse
// wheel turns over every control on /kit and in those states at 1440 px.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { playwright } from './harness.mjs';
import { DESK, PHONE, fingerOf, kitServer, openState, openersOf, parts, walkScrolls, walkWheel, watchKit } from './kitwalk.mjs';

const skip = playwright() ? false : 'PLAYWRIGHT is not set';
let server;
before(async () => {
  if (!skip) server = await kitServer();
});
after(async () => {
  await server?.stop();
});

test('a scroll never changes a value: a touch scroll begun on every control part in every state an opener on /kit opens, at 390 px', { skip }, async () => {
  const { ctx, page } = await server.open(PHONE);
  try {
    const kit = await watchKit(page);
    const finger = await fingerOf(page);
    const problems = [];
    const full = new Set();
    let next = (await parts(page, 'main')).length;
    let states = 0;
    let walked = 0;
    for (const w of await openersOf(page)) {
      const label = await page.locator(`[data-walk="${w}"]`).evaluate((e) => (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 30));
      const { opened, again, close } = await openState(page, page.locator(`[data-walk="${w}"]`), next);
      next += opened.length;
      if (!opened.length) continue;
      states++;
      const locked = await page.evaluate(() => !!document.querySelector('[role=menu], [data-rac][role=dialog]') && !document.querySelector('dialog[open]'));
      walked += await walkScrolls(page, kit, finger, opened, problems, full, again, !locked, `in what "${label}" opens: `);
      await close();
    }
    assert.ok(states >= 4, `the controls of ${states} opened states (the sheet, the question, the menu, the editors)`);
    assert.ok(walked > 20, `${walked} touches`);
    assert.deepEqual(problems, []);
  } finally {
    await ctx.close();
  }
});

test('a scroll never changes a value: a mouse wheel over every control on /kit and in every state an opener opens, at 1440 px', { skip }, async () => {
  const { ctx, page } = await server.open(DESK);
  try {
    const kit = await watchKit(page);
    const problems = [];
    const onPage = await parts(page, 'main');
    let walked = await walkWheel(page, kit, onPage, problems, null);
    let next = onPage.length;
    let states = 0;
    for (const w of await openersOf(page)) {
      const label = await page.locator(`[data-walk="${w}"]`).evaluate((e) => (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 30));
      const { opened, again, close } = await openState(page, page.locator(`[data-walk="${w}"]`), next);
      next += opened.length;
      if (!opened.length) continue;
      states++;
      walked += await walkWheel(page, kit, opened, problems, again, `in what "${label}" opens: `);
      await close();
    }
    assert.ok(states >= 4, `the controls of ${states} opened states`);
    assert.ok(walked > onPage.length, `${walked} turns of the wheel`);
    assert.deepEqual(problems, []);
  } finally {
    await ctx.close();
  }
});
