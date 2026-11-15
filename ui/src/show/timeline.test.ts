// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { clockText, EVERYTHING, fit, fitPps, GAP, HIT_W, layout, MIN_CHARS, MIN_W, overlaps, ROW_MIN, rowOf, rowsOf, spanOf, stepOf, timeAt, zooms, zoomStep, type SitePart, type TimelineAct, type TimelineCue, scrollToStart, NAME_GAP, PLATE_PAD } from './timeline.ts';

// A fictional site: two zones (shed, porch), a place in the shed (loft),
// one across both (gate), and Everything.
const site: SitePart = {
  everything: 'everything',
  zones: [
    { id: 'shed', name: 'Shed', place: 'shed' },
    { id: 'porch', name: 'Porch', place: 'porch' },
  ],
  places: [
    { id: 'everything', everything: true, zones: null },
    { id: 'loft', zone: 'shed', zones: ['shed'] },
    { id: 'gate', zones: ['shed', 'porch'] },
  ],
};
const rows = rowsOf(site, 'Everything');
/** Seven pixels a character: the tests' stand-in for the font. */
const measure = (s: string) => [...s].length * 7;
const cue = (key: string, at: number, end: number, place = '', name = key, fadeIn = 0, fadeOut = 0): TimelineCue => ({ key, name, at, end, place, fadeIn, fadeOut });

test('rows: Everything, then each zone in the site’s order', () => {
  assert.deepEqual(rows.map((r) => [r.id, r.name, r.place]), [[EVERYTHING, 'Everything', ''], ['shed', 'Shed', 'shed'], ['porch', 'Porch', 'porch']]);
  assert.deepEqual(rowsOf({ ...site, zones: null }, 'Everything').map((r) => r.id), [EVERYTHING], 'a site with no zones has one row');
});

test('a cue’s row is its place’s zone; the whole place, Everything, a place across zones and an unknown one go in Everything', () => {
  for (const [place, row] of [
    ['', EVERYTHING],
    ['everything', EVERYTHING],
    ['shed', 'shed'],
    ['porch', 'porch'],
    ['loft', 'shed'],
    ['gate', EVERYTHING],
    ['nowhere', EVERYTHING],
  ] as const) {
    assert.equal(rowOf(site, place), row, place);
  }
});

test('the span: the length, or past the last moment of a show that never ends', () => {
  assert.equal(spanOf(120, [], []), 120);
  assert.equal(spanOf(0, [cue('a', 10, 40)], [{ key: 'x', name: 'x', at: 0, end: 50 }]), 80);
  assert.equal(spanOf(0, [], []), 30);
});

test('cues that overlap in time take lanes; a row grows with its lanes; nothing overlaps as drawn', () => {
  // pps 10: a at 0..10 s, b at 5..15 s (overlaps a), c at 12..20 s (after a: back in lane 0), d at 30 s for 0.1 s (drawn MIN_W wide), e right after d.
  const l = layout({
    rows, site, length: 60, pps: 10, measure,
    cues: [cue('a', 0, 10, 'shed'), cue('b', 5, 15, 'loft'), cue('c', 12, 20, 'shed'), cue('d', 30, 30.1, 'shed'), cue('e', 30.2, 40, 'shed')],
    acts: [],
  });
  const by = Object.fromEntries(l.cues.map((c) => [c.key, c]));
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map((k) => [k, by[k]?.row, by[k]?.lane]), [['a', 'shed', 0], ['b', 'shed', 1], ['c', 'shed', 0], ['d', 'shed', 0], ['e', 'shed', 1]]);
  assert.equal(by.d?.w, MIN_W, 'the narrowest cue is drawn MIN_W wide');
  assert.deepEqual(overlaps(l.cues), [], 'no two cues cover each other');
  const shed = l.rows.find((r) => r.id === 'shed');
  assert.equal(shed?.lanes, 2);
  assert.ok((shed?.height ?? 0) >= ROW_MIN);
  // Rows follow one another with no gap and no overlap.
  for (let i = 1; i < l.rows.length; i++) assert.equal(l.rows[i]?.y, (l.rows[i - 1]?.y ?? 0) + (l.rows[i - 1]?.height ?? 0));
  // Every cue is inside its row.
  for (const c of l.cues) {
    const r = l.rows.find((x) => x.id === c.row);
    assert.ok(r && c.y >= r.y && c.y + c.h <= r.y + r.height, c.key);
  }
});

