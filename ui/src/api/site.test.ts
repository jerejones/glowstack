// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The site document and the renderer's files (site.ts), with the server
// played by the test: which request answers which caller, across a
// reload (a new generation) and a restart (a new boot, generations from 0
// again). What house.test.mjs's walk saw as a late answer drawn on the
// wrong generation, the rule here; the walk keeps one reload and one
// restart for the picture's wiring.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { Site } from './types.gen.ts';

(globalThis as Record<string, unknown>).document = { baseURI: 'http://h/v2/', querySelector: () => null };

/** Each request the page makes, answered when the test says. */
const asked: { url: string; answer: (status: number, body?: unknown) => void }[] = [];
(globalThis as Record<string, unknown>).fetch = (url: string) =>
  new Promise((ok) => {
    asked.push({
      url: String(url).replace(/^.*\/api\/ui\/v1\//, ''),
      answer: (status, body) => ok({ status, ok: status >= 200 && status < 300, json: async () => body, arrayBuffer: async () => body }),
    });
  });

const { GenChanged, loadGeometry, loadSite, forgetSite, onSiteStatus, retrySite, siteStatus, SITE_BOUND_MS } = await import('./site.ts');

/** refused waits for p to fail, and checks how: an error class, or words in its message. */
async function refused(p: Promise<unknown>, how: (new (...a: never[]) => Error) | RegExp, msg = '') {
  const err = await p.then(() => null, (e: unknown) => e);
  assert.ok(err instanceof Error, `${msg}: it failed`);
  if (how instanceof RegExp) assert.match(err.message, how, msg);
  else assert.ok(err instanceof how, `${msg}: ${err.name}`);
}
const tick = () => new Promise<void>((ok) => setImmediate(ok));
const site = (gen: number, geometry = 'g1') => ({ gen, geometry_version: geometry, scene: { kind: 'none' } }) as unknown as Site;
const last = () => asked.at(-1)!;

test('the site document: one request per generation and boot, shared while it is on its way; another generation or boot asks again, and an old answer never answers it', async () => {
  const a = loadSite(0, 'B1');
  assert.equal(asked.length, 1);
  assert.equal(last().url, 'site?gen=0');
  assert.equal(loadSite(0, 'B1'), a, 'the same generation and boot: the same request');
  assert.equal(loadSite(), a, 'a caller naming neither takes the newest');
  // a reload: generation 1, while the first is still on its way
  const b = loadSite(1, 'B1');
  assert.notEqual(b, a);
  assert.equal(asked.length, 2);
  assert.equal(last().url, 'site?gen=1');
  // a restart: generation 0 again, a new boot; the first request (gen 0, boot B1) does not answer it
  const c = loadSite(0, 'B2');
  assert.notEqual(c, a);
  assert.equal(asked.length, 3);
  asked[0]!.answer(200, site(0));
  asked[2]!.answer(200, site(0));
  asked[1]!.answer(409);
  assert.equal((await a).gen, 0);
  await refused(b, GenChanged, 'a 409 is a reload past the generation asked for');
  assert.equal(await c, await loadSite(0, 'B2'), 'answered, it is shared');
  assert.equal(asked.length, 3);
});

test('a restart with no reload between: the same generation 0, another boot, asks again', async () => {
  const a = loadSite(0, 'B4');
  const n = asked.length;
  const b = loadSite(0, 'B5');
  assert.notEqual(b, a, 'another boot at the same generation: another request');
  assert.equal(asked.length, n + 1);
  asked[n - 1]!.answer(200, site(0));
  last().answer(200, { ...site(0), version: 'after the restart' });
  assert.equal(((await b) as unknown as { version: string }).version, 'after the restart', 'the old boot\'s answer does not answer it');
  await a;
});

test('a site request that failed is forgotten: the next caller asks again', async () => {
  const a = loadSite(5, 'B3');
  const n = asked.length;
  last().answer(503);
  await refused(a, /503/);
  const b = loadSite(5, 'B3');
  assert.equal(asked.length, n + 1, 'asked again');
  last().answer(200, site(5));
  assert.equal((await b).gen, 5);
});

test('the light table: kept by its version; the same version at another generation shares the request, and if the server refused that one as reloaded past, asks again at its own', async () => {
  const one = loadGeometry(site(1, 'v1'));
  assert.equal(last().url, 'geometry?gen=1');
  const n = asked.length;
  assert.equal(loadGeometry(site(1, 'v1')), one, 'the same generation: the same request');
  // a reload that moved nothing: version v1 at generation 2, while gen 1's request is on its way
  const two = loadGeometry(site(2, 'v1'));
  assert.equal(asked.length, n, 'it waits on the request already made');
  asked[n - 1]!.answer(409); // the server had reloaded past generation 1
  await refused(one, GenChanged);
  await tick();
  assert.equal(asked.length, n + 1, 'the caller at generation 2 asks again');
  assert.equal(last().url, 'geometry?gen=2');
  last().answer(200, 'bytes at 2');
  assert.equal(await two, 'bytes at 2');
  // the same version at a newer generation, the request answered: kept, nothing fetched
  assert.equal(await loadGeometry(site(3, 'v1')), 'bytes at 2');
  assert.equal(asked.length, n + 1);
});

test('the light table: a failure other than a reload is the caller\'s, and forgotten; only the newest version is kept', async () => {
  const a = loadGeometry(site(4, 'v2'));
  const n = asked.length;
  const b = loadGeometry(site(5, 'v2'));
  last().answer(500);
  await refused(a, /500/);
  await refused(b, /500/, 'not a reload: no asking again for it');
  const c = loadGeometry(site(5, 'v2'));
  assert.equal(asked.length, n + 1, 'forgotten: asked again');
  last().answer(200, 'v2 bytes');
  assert.equal(await c, 'v2 bytes');
  loadGeometry(site(6, 'v3'));
  last().answer(200, 'v3 bytes');
  const m = asked.length;
  void loadGeometry(site(6, 'v2'));
  assert.equal(asked.length, m + 1, 'v2 was dropped when v3 came: asked again');
  last().answer(200, 'v2 again');
});

test("every screen's status (HS review 1, M1, M2): failed; Try again once, not again while it is on its way; the bound; and a replaced request's late answer never taken", async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  forgetSite();
  const phases: string[] = [];
  const off = onSiteStatus(() => phases.push(siteStatus().phase));
  const a = loadSite(70, 'B70');
  assert.equal(siteStatus().phase, 'loading');
  last().answer(500);
  await refused(a, /500/, 'a failure');
  assert.equal(siteStatus().phase, 'failed');
  assert.match(siteStatus().failed ?? '', /500/);
  const n = asked.length;
  retrySite();
  assert.equal(asked.length, n + 1, 'Try again asks again');
  assert.equal(last().url, 'site?gen=70', 'for what was asked for');
  assert.deepEqual([siteStatus().phase, siteStatus().retrying], ['loading', true]);
  retrySite();
  assert.equal(asked.length, n + 1, 'a Try again on its way is not asked again');
  mock.timers.tick(SITE_BOUND_MS);
  assert.deepEqual([siteStatus().phase, siteStatus().retrying], ['slow', false], 'its bound reached: slow, and Try again can be pressed');
  const replaced = asked[n]!;
  retrySite();
  assert.equal(asked.length, n + 2);
  last().answer(200, site(70, 'newer'));
  await tick();
  assert.deepEqual([siteStatus().phase, siteStatus().site?.geometry_version], ['ready', 'newer']);
  replaced.answer(200, site(70, 'replaced'));
  await tick();
  assert.equal(siteStatus().site?.geometry_version, 'newer', "the replaced request's late answer is not taken");
  mock.timers.tick(SITE_BOUND_MS);
  assert.equal(siteStatus().phase, 'ready', 'an answered request is never slow');
  assert.deepEqual(phases, ['loading', 'failed', 'loading', 'slow', 'loading', 'ready']);
  off();
  mock.timers.reset();
});

