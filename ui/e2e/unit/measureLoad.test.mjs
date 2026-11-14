// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The callers of loadRoute, reached as a run reaches them (K2d review 3, M4 and S2): the sweep's measureLoad keeps the
// path its expectations are kept under and measures the screen (T-seed had removed its binding of the route, and every
// sweep load failed "route is not defined" before a measurement), and the shots refuse a page that never came to rest
// (loadRoute had turned the rest wait's failure into { rested: false }, and the shots took a normal shot of it).

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { measureLoad, SETTINGS } from '../sweep/sweep.mjs';
import { takeShots } from '../shots/shots.mjs';

/** A page as the sweep and the shots drive it, its in-page functions answered by name; listeners counted. */
function fakePage({ rest = async () => {} } = {}) {
  const listeners = new Set();
  const shots = [];
  const answers = {
    ready: () => ({ ready: true }),
    inspect: () => ({ page: { title: 'Looks', heading: 'Looks', links: [], ways: [] }, texts: [], textChecked: 1, contrastUnknown: 0, controls: 1, contrast: [] }),
    focusState: () => null,
    restState: () => ({}),
  };
  const page = {
    listeners,
    shots,
    on: (ev, fn) => ev === 'request' && listeners.add(fn),
    off: (ev, fn) => ev === 'request' && listeners.delete(fn),
    context: () => ({ addInitScript: async () => {} }),
    goto: async () => null,
    waitForFunction: () => rest(),
    evaluate: async (fn) => answers[fn?.name]?.(),
    evaluateHandle: async () => ({ dispose: async () => {} }),
    emulateMedia: async () => {},
    setViewportSize: async () => {},
    keyboard: { press: async () => {} },
    getByRole: () => ({ count: async () => 1 }),
    locator: () => ({}),
    screenshot: async (o) => shots.push(o.path),
  };
  return page;
}

function fakeBrowser(page) {
  return {
    version: () => 'test',
    newContext: async () => ({ newPage: async () => page, close: async () => {}, addInitScript: async () => {}, clock: { setFixedTime: async () => {} } }),
  };
}

test("measureLoad reaches its measurements, its expectations read under the route's path", async () => {
  const page = fakePage();
  const asked = [];
  const expect = (route, width) => {
    asked.push([route, width]);
    return { title: 'Looks', heading: 'Looks', link: () => true, needs: [], count: [{ role: 'main' }] };
  };
  const w = { width: 390, height: 844, touch: true, minTarget: 44 };
  const entry = await measureLoad(fakeBrowser(page), 'http://x', '/v2/workshop/schedule#now=from+30', w, { edges: false, expect });
  assert.equal(entry.failed, undefined, `the load failed: ${entry.failed}`);
  assert.equal(entry.route, '/v2/workshop/schedule#now=from+30', 'the entry names the route as listed');
  assert.equal(entry.screens.length, SETTINGS.length, 'a screen measured in every setting');
  assert.deepEqual(entry.landmarks, { main: 1 });
  assert.ok(asked.length > SETTINGS.length && asked.every(([route]) => route === '/v2/workshop/schedule'), `expect asked of ${JSON.stringify(asked)}`);
  assert.equal(page.listeners.size, 2, "measureLoad's own two (its fonts, its scripts): the route's own commands are no longer listened for");
});

test('a shot of a page that never came to rest fails with what the wait said, and no picture is taken', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'shots-unit-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const page = fakePage({ rest: async () => { throw new Error('page.waitForFunction: Timeout 30000ms exceeded.\n  waiting for…'); } });
  const [shot] = await takeShots(fakeBrowser(page), 'http://x', ['/v2/looks'], out, { widths: [{ width: 390, height: 844, touch: true }] });
  assert.equal(shot.failed, 'page.waitForFunction: Timeout 30000ms exceeded.');
  assert.equal(shot.file, undefined);
  assert.deepEqual(page.shots, []);
  assert.equal(page.listeners.size, 0, 'a failed rest lets go of the listener');
  assert.equal(JSON.parse(readFileSync(join(out, 'shots.json'), 'utf8')).shots[0].failed, shot.failed);
});
