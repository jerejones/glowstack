// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep finds what it says it finds, exactly where it says (slice
// F4c; the table is ui/e2e/sweep/plants.mjs). The pages are static and
// served from here, so this needs no Glowstack. The rows are measured in
// three ways, by what each needs:
//
//   - the board: every row found everywhere (or nowhere) whose defect is
//     in its own subtree shares one tall page, each in a box of its own
//     (<section data-plant>, its own backdrop, isolated), swept at a phone
//     and a desk width tall enough to hold the whole board, in all four
//     settings. Each finding names its box (inspect.mjs, describe): a box
//     must report exactly its row's checks, at every board screen; a clean
//     box nothing; and anything reported outside a box fails, so a row
//     that leaks into the page shows.
//   - the matrix: a row whose findings depend on the screen (a width, a
//     setting, a load under settings from the start) goes through the full
//     sweep, every width, setting, edge and boot load, which proves the
//     driver measures each screen with its own parameters. Those whose
//     finding is in their own subtree share a page, two matrix boards (the
//     layout and boot rows, the motion rows), each row in a box, held to
//     the board's rules and to the smallest window at 130%; those about
//     the page as a whole (sideways, readiness, what a load collects) are
//     alone on theirs.
//   - alone, one screen: a row about the page as a whole (sideways, a
//     fixed strip, readiness, the title, the links, the focus walk), or
//     whose script reaches past its own box, is alone on its page at one
//     screen.
//
// PLANTS_ONLY=a,b runs those rows alone, each in its own way.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { chrome, playwright, ROOT, goto } from './harness.mjs';
import { CLEAN, EVERYWHERE, PLANTS, STYLE, plantExpect } from './sweep/plants.mjs';
import { CHECKS, SETTINGS, WIDTHS, findings, label, sweep } from './sweep/sweep.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

/** Rows alone at one screen: about the page as a whole, or with a script that reaches past its box. */
const ALONE = new Set([
  'sideways', 'overlappedLow', 'overlappedFine', 'stickyTop', 'cleanBottomBar', 'layeredOver', 'delayed', 'empty',
  'untitled', 'misheaded', 'deadLink', 'ungated', 'toolsGated', 'noWayOn', 'wayOn', 'wayOnHidden', 'wayOnWords',
  'ring', 'ringClear', 'ringUnseen', 'ringAutoClear', 'ringShadow', 'targetBelow', 'cleanGallery',
  'reflowed', 'reflowedOnMeasure', // their MutationObserver watches the whole document
  'runtime', // shares an id with delayed
  'clamp', // the lines it hides keep their text boxes below it, over the next box
]);
const every = (p) => Object.values(p.expect).every((at) => at.length === EVERYWHERE.length);
/** how a row is measured: 'board', 'alone' (one screen) or 'matrix'. */
const way = (name, p) => (!every(p) ? 'matrix' : ALONE.has(name) || p.bare || p.ungated ? 'alone' : 'board');

const ONLY = process.env.PLANTS_ONLY ? process.env.PLANTS_ONLY.split(',') : null;
const RUN = Object.entries(PLANTS).filter(([n]) => !ONLY || ONLY.includes(n));
const BOARD = RUN.filter(([n, p]) => way(n, p) === 'board');
const ALONE_RUN = RUN.filter(([n, p]) => way(n, p) === 'alone');
const ALL_MATRIX = RUN.filter(([n, p]) => way(n, p) === 'matrix');
/**
 * Matrix rows whose finding is in their own subtree share a page through the matrix too, each in a
 * box of its own: one board of rows found by layout and by a load under settings, one of rows found
 * by motion. Rows about the page as a whole (sideways, readiness, what a load collects) stay alone.
 */
const MATRIX_BOARDS = [
  ['clipped130', 'targetMid', 'targetPhone', 'ring130', 'smallAtBoot'],
  ['midTransition', 'midAnimation', 'moving', 'movingCanvas'],
].map((names) => names.filter((n) => ALL_MATRIX.some(([m]) => m === n))).filter((names) => names.length);
const ON_MATRIX_BOARD = new Set(MATRIX_BOARDS.flat());
/** Rows collected per load by checks of their own, so they cannot be confused: one page, through the matrix. */
const SHARED_PAGE = ['rest', 'error'].filter((n) => ALL_MATRIX.some(([m]) => m === n));
const MATRIX = ALL_MATRIX.filter(([n]) => !ON_MATRIX_BOARD.has(n) && !(SHARED_PAGE.length > 1 && SHARED_PAGE.includes(n)));
const MATRIX_ON_BOARDS = ALL_MATRIX.filter(([n]) => ON_MATRIX_BOARD.has(n));
const mboardOf = (name) => '/mboard' + MATRIX_BOARDS.findIndex((names) => names.includes(name));

