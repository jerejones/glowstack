// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// scripts/routes.sh and scripts/shots.sh (slice F4c) work on a running
// instance: routes.sh prints what the sweep visits, with real ids; a set
// of screenshots compared with itself reports nothing changed; and a set
// in which one screen changed reports exactly that screen, with a picture
// of the change. The full before-and-after of two commits builds both and
// is too slow for every commit; this tests every part of it but the build.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listRoutes } from '../tools/routes.ts';
import { busy, chrome, playwright, ROOT, startGlowstack } from './harness.mjs';
import { takeShots } from './shots/shots.mjs';
import { WIDTHS } from './sweep/sweep.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser, tmp;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  busy(gs.url);
  browser = await chrome(pw);
  tmp = mkdtempSync(join(tmpdir(), 'glowstack-shots-'));
});
after(async () => {
  await browser?.close();
  await gs?.stop();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

test('routes.sh prints the lister\'s paths, one per line or as one comma list', { skip }, async () => {
  const want = await listRoutes(gs.url);
  const lines = execFileSync(join(ROOT, 'scripts/routes.sh'), [gs.url], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(lines, want);
  const csv = execFileSync(join(ROOT, 'scripts/routes.sh'), [gs.url, '--csv'], { encoding: 'utf8' }).trim();
  assert.equal(csv, want.join(','));
  assert.ok(want.includes('/v2/look/busy-01'), 'the look on with the longest name');
  assert.ok(want.includes('/v2/?tools=off') && want.includes('/v2/device?tools=off'));
});

test('a set compared with itself is all the same; one changed screen is reported, with its picture', { skip }, async () => {
  const routes = ['/v2/', '/v2/looks', '/v2/dimmers'];
  const widths = [WIDTHS[0], WIDTHS[3]];
  const a = join(tmp, 'a'), b = join(tmp, 'b'), out = join(tmp, 'out');
  const shots = await takeShots(browser, gs.url, routes, a, { widths, label: 'first' });
  assert.equal(shots.length, 6);
  assert.ok(shots.every((s) => s.file && existsSync(join(a, s.file))), JSON.stringify(shots));
  // The second set is the first with Looks at 390 replaced by Tonight's screen.
  cpSync(a, b, { recursive: true });
  cpSync(join(a, '390/index.png'), join(b, '390/looks.png'));
  const set = JSON.parse(readFileSync(join(b, 'shots.json'), 'utf8'));
  writeFileSync(join(b, 'shots.json'), JSON.stringify({ ...set, label: 'second' }));

  const run = (x, y) => execFileSync(join(ROOT, 'scripts/shots.sh'), ['--compare', x, y, out], { encoding: 'utf8' });
  assert.match(run(a, a), /6 screens: 0 changed, 0 new, 0 gone, 6 the same/);
  assert.match(run(a, b), /6 screens: 1 changed, 0 new, 0 gone, 5 the same/);
  const md = readFileSync(join(out, 'changes.md'), 'utf8');
  assert.match(md, /Before: first\. After: second\./);
  assert.match(md, /\*\*1 changed\*\*/);
  assert.match(md, /\| `\/v2\/looks` \| 390 \| \d+ \([\d.]+%\) \|/);
  assert.ok(existsSync(join(out, 'diff/390/looks.png')), 'a picture of the change');
  assert.match(md, /`\/v2\/dimmers` at 390, 1440/);
});
