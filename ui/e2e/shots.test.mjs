// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// scripts/shots.sh (slice F4c): a set of screenshots compared with itself
// reports nothing changed; a set in which one screen changed reports
// exactly that screen, with a picture of the change; a set records the GL
// mode it was taken in, and sets from two modes are refused; two captures
// taken apart agree. The full before-and-after of two commits builds both
// and is too slow for every commit; this tests every part of it but the
// build and the app.
//
// The pages are static ones served here, not the app: what is tested is
// the tool (shots.mjs, cli.mjs, shots.sh), so this runs only when the tool
// changes. scripts/routes.sh, which lists the app's screens for a set, is
// ui/e2e/sweep/routes-shapes.test.mjs's.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import http from 'node:http';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chrome, playwright, ROOT } from './harness.mjs';
import { compare, takeShots } from './shots/shots.mjs';
import { WIDTHS } from './sweep/sweep.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

/** A page of its own for each of three screens, each looking different. */
const screen = (title, color) => `<!doctype html><meta name="viewport" content="width=device-width">
  <body style="margin:0;background:#101010;color:#f0f0f0;font:16px sans-serif">
  <h1 style="margin:24px;color:${color}">${title}</h1><p style="margin:24px">A screen for the shots tool.</p>`;
const SCREENS = { '/tonight': screen('Tonight', '#ffb060'), '/looks': screen('Looks', '#60b0ff'), '/dimmers': screen('Dimmers', '#80ff80') };

let browser, tmp, server, base, n = 0;
before(async () => {
  if (skip) return;
  // The clock pages write the time they were drawn, and a value that changes on every request: marked, or not.
  server = http.createServer((req, res) => {
    if (req.url === '/favicon.ico') { res.writeHead(204).end(); return; }
    if (SCREENS[req.url]) { res.writeHead(200, { 'content-type': 'text/html' }).end(SCREENS[req.url]); return; }
    n++;
    const page = (marked) => `<!doctype html><meta name="viewport" content="width=device-width">
      <body style="background:#101010;color:#f0f0f0;font:16px sans-serif">
      <p id="t"></p><script>document.getElementById('t').textContent = 'Updated ' + new Date().toLocaleTimeString() + ' (' + Date.now() + ')';</script>
      <p>Changed <span ${marked ? 'data-volatile' : ''}>${1000 + n} seconds</span> ago</p>`;
    res.writeHead(200, { 'content-type': 'text/html' }).end(page(req.url === '/marked'));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chrome(pw);
  tmp = mkdtempSync(join(tmpdir(), 'glowstack-shots-'));
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((ok) => server.close(ok));
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

test('a set compared with itself is all the same; one changed screen is reported, with its picture', { skip }, async () => {
  const routes = Object.keys(SCREENS);
  const widths = [WIDTHS[0], WIDTHS[3]];
  const a = join(tmp, 'a'), b = join(tmp, 'b'), out = join(tmp, 'out');
  const shots = await takeShots(browser, base, routes, a, { widths, label: 'first', mount: '/' });
  assert.equal(shots.length, 6);
  assert.ok(shots.every((s) => s.file && existsSync(join(a, s.file))), JSON.stringify(shots));
  // The second set is the first with Looks at 390 replaced by Tonight's screen.
  cpSync(a, b, { recursive: true });
  cpSync(join(a, '390/tonight.png'), join(b, '390/looks.png'));
  const set = JSON.parse(readFileSync(join(b, 'shots.json'), 'utf8'));
  writeFileSync(join(b, 'shots.json'), JSON.stringify({ ...set, label: 'second' }));

  // The same set: compared in this browser. The changed one: through shots.sh, as a reviewer runs it.
  const self = await compare(browser, a, a, join(tmp, 'self-diff'));
  assert.deepEqual(self.rows.map((r) => r.state), Array(6).fill('same'));
  const said = execFileSync(join(ROOT, 'scripts/shots.sh'), ['--compare', a, b, out], { encoding: 'utf8' });
  assert.match(said, /6 screens: 1 changed, 0 new, 0 gone, 5 the same/);
  const md = readFileSync(join(out, 'changes.md'), 'utf8');
  assert.match(md, /Before: first\. After: second\./);
  assert.match(md, /Both taken in GL mode /);
  assert.match(md, /\*\*1 changed\*\*/);
  assert.match(md, /\| `\/looks` \| 390 \| \d+ \([\d.]+%\) \|/);
  assert.ok(existsSync(join(out, 'diff/390/looks.png')), 'a picture of the change');
  assert.match(md, /`\/dimmers` at 390, 1440/);
});

// C2: each set records the GL mode and renderer it was taken in, and two
// sets taken in different modes are not compared; nor two whose pages were
// rasterized in different places (C2.6: a gpu set from before it records none).
test('a set records its GL mode, renderer and raster, and sets from two modes or rasters are refused', { skip }, async () => {
  const a = join(tmp, 'a');
  const set = JSON.parse(readFileSync(join(a, 'shots.json'), 'utf8'));
  assert.equal(set.gl.mode, browser.gl.mode);
  assert.equal(set.gl.renderer, browser.gl.renderer);
  assert.match(set.gl.line, /^GL: /);
  assert.equal(set.gl.raster, 'cpu');
  const other = join(tmp, 'other-mode'), old = join(tmp, 'no-mode'), gpuRaster = join(tmp, 'gpu-raster'), out = join(tmp, 'out-modes');
  cpSync(a, other, { recursive: true });
  cpSync(a, old, { recursive: true });
  cpSync(a, gpuRaster, { recursive: true });
  const { raster: _, ...before } = set.gl;
  writeFileSync(join(gpuRaster, 'shots.json'), JSON.stringify({ ...set, gl: { ...before, mode: 'gpu' } }));
  const mode = set.gl.mode === 'software' ? 'gpu' : 'software';
  writeFileSync(join(other, 'shots.json'), JSON.stringify({ ...set, gl: { ...set.gl, mode, renderer: 'another renderer' } }));
  writeFileSync(join(old, 'shots.json'), JSON.stringify({ ...set, gl: undefined }));
  const run = (x, y) => spawnSync(join(ROOT, 'scripts/shots.sh'), ['--compare', x, y, out], { encoding: 'utf8' });
  const r = run(a, other);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /will not compare sets taken in different GL modes/);
  assert.ok(!existsSync(join(out, 'changes.md')), 'nothing is written');
  assert.match(run(old, a).stderr, /does not record the GL mode/);
  if (set.gl.mode === 'gpu') assert.match(run(gpuRaster, a).stderr, /will not compare sets whose pages were drawn differently: .* on the GPU, .* on the CPU/);
});

// F4c review 1, S4: two captures taken apart, of a page that writes the
// time it was drawn and a value the server changes on every request.
test('two independent captures agree: the page\'s clock is fixed and data-volatile is masked', { skip }, async () => {
  const widths = [WIDTHS[0]];
  const one = join(tmp, 'clock-1'), two = join(tmp, 'clock-2');
  await takeShots(browser, base, ['/marked', '/unmarked'], one, { widths, mount: '/' });
  await new Promise((ok) => setTimeout(ok, 1100)); // the real clock moves on
  await takeShots(browser, base, ['/marked', '/unmarked'], two, { widths, mount: '/' });
  const { rows } = await compare(browser, one, two, join(tmp, 'clock-diff'));
  const state = Object.fromEntries(rows.map((r) => [r.route, r.state]));
  assert.equal(state['/marked'], 'same', 'the time the page draws, and the masked server value, are the same in both');
  assert.equal(state['/unmarked'], 'changed', 'an unmarked server value is a change the comparison sees');
});