test('two cues in one lane keep GAP between them as drawn', () => {
  const l = layout({ rows, site, length: 60, pps: 10, measure, cues: [cue('a', 0, 10), cue('b', 10, 20)], acts: [] });
  const [a, b] = l.cues;
  assert.equal(a?.lane, 0);
  // b starts where a ends: within GAP of it, so it goes down a lane.
  assert.equal(b?.lane, 1);
  const c = layout({ rows, site, length: 60, pps: 10, measure, cues: [cue('a', 0, 10), cue('b', 10.2, 20)], acts: [] });
  assert.equal(c.cues[1]?.lane, 0, 'GAP clear of it: the same lane');
  assert.ok((c.cues[1]?.x ?? 0) - ((c.cues[0]?.x ?? 0) + (c.cues[0]?.w ?? 0)) >= GAP);
});

test('a cue that runs to the end is drawn to the span’s end; fades are slopes inside the cue', () => {
  const l = layout({ rows, site, length: 60, pps: 10, measure, cues: [cue('a', 50, 0, '', 'a', 3, 4), cue('b', 0, 2, '', 'b', 5, 5)], acts: [] });
  const [a, b] = l.cues;
  assert.equal(a?.w, 100);
  assert.deepEqual([a?.fadeIn, a?.fadeOut], [30, 40]);
  // Fades longer than the cue share its width.
  assert.ok((b?.fadeIn ?? 0) + (b?.fadeOut ?? 0) <= (b?.w ?? 0));
});

test('names: whole when they fit, cut with … keeping MIN_CHARS, left out below that; every cut one is tipped', () => {
  assert.deepEqual(fit('Ember', 100, measure), { text: 'Ember', cut: false });
  assert.deepEqual(fit('Rain from the ridge', 70, measure), { text: 'Rain from…', cut: true });
  assert.equal([...(fit('Rain from the ridge', (MIN_CHARS + 1) * 7, measure).text ?? '')].length, MIN_CHARS + 1);
  assert.deepEqual(fit('Rain from the ridge', 20, measure), { text: null, cut: true });
  // In the layout: a label never reaches the next cue in its lane, nor the timeline's end (FX4b, TB28; choice 9).
  const name = 'An evening glow forty characters long xx';
  const l = layout({ rows, site, length: 60, pps: 10, measure, cues: [cue('a', 0, 3, '', name), cue('b', 10, 60, '', name), cue('c', 5, 5.5, '', name)], acts: [] });
  for (const c of l.cues) {
    if (c.label.text) assert.ok(c.x + measure(c.label.text) + 2 * PLATE_PAD <= roomOf(l, c) + 0.5, `${c.key}'s label runs over the next cue or the end`);
    assert.equal(c.label.cut, c.label.text !== name, `${c.key} is tipped when cut`);
  }
});

/** roomOf is where a cue's name must stop: its own end at least; past it, the next cue's reach in its lane, less the gap, or the timeline's end. */
function roomOf(l: ReturnType<typeof layout>, c: ReturnType<typeof layout>['cues'][number]): number {
  const next = l.cues.filter((o) => o.row === c.row && o.lane === c.lane && o.hitX > c.x).map((o) => o.hitX - NAME_GAP);
  return Math.max(c.x + c.w, Math.min(l.width, ...next));
}

test('a name that does not fit its cue runs on into empty room in its lane, never over another cue (FX4b, TB28)', () => {
  const name = 'Lanterns along the fence';
  for (const [what, cues, key, want] of [
    ['empty room after it: the whole name', [cue('a', 0, 2, '', name)], 'a', name],
    ['the next cue close by: cut before it', [cue('a', 0, 2, '', name), cue('b', 6, 20, '', 'Moths')], 'a', fit(name, 60 - NAME_GAP - 2 * PLATE_PAD, measure).text],
    ['at the timeline\'s end: cut there', [cue('a', 57, 58, '', name)], 'a', fit(name, 600 - 570 - 2 * PLATE_PAD, measure).text],
    ['fits its own cue: as before', [cue('a', 0, 40, '', name)], 'a', name],
  ] as const) {
    const l = layout({ rows, site, length: 60, pps: 10, measure, cues: [...cues], acts: [] });
    assert.equal(l.cues.find((c) => c.key === key)?.label.text ?? null, want, what);
  }
});

test('acts along the top: one after another, their names fitted the same way', () => {
  const acts: TimelineAct[] = [{ key: 'a1', name: 'Lanterns up', at: 0, end: 40 }, { key: 'a2', name: 'The stalls open', at: 40, end: 80 }, { key: 'a3', name: 'Closing bells', at: 80, end: 0 }];
  const l = layout({ rows, site, length: 120, pps: 2, measure, cues: [], acts });
  assert.deepEqual(l.acts.map((a) => [a.x, a.w]), [[0, 80], [80, 80], [160, 80]]);
  assert.deepEqual(l.acts.map((a) => a.label.text), ['Lanterns…', 'The stal…', 'Closing…']);
});

