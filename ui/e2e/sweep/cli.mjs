// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep against a running instance, for the inner loop: a slice's own
// routes on scripts/dev.sh --built --busy, in seconds. scripts/check.sh
// runs the full sweep through sweep.test.mjs instead.
//
//   PLAYWRIGHT=… node ui/e2e/sweep/cli.mjs URL [--routes PATHS] [--mount /v2/] [--out FILE]
//
//   URL       the server, on loopback (http://127.0.0.1:PORT)
//   --routes  a comma list of paths from scripts/routes.sh, each exact or
//             ending in * for a prefix, with or without the mount
//             (look/*,looks); default every route
//   --out     also write FILE.md and FILE.json
//
// It prints the report and exits 1 when there is a finding.

import { writeFileSync } from 'node:fs';
import { listRoutes, sources } from '../../tools/routes.ts';
import { chrome, playwright } from '../harness.mjs';
import { appExpect } from './app.mjs';
import { NO_BOOT, filterRoutes, markdown, report, sweep } from './sweep.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? fallback : args[i + 1];
};
const url = String(args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) ?? '').replace(/\/$/, '');
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) {
  console.error('usage: node ui/e2e/sweep/cli.mjs http://127.0.0.1:PORT [--routes PATHS] [--mount /v2/] [--out FILE]');
  process.exit(2);
}
const pw = playwright();
if (!pw) {
  console.error('sweep: set PLAYWRIGHT to the Playwright package (see scripts/check.sh)');
  process.exit(2);
}
const mount = opt('mount', '/v2/');
let routes;
try {
  routes = filterRoutes(await listRoutes(url, mount), opt('routes', process.env.SWEEP_ROUTES), mount);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(2);
}
const browser = await chrome(pw);
try {
  const site = await (await fetch(url + '/api/ui/v1/site')).json();
  const result = await sweep(browser, url, routes, { boots: NO_BOOT, expect: appExpect(site, mount, (await sources(url)).looks) }); // sweep.mjs, BOOT: why none
  console.log(report(result));
  const out = opt('out');
  if (out) {
    writeFileSync(out + '.md', markdown(result));
    writeFileSync(out + '.json', JSON.stringify(result, null, 2));
  }
  process.exitCode = report(result).includes('No findings.') ? 0 : 1;
} finally {
  await browser.close();
}
