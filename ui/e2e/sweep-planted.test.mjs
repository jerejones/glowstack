// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep finds what it says it finds (slice F4c's acceptance): a clean
// page reports nothing at any width or setting, including text and
// controls exactly at the thresholds; and each page with one planted
// defect reports that defect, under its own check and no other. The pages
// are static and served from here, so this needs no Glowstack.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { chrome, playwright, ROOT } from './harness.mjs';
import { findings, sweep } from './sweep/sweep.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

// Light text on a dark page, a 48 px named button with a ring: nothing to
// report. The 12 px line, the 44 px link (the phone's least) and the gray
// at 4.56 to 1 sit on the thresholds and must pass.
const CLEAN = `
  <h1>A clean page</h1>
  <p>Words that are easy to read.</p>
  <p style="font-size: 12px">Twelve pixels is allowed.</p>
  <p style="color: #7c7c7c">Gray at 4.56 to 1 is allowed.</p>
  <p style="background: linear-gradient(#000, #222)">Light words on a dark gradient are allowed.</p>
  <a class="c" href="#top">Top</a>
  <button class="c">Go</button>`;

const STYLE = `
  body { margin: 0; padding: 16px; background: #101010; color: #f0f0f0; font: 16px/1.4 sans-serif; }
  .c { display: inline-block; min-width: 44px; min-height: 44px; background: #333; color: #fff; border: 0; }
  .c:focus-visible { outline: 3px solid #fc6; }
  @font-face { font-family: Rest; src: url(/fonts/Inter-Regular-rest.woff2); }`;

// Each plant alone on the clean page, and the one check it must trip.
const PLANTS = {
  sideways: ['sideways', '<div style="width: 2100px">A row wider than any window.</div>'],
  // On a touch browser measure.js misses this: the layout viewport widens to it.
  narrow: ['sideways', '<div style="width: 1000px">A row wider than a phone or a tablet.</div>'],
  clipped: ['clipped', '<p style="width: 60px; overflow: hidden; white-space: nowrap">A sentence that does not fit</p>'],
  contrast: ['contrast', '<p style="color: #7b7b7b">Gray at 4.496 to 1, just under</p>'],
  alpha: ['contrast', '<p style="color: rgb(240 240 240 / 0.3)">Words in a color with alpha</p>'],
  runtime: ['contrast', '<p id="late">Words dimmed by a script</p><script>setTimeout(() => { document.getElementById("late").style.color = "#444"; }, 50)</script>'],
  behind: ['behind', '<p style="background: linear-gradient(90deg, #101010, #b0b0b0)">Light words over a gradient that turns light</p>'],
  small: ['smallText', '<p style="font-size: 11.9px">Just under twelve pixels</p>'],
  target: ['targets', '<button class="c" style="min-width: 0; min-height: 0; width: 20px; height: 20px">x</button>'],
  unnamed: ['unnamed', '<button class="c"><svg width="20" height="20"><circle cx="10" cy="10" r="8" fill="currentColor"/></svg></button>'],
  ring: ['noFocusRing', '<a class="c" href="#x" style="outline: none">No ring</a>'],
  overlap: ['overlap', '<div><p style="margin: 0">First words here</p><p style="margin: -1.2em 0 0">Second words here</p></div>'],
  faded: ['faded', '<div style="opacity: 0.4"><p>Words under an opacity</p></div>'],
  filtered: ['filtered', '<div style="filter: brightness(0.6)"><p>Words under a filter</p></div>'],
  scaled: ['scaled', '<div style="transform: scale(0.8); transform-origin: 0 0"><p>Words drawn smaller</p></div>'],
  zoomed: ['scaled', '<div style="zoom: 0.8"><p>Words zoomed out</p></div>'],
  rest: ['restFonts', '<p style="font-family: Rest">Ж</p>'],
  error: ['errors', '<script>console.error("planted")</script>'],
};

const page = (body) => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Planted</title>
<style>${STYLE}</style><main id="top">${CLEAN}${body}</main>`;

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
    const name = req.url.slice(1);
    if (name !== 'clean' && !PLANTS[name]) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(page(name === 'clean' ? '' : PLANTS[name][1]));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await new Promise((ok) => (server ? server.close(ok) : ok()));
});

let result;
async function swept() {
  result ??= await sweep(browser, base, ['/clean', ...Object.keys(PLANTS).map((n) => '/' + n)], { settleMs: 100 });
  return findings(result);
}

test('a clean page, with text and controls on the thresholds, reports nothing', { skip }, async () => {
  const rows = (await swept()).filter((r) => r.route === '/clean');
  assert.deepEqual(rows, []);
});

for (const [name, [check]] of Object.entries(PLANTS)) {
  test(`a planted ${name} is reported as ${check}, and nothing else is`, { skip }, async () => {
    const rows = (await swept()).filter((r) => r.route === '/' + name);
    assert.ok(rows.length > 0, `nothing reported for ${name}`);
    assert.deepEqual([...new Set(rows.map((r) => r.check))], [check], JSON.stringify(rows, null, 1));
  });
}

test('the faded text is judged at the contrast it ends up with', { skip }, async () => {
  const row = (await swept()).find((r) => r.route === '/faded');
  assert.match(row.detail, /at opacity 0\.4, ends at [\d.]+ to 1 \(#\w+ on #101010\), needs 4\.5/);
});

test('a page wider than a touch browser\'s window is reported, though the layout viewport widens to it', { skip }, async () => {
  const row = (await swept()).find((r) => r.route === '/narrow');
  assert.equal(row.where, 'at 320, 390, 768, 899, 900');
});