test('the ruler: a step whose marks are far enough apart, marks over the whole span', () => {
  assert.equal(stepOf(100), 1);
  assert.equal(stepOf(10), 10);
  assert.equal(stepOf(1), 120);
  const l = layout({ rows, site, length: 360, pps: 2, measure, cues: [], acts: [] });
  assert.equal(l.ticks[1]?.text, '1:00');
  assert.equal(l.ticks.at(-1)?.text, '6:00');
  assert.equal(l.width, 720);
});

test('clock text', () => {
  assert.equal(clockText(0), '0:00');
  assert.equal(clockText(65), '1:05');
  assert.equal(clockText(72.46, true), '1:12.4');
  assert.equal(clockText(3725), '1:02:05');
  assert.equal(clockText(-3), '0:00');
});

test('zoom: from the whole show fitted, in steps, to a second MAX_PPS wide; time at a point', () => {
  assert.equal(fitPps(1200, 120), 10);
  const all = zooms(1200, 120);
  assert.equal(all[0], 1);
  assert.ok(fitPps(1200, 120) * (all.at(-1) ?? 0) >= 240, 'the deepest draws a second at least MAX_PPS wide');
  assert.ok(fitPps(1200, 120) * (all.at(-2) ?? 0) < 240, 'and no step past it');
  assert.equal(zoomStep(1200, 120, 1, 1), 1.5);
  assert.equal(zoomStep(1200, 120, 1, -1), 1, 'out of the whole show stays there');
  assert.equal(zoomStep(1200, 120, all.at(-1) ?? 0, 1), all.at(-1), 'in past the deepest stays there');
  assert.equal(zoomStep(1200, 120, 5, -1), 4, 'between two steps, out goes to the one below');
  assert.equal(timeAt(250, 10, 120), 25);
  assert.equal(timeAt(-5, 10, 120), 0);
  assert.equal(timeAt(5000, 10, 120), 120);
});

test('the thirty-act show at its worst: every zoom, no cue covers another and no name runs over another cue', () => {
  // Thirty acts of 12 s, four cues each across the rows, one 1.5 s cue with a long name, as the large site's show has.
  const cues: TimelineCue[] = [];
  const acts: TimelineAct[] = [];
  const places = ['', 'loft', 'porch', 'gate', 'shed'];
  for (let a = 0; a < 30; a++) {
    const t = a * 12;
    acts.push({ key: `a${a}`, name: `Act ${a + 1}`, at: t, end: t + 12 });
    cues.push(cue(`g${a}`, t, t + 12, '', `act-${a}-ground`));
    cues.push(cue(`w${a}`, t + 1, t + 11, places[(a % 4) + 1] as string, `act-${a}-wave`, 1, 1));
    cues.push(cue(`r${a}`, t + 3, t + 11, places[((a + 1) % 4) + 1] as string, `act-${a}-run`));
    cues.push(cue(`s${a}`, t + 6, t + 12, '', `act-${a}-spark`));
  }
  cues.push(cue('flash', 177, 178.5, '', 'act-15-every-lantern-flashes-at-once'));
  for (const room of [1440 - 180, 1024 - 180]) {
    for (const z of zooms(room, 360)) {
      const l = layout({ rows, site, length: 360, pps: fitPps(room, 360) * z, measure, cues, acts });
      assert.deepEqual(overlaps(l.cues), [], `cues overlap at ${room} px, zoom ${z}`);
      // Review 2, S2: every cue's button is a target, and no two overlap; the cue keeps its real length drawn.
      for (const c of l.cues) assert.ok(c.hitW >= HIT_W && c.hitX <= c.x && c.hitX + c.hitW >= c.x + c.w, `${c.key}'s button at zoom ${z}`);
      assert.deepEqual(overlaps(l.cues.map((c) => ({ ...c, x: c.hitX, w: c.hitW }))), [], `buttons overlap at ${room} px, zoom ${z}`);
      const flash = l.cues.find((c) => c.key === 'flash');
      assert.equal(flash?.w, Math.max(Math.round(178.5 * l.pps) - Math.round(177 * l.pps), MIN_W), 'the flash cue drawn at its length');
      for (const c of l.cues) if (c.label.text) assert.ok(c.x + measure(c.label.text) + 2 * PLATE_PAD <= roomOf(l, c) + 0.5, `${c.key}'s name runs over another cue at zoom ${z}`);
      assert.deepEqual(overlaps(l.acts.map((a) => ({ ...a, y: 0, h: 1 }))), [], 'acts overlap');
    }
  }
});

test('a typed time', async () => {
  const { parseClock } = await import('./timeline.ts');
  for (const [s, want] of [['1:05.4', 65.4], ['65', 65], ['0:00', 0], ['1:02:05', 3725], [' 2:30 ', 150], ['1:75', null], ['abc', null], ['-3', null], ['', null], ['1.26', 1.3]] as const) {
    assert.equal(parseClock(s), want, s);
  }
});

