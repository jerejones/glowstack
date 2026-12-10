// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The smoke check: every route scripts/routes.sh lists, on the large
// fictional site with its standard looks on, at a phone's width and a
// desk's. Each load must come to rest (app/ready.ts) with no console
// error, no uncaught page error, no failed request and nothing wider
// than the window.
//
//   SMOKE_ROUTES=look/*,looks   only these routes (exact, or a prefix ending in *)
//   SMOKE_JOBS=n                pages loaded at once (default: half the threads, 2 to 8)
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { listRoutes } from '../tools/routes.ts';
import { busy, chrome, planAborted, planBlobs, playwright, startGlowstack, watch } from './harness.mjs';
import { loadRoute, parallel, pool, WIDTHS } from './load.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

/** The widths each route is loaded at: the narrowest phone and the widest desk load.mjs names. */
const SMOKE_WIDTHS = [WIDTHS[0], WIDTHS[WIDTHS.length - 1]];

/** chosen keeps the routes spec names ("look/*,looks"), or every route without one. */
export function chosen(routes, spec, mount = '/') {
  if (!spec) return routes;
  const wanted = spec.split(',').map((s) => s.trim()).filter(Boolean).map((s) => mount + s.replace(/^\//, ''));
  return routes.filter((r) => wanted.some((w) => (w.endsWith('*') ? r.startsWith(w.slice(0, -1)) : r === w)));
}

/** overflow runs in the page: the elements wider than the window, by their tag and a little of their text. */
function overflow() {
  const width = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth <= width) return [];
  const out = [];
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.right <= width + 1) continue;
    // Only the outermost: a child of an element already listed adds nothing.
    if (out.some((o) => o.el.contains(el))) continue;
    out.push({ el, what: `<${el.localName}>${el.id ? '#' + el.id : ''} "${(el.textContent ?? '').trim().slice(0, 30)}" ends at ${Math.round(r.right)}` });
  }
  return [`page ${document.documentElement.scrollWidth} px wide in a ${width} px window`, ...out.slice(0, 5).map((o) => o.what)];
}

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

/** check loads one route at one width and returns its problems, each a line. */
async function check(route, w) {
  const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height }, hasTouch: w.touch, isMobile: w.touch });
  try {
    const plans = await planBlobs(ctx);
    const page = await ctx.newPage();
    const seen = watch(page);
    const loaded = await loadRoute(page, gs.url, route);
    const problems = [];
    if (!loaded.rested) problems.push(`never at rest: ${loaded.why ?? '?'}`);
    else problems.push(...(await page.evaluate(overflow)).map((l) => 'overflow: ' + l));
    problems.push(...seen.errors.filter((e) => !planAborted(e, plans)));
    return problems.map((p) => `${route} at ${w.width}: ${p}`);
  } finally {
    await ctx.close();
  }
}

test('chosen keeps the routes a spec names', () => {
  const all = ['/', '/looks', '/look/a', '/look/b', '/device'];
  assert.deepEqual(chosen(all, ''), all);
  assert.deepEqual(chosen(all, 'look/*,device'), ['/look/a', '/look/b', '/device']);
  assert.deepEqual(chosen(all, 'looks'), ['/looks']);
});

test('every route loads clean at a phone and a desk width', { skip, timeout: 10 * 60_000 }, async (t) => {
  const listed = await listRoutes(gs.url);
  assert.ok(listed.length > 10, `routes.sh lists the site's screens: ${listed.length}`);
  const routes = chosen(listed, process.env.SMOKE_ROUTES);
  assert.ok(routes.length, `SMOKE_ROUTES=${process.env.SMOKE_ROUTES} names no route`);
  const jobs = routes.flatMap((r) => SMOKE_WIDTHS.map((w) => () => check(r, w)));
  const found = (await pool(jobs, parallel())).flat();
  t.diagnostic(`smoke: ${routes.length} routes at ${SMOKE_WIDTHS.map((w) => w.width).join(' and ')} px`);
  assert.deepEqual(found, [], '\n' + found.join('\n'));
});