/** The board's screens: a phone and a desk, each tall enough to hold the whole board in its window. */
const TALL = 9000;
const BOARD_WIDTHS = [
  { width: 390, height: TALL, touch: true, minTarget: WIDTHS[0].minTarget, edges: [] },
  { width: 1440, height: TALL, touch: false, minTarget: WIDTHS[3].minTarget, edges: [] },
];
const BOARD_SCREENS = BOARD_WIDTHS.flatMap((w) => SETTINGS.map((s) => label(w.width, s))).sort();
/** The one screen a row alone is measured at. */
const ONE = [{ ...WIDTHS[0], edges: [] }];
const ONE_SCREEN = [label(ONE[0].width, SETTINGS[0])];

const head = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Planted</title><style>${STYLE}
  [data-plant] { position: relative; isolation: isolate; background: #101010; margin: 24px 0; }</style>`;
const page = (plant) => `${head}<body${plant.ungated ? '' : ' data-gate data-live="true"'}>${plant.bare ? plant.html : `<main id="top">${CLEAN}${plant.html ?? ''}</main>`}`;
const boxes = (rows) => `${head}<body data-gate data-live="true"><main id="top">${CLEAN}${rows.map(([n, p]) => `<section data-plant="${n}">${p.html ?? ''}</section>`).join('')}</main>`;
const board = () => boxes(BOARD);
// A matrix board must fit the smallest window (320 by 568) at 130%, so its boxes sit closer.
const mboard = (i) => boxes(MATRIX_BOARDS[i].map((n) => [n, PLANTS[n]])).replace('</style>', '  [data-plant] { margin: 12px 0; }</style>');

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
    if (req.url === '/board') { res.writeHead(200, { 'content-type': 'text/html' }).end(board()); return; }
    if (req.url === '/shared') { res.writeHead(200, { 'content-type': 'text/html' }).end(`${head}<body data-gate data-live="true"><main id="top">${CLEAN}${SHARED_PAGE.map((n) => PLANTS[n].html ?? '').join('')}</main>`); return; }
    const m = /^\/mboard(\d+)$/.exec(req.url);
    if (m && MATRIX_BOARDS[Number(m[1])]) { res.writeHead(200, { 'content-type': 'text/html' }).end(mboard(Number(m[1]))); return; }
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

const expect = plantExpect(PLANTS);
/** The board's expectations: its own title and heading, no link but none, no way on needed. */
const boardExpect = (route) => (route === '/board' || route === '/shared' || route.startsWith('/mboard') ? { title: 'Planted', heading: 'A clean page', link: () => false, needs: [] } : expect(route));

/** found maps each check reported on a route to the sorted labels it was seen at. */
function found(route, all) {
  const out = {};
  for (const r of all.filter((x) => x.route === route)) out[r.check] = [...new Set([...(out[r.check] ?? []), ...r.at])].sort();
  return out;
}

/** byBox keeps, of a sweep, only what was found in one box (null: outside every box). */
function byBox(result, box) {
  const keep = (list) => list.filter((i) => (i?.box ?? null) === box);
  return {
    ...result,
    loads: result.loads.map((l) => ({
      ...l,
      // what a load collects (failed, errors, fonts) is the page's: outside every box
      failed: box === null ? l.failed : undefined,
      errors: box === null ? l.errors : [],
      restFonts: box === null ? l.restFonts : [],
      screens: l.screens.map((s) => {
        const out = { ...s, sideways: box === null ? s.sideways : false };
        for (const [c] of CHECKS) if (Array.isArray(s[c])) out[c] = keep(s[c]);
        return out;
      }),
    })),
  };
}

let boardResult, matrixRows, aloneRows;
const boardSwept = async () => (boardResult ??= BOARD.length ? await sweep(browser, base, ['/board'], { widths: BOARD_WIDTHS, settings: SETTINGS, edges: false, boots: [], expect: boardExpect }) : null);
let matrixResult;
const matrixSweep = async () => (matrixResult ??= await sweep(browser, base, [...MATRIX.map(([n]) => '/' + n), ...MATRIX_BOARDS.map((_, i) => '/mboard' + i), ...(SHARED_PAGE.length > 1 ? ['/shared'] : [])], { expect: boardExpect }));
const matrixSwept = async () => (matrixRows ??= ALL_MATRIX.length ? findings(await matrixSweep()) : []);
const aloneSwept = async () => (aloneRows ??= ALONE_RUN.length ? findings(await sweep(browser, base, ALONE_RUN.map(([n]) => '/' + n), { widths: ONE, settings: [SETTINGS[0]], edges: false, boots: [], expect })) : []);

const sorted = (o) => Object.fromEntries(Object.entries(o).map(([c, at]) => [c, [...at].sort()]));

for (const [name, plant] of BOARD) {
  const checks = Object.keys(plant.expect);
  test(`board, ${name}: ${checks.length ? checks.join(' and ') + ', at every board screen' : 'nothing'}, and nothing else`, { skip }, async () => {
    const want = Object.fromEntries(checks.map((c) => [c, BOARD_SCREENS]));
    assert.deepEqual(sorted(found('/board', findings(byBox(await boardSwept(), name)))), want);
  });
}
if (BOARD.length) {
  test('board: nothing is reported outside a box', { skip }, async () => {
    assert.deepEqual(findings(byBox(await boardSwept(), null)).map((r) => `${r.check}: ${r.detail}`), []);
  });
  test('board: every box was measured, at every board screen', { skip }, async () => {
    const r = await boardSwept();
    assert.deepEqual(r.loads.flatMap((l) => l.screens.map((s) => label(s.width, s.setting))).sort(), BOARD_SCREENS);
    assert.ok(r.loads.every((l) => !l.failed), 'the board loaded');
    // The board fits its window, so every box's words are read from pixels, not from styles.
    for (const w of BOARD_WIDTHS) {
      const ctx = await browser.newContext({ viewport: { width: w.width, height: TALL } });
      try {
        const p = await ctx.newPage();
        await goto(p, base + '/board', { waitUntil: 'load' });
        const h = await p.evaluate(() => document.scrollingElement.scrollHeight);
        assert.ok(h <= TALL, `${w.width} px: the board is ${h} px tall, more than its window's ${TALL}`);
      } finally {
        await ctx.close();
      }
    }
  });
}
for (const [name, plant] of ALONE_RUN) {
  const checks = Object.keys(plant.expect);
  test(`alone, ${name}: ${checks.length ? checks.join(' and ') + ' at its one screen' : 'nothing'}, and nothing else`, { skip }, async () => {
    const want = Object.fromEntries(checks.map((c) => [c, c === 'errors' || c === 'restFonts' ? [String(ONE[0].width)] : ONE_SCREEN]));
    assert.deepEqual(sorted(found('/' + name, await aloneSwept())), want);
  });
}
for (const [name, plant] of MATRIX) {
  const checks = Object.keys(plant.expect);
  test(`matrix, ${name}: ${checks.join(' and ')}, at exactly the listed screens, and nothing else`, { skip }, async () => {
    assert.deepEqual(found('/' + name, await matrixSwept()), sorted(plant.expect));
  });
}
for (const [name, plant] of MATRIX_ON_BOARDS) {
  const checks = Object.keys(plant.expect);
  test(`matrix board, ${name}: ${checks.join(' and ')}, at exactly the listed screens, and nothing else`, { skip }, async () => {
    assert.deepEqual(found(mboardOf(name), findings(byBox(await matrixSweep(), name))), sorted(plant.expect));
  });
}
if (SHARED_PAGE.length > 1) {
  test(`matrix, ${SHARED_PAGE.join(' and ')} on one page: each its own check at exactly its listed loads, and nothing else`, { skip }, async () => {
    const want = {};
    for (const n of SHARED_PAGE) Object.assign(want, PLANTS[n].expect);
    assert.equal(Object.keys(want).length, SHARED_PAGE.length, 'one check each, none shared');
    assert.deepEqual(found('/shared', await matrixSwept()), sorted(want));
  });
}
for (const [i, names] of MATRIX_BOARDS.entries()) {
  test(`matrix board ${i} (${names.join(', ')}): nothing is reported outside a box, and it fits the smallest window at 130%`, { skip }, async () => {
    assert.deepEqual(found('/mboard' + i, findings(byBox(await matrixSweep(), null))), {});
    const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
    try {
      const p = await ctx.newPage();
      await goto(p, base + '/mboard' + i, { waitUntil: 'load' });
      await p.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
      const h = await p.evaluate(() => document.scrollingElement.scrollHeight);
      assert.ok(h <= 568, `the board is ${h} px tall at 320 px and 130%, more than the smallest window's 568: a box below it would be measured off the window`);
    } finally {
      await ctx.close();
    }
  });
}

/** detail is what the sweep says of a board box's one finding of a check. */
const detail = async (box, check) => findings(byBox(await boardSwept(), box)).filter((r) => r.check === check);

test('the faded text is judged at the contrast it ends up with', { skip: skip || (ONLY ? !ONLY.includes('faded') : false) }, async () => {
  const [row] = await detail('faded', 'faded');
  assert.match(row.detail, /at opacity 0\.4, ends at [\d.]+ to 1 \(#\w+ on #101010\), needs 4\.5/);
});

test('contrast over a canvas is read from its pixels, not from the box around it', { skip: skip || (ONLY ? !ONLY.includes('canvas') : false) }, async () => {
  const [row] = await detail('canvas', 'contrast');
  assert.match(row.detail, /1\.13 to 1 at its worst pixel, needs 4\.5 \(#f0f0f0 on #ffffff/);
});

test('in a paragraph with a word on its own background, only the paragraph\'s own words are judged against the paragraph', { skip: skip || (ONLY ? !ONLY.includes('inline') : false) }, async () => {
  const rows = await detail('inline', 'contrast');
  assert.deepEqual(rows.map((r) => r.detail.split(' ')[0]), ['`p`'], JSON.stringify(rows));
  assert.match(rows[0].detail, /2\.3\d to 1 at its worst pixel, needs 4\.5 \(#aaaaaa on #ffffff/);
});
