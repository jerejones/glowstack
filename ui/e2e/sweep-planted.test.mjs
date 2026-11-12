// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep finds what it says it finds, exactly where it says (slice
// F4c; the table is ui/e2e/sweep/plants.mjs). Each row's HTML is put alone
// on a clean page; the sweep must report each of the row's checks at
// exactly the widths and settings the row lists, and nothing else, so a
// check that stops looking in one setting, one width or the loads made
// under settings from the start fails here. Rows with no checks must
// report nothing anywhere. The pages are static and served from here, so
// this needs no Glowstack.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { chrome, playwright, ROOT } from './harness.mjs';
import { CLEAN, PLANTS, STYLE, plantExpect } from './sweep/plants.mjs';
import { findings, sweep } from './sweep/sweep.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

const page = (plant) => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Planted</title>
<style>${STYLE}</style><body${plant.ungated ? '' : ' data-gate data-live="true"'}>${plant.bare ? plant.html : `<main id="top">${CLEAN}${plant.html ?? ''}</main>`}`;

// PLANTS_ONLY=a,b runs those rows alone: for proving that a change to the
// sweep turns a row red, in seconds. scripts/check.sh runs them all.
const ONLY = process.env.PLANTS_ONLY ? process.env.PLANTS_ONLY.split(',') : null;
const RUN = Object.entries(PLANTS).filter(([n]) => !ONLY || ONLY.includes(n));

let server, base, browser;
before(async () => {
  if (skip) return;
  server = http.createServer((req, res) => {
    if (req.url.startsWith('/fonts/')) {
      res.writeHead(200, { 'content-type': 'font/woff2' });
      res.end(readFileSync(join(ROOT, 'ui/third_party/fonts', req.url.slice('/fonts/'.length))));
      return;
    }
    if (req.url === '/favicon.ico') { res.writeHead(204).end(); return; }
    const plant = PLANTS[req.url.slice(1)];
    if (!plant) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(page(plant));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await new Promise((ok) => (server ? server.close(ok) : ok()));
});

let rows;
async function swept() {
  // eight at once, two to a browser, as the sweep holds them
  rows ??= findings(await sweep(browser, base, RUN.map(([n]) => '/' + n), { expect: plantExpect(PLANTS) }));
  return rows;
}

/** found maps each check reported on a route to the sorted labels it was seen at. */
function found(route, all) {
  const out = {};
  for (const r of all.filter((x) => x.route === route)) out[r.check] = [...new Set([...(out[r.check] ?? []), ...r.at])].sort();
  return out;
}

for (const [name, plant] of RUN) {
  const checks = Object.keys(plant.expect);
  test(checks.length ? `${name}: ${checks.join(' and ')}, at exactly the listed screens, and nothing else` : `${name}: nothing, anywhere`, { skip }, async () => {
    const want = Object.fromEntries(Object.entries(plant.expect).map(([c, at]) => [c, [...at].sort()]));
    assert.deepEqual(found('/' + name, await swept()), want);
  });
}

test('the faded text is judged at the contrast it ends up with', { skip: skip || (ONLY ? !ONLY.includes('faded') : false) }, async () => {
  const row = (await swept()).find((r) => r.route === '/faded');
  assert.match(row.detail, /at opacity 0\.4, ends at [\d.]+ to 1 \(#\w+ on #101010\), needs 4\.5/);
});

test('contrast over a canvas is read from its pixels, not from the box around it', { skip: skip || (ONLY ? !ONLY.includes('canvas') : false) }, async () => {
  const row = (await swept()).find((r) => r.route === '/canvas');
  assert.match(row.detail, /1\.13 to 1 at its worst pixel, needs 4\.5 \(#f0f0f0 on #ffffff/);
});

test('in a paragraph with a word on its own background, only the paragraph\'s own words are judged against the paragraph', { skip: skip || (ONLY ? !ONLY.includes('inline') : false) }, async () => {
  const found = (await swept()).filter((r) => r.route === '/inline');
  assert.deepEqual(found.map((r) => r.detail.split(' ')[0]), ['`p`'], JSON.stringify(found));
  assert.match(found[0].detail, /2\.3\d to 1 at its worst pixel, needs 4\.5 \(#aaaaaa on #ffffff/);
});
