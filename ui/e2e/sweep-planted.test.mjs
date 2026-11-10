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
// report. What sits on a threshold must pass: the 12 px line, the 44 px
// link (the phone's least), gray at 4.56 to 1. What looks risky but is
// sound has pages of its own ("calm", "cleanBehind"), so the other pages
// neither keep the browser drawing nor need their text read from pixels.
const CLEAN = `
  <h1>A clean page</h1>
  <p>Words that are easy to read.</p>
  <p style="font-size: 12px">Twelve pixels is allowed.</p>
  <p style="color: #7c7c7c">Gray at 4.56 to 1 is allowed.</p>
  <a class="c" href="#top">Top</a>
  <button class="c">Go</button>
`;

const STYLE = `
  body { margin: 0; padding: 16px; background: #101010; color: #f0f0f0; font: 16px/1.4 sans-serif; }
  .c { display: inline-block; min-width: 44px; min-height: 44px; background: #333; color: #fff; border: 0; }
  .c:focus-visible { outline: 3px solid #fc6; }
  .w { background: #fff; padding: 4px; }
  .stage { position: relative; background: #000; height: 40px; }
  .stage canvas { position: absolute; inset: 0; }
  .stage .on { position: relative; margin: 0; padding: 8px; }
  @keyframes slide { from { transform: translateX(0); } to { transform: translateX(8px); } }
  @media (prefers-reduced-motion: no-preference) { .calm { animation: slide 1s infinite alternate; } }
  .spin { width: 8px; height: 8px; background: #333; animation: slide 1s infinite alternate; }
  @font-face { font-family: Rest; src: url(/fonts/Inter-Regular-rest.woff2); }`;

// Labels a finding was seen at, as the report writes them: "390 · 130% ·
// reduced motion", and " · from load" for a page loaded under the setting.
const all = (pred) => (labels) => labels.every(pred);
const at130 = all((l) => l.includes('130%'));
const fromLoad = all((l) => l.includes('from load'));
const widths = (...ws) => (labels) => [...new Set(labels.map((l) => Number(l.split(' ')[0])))].sort((a, b) => a - b).join() === ws.join();
const PHONE = [320, 390, 768, 899];