test('a slow request still answered is taken: the bound offers Try again, and ends nothing', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  forgetSite();
  const a = loadSite(71, 'B71');
  mock.timers.tick(SITE_BOUND_MS);
  assert.equal(siteStatus().phase, 'slow');
  last().answer(200, site(71, 'late'));
  await a;
  assert.deepEqual([siteStatus().phase, siteStatus().site?.geometry_version], ['ready', 'late']);
  mock.timers.reset();
});

test('a 409 keeps the bound (HS review 2, R2-M1): a first load and a Try again each answered 409, the newer generation never told: slow at the bound, Try again accepted again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  forgetSite();
  const a = loadSite(80, 'B80');
  last().answer(409);
  await refused(a, GenChanged, 'the first load: a 409');
  assert.equal(siteStatus().phase, 'loading', 'a 409 is no failure: waiting for the newer generation');
  mock.timers.tick(SITE_BOUND_MS);
  assert.deepEqual([siteStatus().phase, siteStatus().retrying], ['slow', false], 'the newer generation never told: slow at the bound');
  const n = asked.length;
  retrySite();
  assert.equal(asked.length, n + 1, 'Try again is accepted');
  assert.deepEqual([siteStatus().phase, siteStatus().retrying], ['loading', true]);
  const b = last();
  b.answer(409);
  await tick();
  retrySite();
  assert.equal(asked.length, n + 1, 'its 409 leaves it trying: a second press asks nothing before the bound');
  assert.deepEqual([siteStatus().phase, siteStatus().retrying], ['loading', true]);
  mock.timers.tick(SITE_BOUND_MS);
  assert.deepEqual([siteStatus().phase, siteStatus().retrying], ['slow', false], "the retry's 409: slow at its bound, never trying for ever");
  retrySite();
  assert.equal(asked.length, n + 2, 'Try again accepted again');
  // The newer generation told at last: its request answers, and the screens have it.
  loadSite(81, 'B80');
  last().answer(200, site(81, 'g81'));
  await tick();
  assert.deepEqual([siteStatus().phase, siteStatus().site?.gen], ['ready', 81]);
  asked.at(-2)!.answer(409);
  await tick();
  mock.timers.tick(SITE_BOUND_MS);
  assert.equal(siteStatus().phase, 'ready', "a replaced request's 409 and its bound change nothing");
  mock.timers.reset();
});

test('a body that is not a site document is a failure, never ready without one (HS review 2, R2-N2)', async () => {
  forgetSite();
  const a = loadSite(90, 'B90');
  last().answer(200, null);
  await refused(a, /not a site document/, 'a 200 with null');
  assert.equal(siteStatus().phase, 'failed');
  assert.match(siteStatus().failed ?? '', /not a site document/);
});
