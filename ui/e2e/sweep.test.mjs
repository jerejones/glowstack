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
//
//   SWEEP_ROUTES=look/*,looks   only these routes (scripts/routes.sh's paths,
//                               exact or a prefix ending in *), for the inner loop
//   SWEEP_OUT=path/sweep        also write path/sweep.md and .json
//   SWEEP_JOBS=n                pages measured at once (default: half the threads, 2 to 8)
//
// It runs on Chromium only; scripts/check.sh's last line says WebKit was
// not run when Playwright has none.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { listRoutes } from '../tools/routes.ts';
import { busy, chrome, playwright, startGlowstack } from './harness.mjs';
import { filterRoutes, findings, markdown, report, sweep } from './sweep/sweep.mjs';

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

test('every route passes the sweep at every width and setting', { skip, timeout: 15 * 60_000 }, async () => {
  const routes = filterRoutes(await listRoutes(gs.url), process.env.SWEEP_ROUTES);
  const result = await sweep(browser, gs.url, routes);
  if (process.env.SWEEP_OUT) {
    writeFileSync(process.env.SWEEP_OUT + '.md', markdown(result));
    writeFileSync(process.env.SWEEP_OUT + '.json', JSON.stringify(result, null, 2));
  }
  assert.ok(result.loads.some((l) => l.screens.length), 'the sweep measured no screen');
  const text = report(result);
  console.log(text);
  assert.equal(findings(result).length, 0, '\n' + text);
});
