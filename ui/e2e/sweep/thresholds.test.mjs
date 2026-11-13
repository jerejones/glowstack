// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep is never weaker than the review skill's measure.js. These are
// measure.js's numbers as copied (the version of 2026-11-10 that came with
// "review rubric 2"; docs/architecture.md, F4c.1). Each test fails when
// the sweep's threshold is looser: it lets through something measure.js
// would report. A stricter value passes. Change a number here only when
// measure.js itself changes, and say so in F4c.1.
//
// Runs without a browser, from scripts/check.sh, on every commit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { THRESHOLDS as T } from './inspect.mjs';
import { MAX_PAGES, parallel, SETTINGS, WIDTHS } from './sweep.mjs';

const MEASURE = {
  minText: 12,
  contrast: 4.5,
  contrastLarge: 3,
  largeText: 24,
  largeBoldText: 18.66,
  boldWeight: 700,
  phoneTarget: 44,
  deskTarget: 24,
  targetSlack: 0.5,
  clipSlack: 1,
  clipLine: 0.5,
  clipMinBox: 2,
  sidewaysSlack: 1,
  minBox: 1,
  tabStops: 60,
};

// Which way is stricter for each number: 'up' when a larger value reports
// more (a minimum size, a contrast ratio), 'down' when a smaller one does
// (a slack, a box below which nothing is checked).
const STRICTER = {
  minText: 'up', contrast: 'up', contrastLarge: 'up',
  largeText: 'up', largeBoldText: 'up', boldWeight: 'up', // less text counts as large, so more needs 4.5
  phoneTarget: 'up', deskTarget: 'up', targetSlack: 'down',
  clipSlack: 'down', clipLine: 'down', clipMinBox: 'down',
  sidewaysSlack: 'down', minBox: 'down', tabStops: 'up',
};

// measure.js waits 2.5 s after a load before it measures (its settleMs).
// The sweep waits instead for the page to say it is ready (inspect.mjs,
// atRest: fonts loaded, the gate live, the house drawn, no animation under
// way), then for its structure to hold still: never a fixed time. A verify
// run showed the same findings both ways on every route, width and
// setting (docs/architecture.md, F4c.1).
test('the sweep and the shots wait for the page\'s own signal after a load, never a fixed time', () => {
  for (const f of ['sweep.mjs', '../shots/shots.mjs']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /waitForTimeout/, `${f} waits a fixed time`);
    assert.match(src, /waitForFunction\(atRest/, `${f} waits for atRest`);
  }
  assert.equal('settleMs' in T, false, 'no settle time among the thresholds');
});

test('every measure.js threshold has a direction and a value in the sweep', () => {
  assert.deepEqual(Object.keys(STRICTER).sort(), Object.keys(MEASURE).sort());
  for (const k of Object.keys(MEASURE)) assert.equal(typeof T[k], 'number', `THRESHOLDS.${k}`);
});

for (const [k, want] of Object.entries(MEASURE)) {
  test(`${k} is at least as strict as measure.js's ${want}`, () => {
    const have = T[k];
    if (STRICTER[k] === 'up') assert.ok(have >= want, `THRESHOLDS.${k} is ${have}, looser than measure.js's ${want}`);
    else assert.ok(have <= want, `THRESHOLDS.${k} is ${have}, looser than measure.js's ${want}`);
  });
}

test('the phone widths need the phone target, and the sweep covers measure.js\'s two viewports', () => {
  for (const w of WIDTHS) assert.equal(w.minTarget, w.width < 900 ? T.phoneTarget : T.deskTarget, String(w.width));
  assert.ok(WIDTHS.some((w) => w.width === 390 && w.height === 844 && w.touch), 'measure.js\'s phone, 390 x 844 with touch');
  assert.ok(WIDTHS.some((w) => w.width === 1440 && w.height === 900 && !w.touch), 'measure.js\'s desktop, 1440 x 900');
  assert.deepEqual(WIDTHS.map((w) => w.width), [390, 768, 1024, 1440]);
  // The edges F4a's reviewers measured by hand: the narrowest phone, both
  // sides of the switch between the shells and of the full studio, a wide desk.
  const edges = WIDTHS.flatMap((w) => w.edges.map((e) => [e.width, e.minTarget]));
  assert.deepEqual(edges.map(([w]) => w).sort((a, b) => a - b), [320, 899, 900, 1279, 1280, 1920]);
  for (const [w, min] of edges) assert.equal(min, w < 900 ? T.phoneTarget : T.deskTarget, String(w));
  assert.deepEqual(SETTINGS.map((s) => [s.text, s.motion]), [[1, 'no-preference'], [1, 'reduce'], [1.3, 'no-preference'], [1.3, 'reduce']]);
});

test('the in-page checks take every number from THRESHOLDS', () => {
  const src = readFileSync(new URL('./inspect.mjs', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function inspect'), src.indexOf('export async function focusState'));
  // The numbers a check may write itself: 0, 1, 2 (counting, halves of a
  // box, a regular expression's groups), a radix, rounding, the WCAG luminance formula's constants and
  // the color channels.
  const allowed = new Set(['0', '1', '2', '3', '4', '5', '10', '16', '50', '80', '100', '160', '200', '255', '1000', '0.03928', '12.92', '0.055', '1.055', '2.4', '0.2126', '0.7152', '0.0722', '0.05', '1.2']);
  const found = [...body.replace(/\/\/.*$/gm, '').matchAll(/(?<![\w.#])\d+(?:\.\d+)?(?![\w])/g)].map((m) => m[0]);
  const stray = [...new Set(found.filter((n) => !allowed.has(n)))];
  assert.deepEqual(stray, [], 'a number written into inspect() instead of THRESHOLDS');
});

test('the sweep and the shots hold at most eight pages open, whatever SWEEP_JOBS asks', () => {
  assert.equal(MAX_PAGES, 8);
  const was = process.env.SWEEP_JOBS;
  try {
    process.env.SWEEP_JOBS = '64';
    assert.equal(parallel(), 8);
  } finally {
    if (was === undefined) delete process.env.SWEEP_JOBS; else process.env.SWEEP_JOBS = was;
  }
});