// Each plant alone on the clean page, the checks it must trip and no
// other, and where. The rows from F4c's review 1 (its table "Planted
// defects and false alarms") are marked r1; most failed or were missed
// before that review's fixes.
const PLANTS = {
  sideways: { checks: ['sideways'], html: '<div style="width: 2100px">A row wider than any window.</div>' },
  // On a touch browser measure.js misses this: the layout viewport widens to it.
  narrow: { checks: ['sideways'], at: widths(...PHONE, 900), html: '<div style="width: 1000px">A row wider than a phone or a tablet.</div>' },
  // r1, M5: a touch browser shrinks a too-wide page to fit; innerWidth and visualViewport both read 1000.
  shrunk: { checks: ['sideways'], at: widths(320), html: '<style>@media (max-width: 320px) { body { min-width: 1000px; } }</style>' },
  // r1, M5: the pixel read must not lose the page's other findings when the page is shrunk.
  shrunkBehind: { checks: ['sideways', 'behind'], html: '<style>@media (max-width: 320px) { body { min-width: 1000px; } }</style><p style="background: linear-gradient(90deg, #101010, #b0b0b0)">Light words over a gradient that turns light</p>' },
  clipped: { checks: ['clipped'], html: '<p style="width: 60px; overflow: hidden; white-space: nowrap">A sentence that does not fit</p>' },
  ellipsis: { checks: ['clipped'], html: '<p style="width: 60px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">A sentence that does not fit</p>' }, // r1
  clamp: { checks: ['clipped'], html: '<p style="width: 120px; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden">A sentence of several words that wraps to more lines</p>' }, // r1
  clipped130: { checks: ['clipped'], at: at130, html: '<p style="width: 230px; overflow: hidden; white-space: nowrap; font-size: 1rem">Fits at one hundred percent</p>' }, // r1
  contrast: { checks: ['contrast'], html: '<p style="color: #7b7b7b">Gray at 4.496 to 1, just under</p>' },
  light: { checks: ['contrast'], html: '<div class="w"><p style="color: #aaa">Light gray on white</p></div>' }, // r1
  alpha: { checks: ['contrast', 'faded'], html: '<p style="color: rgb(240 240 240 / 0.3)">Words in a color with alpha</p>' },
  alpha20: { checks: ['contrast', 'faded'], html: '<div class="w"><p style="color: rgba(0, 0, 0, 0.2)">Black at a fifth</p></div>' }, // r1
  alpha80: { checks: ['faded'], html: '<div class="w"><p style="color: rgba(0, 0, 0, 0.8)">Black at four fifths keeps its contrast</p></div>' }, // r1, S1
  mixAlpha: { checks: ['behind', 'faded'], html: '<div class="w"><p style="color: color-mix(in srgb, black 20%, transparent)">A translucent mix</p></div>' }, // r1, M2
  mixOpaque: { checks: ['behind'], html: '<div class="w"><p style="color: color-mix(in srgb, white 80%, black)">An opaque mix too light</p></div>' }, // r1, M2
  runtime: { checks: ['contrast'], html: '<p id="late">Words dimmed by a script</p><script>setTimeout(() => { document.getElementById("late").style.color = "#444"; }, 50)</script>' },
  behind: { checks: ['behind'], html: '<p style="background: linear-gradient(90deg, #101010, #b0b0b0)">Light words over a gradient that turns light</p>' }, // r1
  // r1, M4: the same colors as "contrast", the background written as a gradient.
  behindEdge: { checks: ['behind'], html: '<p style="color: #7b7b7b; background: linear-gradient(#101010, #101010)">Gray at 4.496 to 1 over a gradient</p>' },
  // r1, M4: large text just under 3 to 1, over a gradient.
  behindLarge: { checks: ['behind'], html: '<p style="font-size: 24px; color: #5c5c5c; background: linear-gradient(#101010, #101010)">Large gray just under three</p>' },
  // r1, M3: white words over a white canvas, inside a black box.
  canvas: { checks: ['behind'], html: '<div class="stage"><canvas class="white" width="300" height="40"></canvas><p class="on">White words over a white canvas</p></div><script>for (const c of document.querySelectorAll("canvas.white")) { const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); }</script>' },
  canvasGradient: { checks: ['behind'], html: '<div class="stage"><canvas class="white" width="300" height="40"></canvas><p class="on" style="background: linear-gradient(transparent, transparent)">White words over a white canvas</p></div><script>for (const c of document.querySelectorAll("canvas.white")) { const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); }</script>' }, // r1
  small: { checks: ['smallText'], html: '<p style="font-size: 11.9px">Just under twelve pixels</p>' },
  small11: { checks: ['smallText'], html: '<p style="font-size: 11px">Eleven pixels</p>' }, // r1
  // r1, S2: small only when reduced motion is asked for at start-up, read once.
  smallAtBoot: { checks: ['smallText'], at: fromLoad, html: '<p id="boot">Small only when the page starts under reduced motion</p><script>if (matchMedia("(prefers-reduced-motion: reduce)").matches) document.getElementById("boot").style.fontSize = "10px";</script>' },
  target: { checks: ['targets'], html: '<button class="c" style="min-width: 0; min-height: 0; width: 20px; height: 20px">x</button>' },
  targetPhone: { checks: ['targets'], at: widths(...PHONE), html: '<style>@media (max-width: 899px) { .t30 { min-width: 0; min-height: 0; width: 30px; height: 30px; } }</style><button class="c t30">x</button>' }, // r1
  unnamed: { checks: ['unnamed'], html: '<button class="c"><svg width="20" height="20"><circle cx="10" cy="10" r="8" fill="currentColor"/></svg></button>' }, // r1
  unnamedLink: { checks: ['unnamed'], html: '<a class="c" href="#x"><svg width="20" height="20"><circle cx="10" cy="10" r="8" fill="currentColor"/></svg></a>' }, // r1
  ring: { checks: ['noFocusRing'], html: '<a class="c" href="#x" style="outline: none">No ring</a>' }, // r1
  // r1, S2: the ring is lost only at 130%.
  ring130: { checks: ['noFocusRing'], at: at130, html: '<style>html[style*="130%"] .r130:focus-visible { outline: none; }</style><a class="c r130" href="#x">A ring at 100% only</a>' },
  overlap: { checks: ['overlap'], html: '<div><p style="margin: 0">First words here</p><p style="margin: -1.2em 0 0">Second words here</p></div>' }, // r1
  faded: { checks: ['faded'], html: '<div style="opacity: 0.4"><p>Words under an opacity</p></div>' },
  fadedOwn: { checks: ['faded'], html: '<p style="opacity: 0.5">Words at half opacity</p>' }, // r1
  fadedAncestor: { checks: ['faded'], html: '<div style="opacity: 0.5"><div><p>Words under a faded ancestor</p></div></div>' }, // r1
  filtered: { checks: ['filtered'], html: '<div style="filter: brightness(0.6)"><p>Words under a filter</p></div>' }, // r1
  filteredOwn: { checks: ['filtered'], html: '<p style="filter: opacity(0.3)">Words with their own filter</p>' }, // r1
  scaled: { checks: ['scaled'], html: '<div style="transform: scale(0.8); transform-origin: 0 0"><p>Words drawn smaller</p></div>' },
  zoomed: { checks: ['scaled'], html: '<div style="zoom: 0.8"><p>Words zoomed out</p></div>' },
  // Sound contrast read from pixels: light words on a dark gradient, over a
  // dark canvas, and in a color-mix() color. Nothing to report.
  cleanBehind: { checks: [], html: '<p style="background: linear-gradient(#000, #222)">Light words on a dark gradient</p><p style="color: color-mix(in srgb, white 90%, black)">A modern color with good contrast</p><div class="stage"><canvas class="dark" width="300" height="40"></canvas><p class="on">Light words over a dark canvas</p></div><script>for (const c of document.querySelectorAll("canvas.dark")) { const g = c.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, c.width, c.height); }</script>' },
  // Words a modal or a panel covers are not read from pixels: the cover's
  // pixels are not what is behind them. Nothing to report.
  cleanCovered: { checks: [], html: '<div style="position: relative"><p style="color: #fff; background: linear-gradient(#fff, #fff)">Words under a cover</p><div style="position: absolute; inset: 0; background: #101010"></div></div>' },
  // Sound motion: words that stop under reduced motion, and a picture of
  // light (data-light) that keeps moving. Nothing to report.
  calm: { checks: [], html: '<p class="calm">Moving words that stop under reduced motion.</p><div data-light><div class="spin" aria-hidden="true"></div></div>' },
  // r1, S2: moving words that ignore reduced motion.
  moving: { checks: ['motion'], html: '<p class="spin" style="width: auto; height: auto; background: none">Words that keep moving</p>' },
  rest: { checks: ['restFonts'], html: '<p style="font-family: Rest">Ж</p>' },
  error: { checks: ['errors'], html: '<script>console.error("planted")</script>' },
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
    res.end(page(name === 'clean' ? '' : PLANTS[name].html));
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

for (const [name, plant] of Object.entries(PLANTS)) {
  test(plant.checks.length ? `a planted ${name} is reported as ${plant.checks.join(' and ')}, and nothing else is` : `${name} reports nothing`, { skip }, async () => {
    const rows = (await swept()).filter((r) => r.route === '/' + name);
    assert.ok(rows.length > 0 || !plant.checks.length, `nothing reported for ${name}`);
    assert.deepEqual([...new Set(rows.map((r) => r.check))].sort(), [...plant.checks].sort(), JSON.stringify(rows, null, 1));
    if (plant.at) {
      const labels = rows.filter((r) => r.check === plant.checks[0]).flatMap((r) => r.at);
      assert.ok(plant.at(labels), `${name} seen at: ${labels.join('; ')}`);
    }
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
