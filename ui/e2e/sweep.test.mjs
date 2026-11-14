// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep (plan 3.5; section 1, rule 4): every route scripts/routes.sh
// lists, on the large fictional site with its twelve standard looks on,
// at 390, 768, 1024 and 1440 px, at 100% and 130% text, with and without
// reduced motion, and at the edges near those widths (320, 899, 900,
// 1279, 1280, 1920), through measure.js's checks and the sweep's own
// (ui/e2e/sweep/inspect.mjs). Any finding fails it, and the failure is the
// report: each finding once, with the widths and settings it was seen at.
// And from what each load requested and first drew: three.js on the show editor's page only in the house's
// chunk, for its two pictures at a desk, and none at a phone's width; and the phone's
// one navigation named Tabs on Tonight at each phone width it loads.
//
//   SWEEP_ROUTES=look/*,looks   only these routes (scripts/routes.sh's paths,
//                               exact or a prefix ending in *), for the inner loop
//   SWEEP_OUT=path/sweep        also write path/sweep.md and .json
//   SWEEP_JOBS=n                pages measured at once (default: half the threads, 2 to 8 a server)
//
// It runs on Chromium only; scripts/check.sh's last line says WebKit was
// not run when Playwright has none. One server, so at most eight pages at
// once (MAX_PAGES), two to a browser (PAGES_PER_BROWSER; C2.6, C3.1): every
// browser is a GPU process and a share of the driver's memory, and a step
// with dozens of them alive at once froze the desktop of the machine it ran
// on.
//
// The second pass, on a dark house, is sweep-dark.test.mjs.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { listRoutes, sources } from '../tools/routes.ts';
import { busy, chrome, playwright, startGlowstack } from './harness.mjs';
import { appExpect } from './sweep/app.mjs';
import { named, threeHome } from '../tools/chunks.ts';
import { NO_BOOT, filterRoutes, findings, markdown, report, sweep } from './sweep/sweep.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

const SERVERS = 1;
let gs, all = [], browser;
before(async () => {
  if (skip) return;
  all = await Promise.all(Array.from({ length: SERVERS }, () => startGlowstack()));
  for (const s of all) busy(s.url);
  gs = all[0];
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await Promise.all(all.map((s) => s.stop()));
});

test('every route passes the sweep at every width and setting', { skip, timeout: 15 * 60_000 }, async (t) => {
  // The lister reads this server's documents as they are: the look on with the longest name, and the owner tools hidden.
  const listed = await listRoutes(gs.url);
  for (const r of ['/v2/look/busy-01', '/v2/?tools=off', '/v2/device?tools=off']) assert.ok(listed.includes(r), `routes.sh lists ${r}`);
  const routes = filterRoutes(listed, process.env.SWEEP_ROUTES);
  for (const s of all) assert.deepEqual(filterRoutes(await listRoutes(s.url), process.env.SWEEP_ROUTES), routes, 'every server shows the same site');
  const site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
  const result = await sweep(browser, all.map((s) => s.url), routes, { boots: NO_BOOT, expect: appExpect(site, '/v2/', (await sources(gs.url)).looks) }); // sweep.mjs, BOOT: why none
  if (process.env.SWEEP_OUT) {
    writeFileSync(process.env.SWEEP_OUT + '.md', markdown(result));
    writeFileSync(process.env.SWEEP_OUT + '.json', JSON.stringify(result, null, 2));
  }
  assert.ok(result.loads.some((l) => l.screens.length), 'the sweep measured no screen');
  // For the runner (run.mjs, account): the routes the server listed, those chosen and those measured.
  const measured = [...new Set(result.loads.filter((l) => l.screens.length).map((l) => l.route))];
  t.diagnostic('glowstack: sweep ' + JSON.stringify({ listed, routes, measured }));
  const text = report(result);
  console.log(text);
  assert.equal(findings(result).length, 0, '\n' + text);
  // three.js comes only with the house (the deleted shells case). The show editor draws two houses at a desk
  // (WP20, T1: both pictures draw the show's rehearsal), so there its page requests the house's chunk and no
  // other script the build's inventory places three.js in; below a desk's width it draws no picture and
  // requests none. The inventory is tools/chunks.ts's,
  // run in every check: it reads every script the build emitted, at any depth and with any script extension,
  // fails on one it cannot classify, and holds that a script bearing three.js (the deleted case's markers) is
  // at threeHome and nowhere else (review 10, finding 3). Here each requested script's path from the mount
  // is put to threeHome; no body is read, so what this reads is what the route's record holds (review 9,
  // finding 7). Each load's scripts are its own (measureLoad). At a desk the editor's own chunk must be among
  // them: the record is of the editor.
  const editor = result.loads.filter((l) => /^\/v2\/shows\/[^/?]+$/.test(l.route));
  if (routes.some((r) => /^\/v2\/shows\//.test(r))) assert.ok(editor.length, 'the sweep loaded the show editor');
  const fromMount = (path) => path.split('?')[0].replace(/^\/v2\//, '');
  const three = [];
  for (const l of editor) {
    if (l.width >= 900 && !l.scripts.some((s) => named(fromMount(s).split('/').pop(), 'ShowEditor'))) three.push(`${l.route} at ${l.width} px: no ShowEditor chunk among ${l.scripts.length} scripts`);
    const homes = l.scripts.filter((s) => threeHome(fromMount(s)));
    if (l.width < 900) for (const s of homes) three.push(`${l.route} at ${l.width} px: ${s}, where the build's inventory places three.js, with no picture drawn`);
    if (l.width >= 900 && !homes.length) three.push(`${l.route} at ${l.width} px: no house chunk among ${l.scripts.length} scripts, with two pictures to draw`);
  }
  assert.deepEqual(three, [], 'three.js on the show editor\'s page only in the house\'s chunk, and only at a desk');
  // The phone's one navigation landmark named Tabs, on Tonight as each fresh load at a phone's width first drew
  // it (the deleted shells case loaded at each width; review 9, finding 1). The sweep loads at 390 and 768; 320
  // and 899 are its edges, reached by resizing a load, so a fresh mount there is not read (the ledger says so).
  const tonight = result.loads.filter((l) => l.route === '/v2/' && l.width < 900 && !l.boot);
  if (routes.includes('/v2/')) assert.deepEqual(tonight.map((l) => l.width).sort((a, b) => a - b), [390, 768], 'Tonight loaded fresh at 390 and 768');
  for (const l of tonight) assert.deepEqual([l.landmarks?.navigation, l.landmarks?.['navigation:Tabs']], [1, 1], `Tonight loaded at ${l.width} px: [navigation landmarks, named Tabs] by Playwright's role and name, not one and one`);
});