test('a new cue is named for its look, the first name free', async () => {
  const { cueNameFor } = await import('./timeline.ts');
  assert.equal(cueNameFor('Plum dusk', []), 'Plum dusk');
  assert.equal(cueNameFor('Plum dusk', ['Plum dusk', 'Plum dusk 2']), 'Plum dusk 3');
  assert.equal(cueNameFor('St. Elmo', []), 'St Elmo', 'no dot');
  assert.equal([...cueNameFor('x'.repeat(80), [])].length, 55);
  assert.equal(cueNameFor('...', []), 'Cue');
});

test('adding or taking out one cue moves no other cue to another lane (FX4, T23)', () => {
  const lanes = (l: ReturnType<typeof layout>) => Object.fromEntries(l.cues.map((c) => [c.key, c.lane]));
  const prevOf = (l: ReturnType<typeof layout>) => new Map(l.cues.map((c) => [c.key, { row: c.row, lane: c.lane }]));
  const at = (cues: ReturnType<typeof cue>[], prev?: ReturnType<typeof prevOf>) => layout({ rows, site, length: 60, pps: 10, measure, cues, acts: [], prev });
  // a and b overlap (two lanes); c after both, in the first lane.
  const before = at([cue('a', 0, 20), cue('b', 5, 25), cue('c', 30, 40)]);
  assert.deepEqual(lanes(before), { a: 0, b: 1, c: 0 });
  // Added early and long: packed afresh it would push a, b and c down; remembered, each stays and the new cue goes below.
  const added = at([cue('n', 0, 45), cue('a', 0, 20), cue('b', 5, 25), cue('c', 30, 40)], prevOf(before));
  assert.deepEqual(lanes(added), { n: 2, a: 0, b: 1, c: 0 }, 'the others where they were');
  assert.notEqual(JSON.stringify(lanes(at([cue('n', 0, 45), cue('a', 0, 20), cue('b', 5, 25), cue('c', 30, 40)]))), JSON.stringify(lanes(added)), 'packed afresh, they would move');
  // a taken out: b stays in its lane, the one above left empty until the person next reorders.
  const taken = at([cue('n', 0, 45), cue('b', 5, 25), cue('c', 30, 40)], prevOf(added));
  assert.deepEqual(lanes(taken), { n: 2, b: 1, c: 0 }, 'b and c stay');
  // A cue moved onto another's time takes the first lane free for it; the others stay.
  const moved = at([cue('n', 0, 45), cue('b', 5, 25), cue('c', 6, 16)], prevOf(taken));
  assert.deepEqual(lanes(moved), { n: 2, b: 1, c: 0 }, 'c, moved, fits its own lane still');
  const clash = at([cue('n', 0, 45), cue('b', 5, 25), cue('c', 7, 17)], new Map([['n', { row: 'everything', lane: 2 }], ['b', { row: 'everything', lane: 1 }], ['c', { row: 'everything', lane: 1 }]]));
  assert.deepEqual(lanes(clash), { n: 2, b: 1, c: 0 }, 'one that no longer fits its lane takes the first free');
});

test('a show is drawn at least as wide as the scale it opened with, its length or not (FX4, T22; review 1, M5)', () => {
  const l = layout({ rows, site, length: 0, pps: 10, measure, cues: [cue('a', 0, 10)], acts: [], minSpan: 60 });
  assert.equal(l.span, 60, 'the scale, not the cue and its tail');
  assert.equal(layout({ rows, site, length: 0, pps: 10, measure, cues: [cue('a', 0, 50)], acts: [], minSpan: 60 }).span, 80, 'past it, the show and its tail');
  const first = layout({ rows, site, length: 10, pps: 10, measure, cues: [cue('a', 0, 10)], acts: [], minSpan: 60 });
  assert.deepEqual([first.span, first.width], [60, 600], 'a first cue of ten seconds: the scale, so the room after it takes a drop');
  assert.equal(layout({ rows, site, length: 90, pps: 10, measure, cues: [], acts: [], minSpan: 60 }).span, 90, 'longer than the scale: its length');
});

test('a cue added or moved comes into view by its start, what is before it kept in sight (FX4b, TB21)', () => {
  for (const [name, x0, left, view, want] of [
    ['its start in view: nothing moves, though it runs off the right', 300, 0, 800, null],
    ['its start past the right: brought to a quarter in', 1200, 0, 800, 1000],
    ['its start before the left: brought to a quarter in', 100, 600, 800, 0],
    ['at the very start: the rows at their start', 0, 400, 800, 0],
    ['at the right edge, inside the margin: brought in', 795, 0, 800, 595],
  ] as const) assert.equal(scrollToStart(x0, left, view), want, name);
});
