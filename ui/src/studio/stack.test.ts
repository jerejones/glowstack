// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { HouseLook, Site, TryOn, TryOnLook } from '../api/types.gen.ts';
import { cellForm, cellsOf, hiddenRows, keyOnOneLine, keyRow, mostOf, columnOfStrip, columnsOf, minutesLeft, model, nextZoneStart, pillCounts, placeFor, seenThrough, sheerOf } from './stack.ts';

// A small fictional site: two zones (shed, porch), five strips, one place
// (gate) across both zones, one strip in no zone, and one strip not wired.
const strip = (id: string, first: number, last: number, condition: Site['strips'] extends (infer S)[] | null ? S extends { condition: infer C } ? C : never : never = 'working') =>
  ({ id, name: id, place: id, controller: 0, first, last, lights: last - first + 1, dead: 0, length: 1, condition, drawn: true, zone: '', ladder: null }) as NonNullable<Site['strips']>[number];

const site: Pick<Site, 'columns' | 'zones' | 'strips' | 'places'> = {
  strips: [strip('eave', 0, 9), strip('ridge', 10, 19, 'not_wired'), strip('gate', 20, 29), strip('rail', 30, 39), strip('lamp', 40, 49)],
  columns: [
    { place: 'eave', name: 'Eave', strips: [0] },
    { place: 'ridge', name: 'Ridge', strips: [1] },
    { place: 'gate', name: 'Gate', strips: [2] },
    { place: 'rail', name: 'Rail', strips: [3] },
    { place: 'lamp', name: 'Lamp', strips: [4] },
  ],
  zones: [
    { id: 'shed', name: 'Shed', place: 'shed', strips: [0, 1, 2], columns: [{ place: 'eave', name: 'Eave', strips: [0] }, { place: 'ridge', name: 'Ridge', strips: [1] }, { place: 'gate', name: 'Gate', strips: [2] }] },
    { id: 'porch', name: 'Porch', place: 'porch', strips: [2, 3], columns: [{ place: 'gate', name: 'Gate', strips: [2] }, { place: 'rail', name: 'Rail', strips: [3] }] },
  ],
  places: [{ id: 'everything', name: 'Everything', everything: true, lights: 50, spans: [[0, 49]], strips: null, partial: null, zones: null }],
};

const where = (ids: string[], spans: [number, number][], name = ids.join(', ')): HouseLook['place'] => ({
  targets: ids.map((id) => ({ id, name: id[0]?.toUpperCase() + id.slice(1), listed: true })),
  except: [],
  name,
  spans,
  lights: spans.reduce((n, [a, b]) => n + b - a + 1, 0),
});

function look(id: string, w: HouseLook['place'], extra: Partial<HouseLook> = {}): HouseLook {
  return {
    id, name: id, look: id, pattern: 'solid', place: w, travel: '', brightness: 0.6, settings: {}, values: {}, pitch: 0.03, until: null, owner: 'screen',
    started: '', changed_by: null, changed_at: null, line: '', tags: [], main: [], travel_kind: 'flow', moves: false,
    see_through: { mode: 'off', amount: 1, gaps: false }, described: true, showing: 'all', hidden_by: null,
    cells: cellsOf(w.spans, [[[0, 9]], [[10, 19]], [[20, 29]], [[30, 39]], [[40, 49]]]), covered: null, not_showing: null, about: null as never, ...extra,
  } as HouseLook;
}

test('columns: each zone’s own, a place across zones under each, then the columns in no zone', () => {
  const { cols, zones } = columnsOf(site);
  assert.deepEqual(cols.map((c) => c.key), ['shed/eave', 'shed/ridge', 'shed/gate', 'porch/gate', 'porch/rail', 'lamp']);
  assert.deepEqual(cols.map((c) => c.at), [0, 1, 2, 2, 3, 4], 'a column is counted by the document’s column');
  assert.deepEqual(zones.map((z) => [z.name, z.from, z.span]), [['Shed', 0, 3], ['Porch', 3, 2]]);
  assert.deepEqual(cols.map((c) => c.first), [false, false, false, true, false, true]);
  assert.deepEqual(cols.map((c) => c.unwired), [false, true, false, false, false, false]);
  // A site with no zones: its columns, and no headings.
  const flat = columnsOf({ ...site, zones: [] });
  assert.equal(flat.zones.length, 0);
  assert.deepEqual(flat.cols.map((c) => c.key), ['eave', 'ridge', 'gate', 'rail', 'lamp']);
  // The strips topic's condition wins over the document's.
  assert.equal(columnsOf(site, [{ id: 'ridge', condition: 'working', answers: true, sending: true }]).cols[1]?.unwired, false);
});

test('cells from a look’s lights: on, part, off', () => {
  const r: [number, number][][] = [[[0, 9]], [[10, 19]]];
  assert.deepEqual(cellsOf([[0, 9]], r), ['on', 'off']);
  assert.deepEqual(cellsOf([[5, 14]], r), ['part', 'part']);
  assert.deepEqual(cellsOf(null, r), ['off', 'off']);
});

test('rows: newest on top, covered by a newer look, hatched where not wired, a gap inside the bar, a see-through band', () => {
  const top = look('top', where(['eave'], [[0, 9]]), { covered: ['none', 'none', 'none', 'none', 'none'] });
  const sheer = look('sheer', where(['rail'], [[30, 39]]), { see_through: { mode: 'mixes', amount: 0.5, gaps: false }, covered: ['none', 'none', 'none', 'none', 'none'] });
  const split = look('split', where(['eave', 'gate'], [[0, 9], [20, 29]]), { covered: ['all', 'none', 'none', 'none', 'none'] });
  const all = look('all', where(['everything'], [[0, 49]], 'Everything'), { covered: ['all', 'none', 'part', 'none', 'none'] });
  const m = model({ site, house: [top, sheer, split, all], tryon: null, now: 0 });
  assert.equal(m.trying, false);
  assert.deepEqual(m.rows.map((r) => r.key), ['top', 'sheer', 'split', 'all']);
  const marks = (k: string) => m.rows.find((r) => r.key === k)?.cells.map((c) => c.mark);
  assert.deepEqual(marks('top'), ['lit', 'empty', 'empty', 'empty', 'empty', 'empty']);
  assert.deepEqual(marks('split'), ['covered', 'hatched', 'lit', 'lit', 'empty', 'empty'].map((x, i) => (i === 1 ? 'gap' : x)), 'the ridge between its two places is a gap');
  assert.deepEqual(marks('all'), ['covered', 'hatched', 'lit', 'lit', 'lit', 'lit'], 'partly covered still shows');
  assert.equal(m.rows[1]?.sheer, true);
  assert.equal(m.rows[3]?.place, 'Everything');
  // The result: the top look that is not see-through, hatched where not wired.
  assert.deepEqual(m.result.map((r) => [r.mark, r.row]), [['lit', 'top'], ['hatched', 'all'], ['lit', 'split'], ['lit', 'split'], ['lit', 'all'], ['lit', 'all']]);
  assert.deepEqual(m.key, ['covered', 'level', 'notWired', 'gap'], 'a look below full is on the screen: its mark is named (SB28)');
});

test('a try-on: its new look on top under its own heading, an edit in place, and After you put it on', () => {
  const a = look('a', where(['eave'], [[0, 9]]), { covered: ['none', 'none', 'none', 'none', 'none'] });
  const b = look('b', where(['gate', 'rail'], [[20, 39]]), { covered: ['none', 'none', 'none', 'none', 'none'] });
  const fresh: TryOnLook = { item: 'n1', name: 'New', look: 'new', pattern: 'solid', place: where(['everything'], [[0, 49]], 'Everything'), settings: {}, values: {}, pitch: 0.03, see_through: { mode: 'off', amount: 1, gaps: false }, brightness: 0.7, lifetime: null, ends: null, sets: [] };
  const edit: TryOnLook = { item: 'eb', edit: 'b', name: 'b', look: 'b', pattern: 'solid', place: where(['rail'], [[30, 39]]), settings: {}, values: {}, pitch: 0.03, see_through: { mode: 'off', amount: 1, gaps: false }, brightness: 0.3, lifetime: null, ends: null, sets: ['brightness'] };
  const tryon: TryOn = { version: '1', looks: [fresh, edit], dark: [], also: [], over: [] };
  const m = model({ site, house: [a, b], tryon, now: 0 });
  assert.equal(m.trying, true);
  assert.deepEqual(m.rows.map((r) => [r.key, r.section]), [['n1', 'try'], ['a', 'house'], ['b', 'house']], 'an edit stays in its place');
  const rb = m.rows[2];
  assert.equal(rb?.percent, 30, 'the edit’s value, as it will be');
  assert.equal(rb?.edit?.item, 'eb');
  assert.deepEqual(rb?.cells.map((c) => c.mark), ['empty', 'empty', 'empty', 'empty', 'covered', 'empty'], 'the edit’s place; covered by the new look');
  assert.deepEqual(m.rows[0]?.cells.map((c) => c.mark), ['lit', 'ghost', 'lit', 'lit', 'lit', 'lit'], 'the look tried on is drawn faintly where not wired');
  assert.deepEqual(m.result.map((r) => r.mark), ['lit', 'ghost', 'lit', 'lit', 'lit', 'lit']);
  assert.ok(m.result.every((r) => r.row === 'n1'));
  assert.deepEqual(m.key, ['covered', 'level', 'tryingOn']);
});

test('review 1, M3: a try-on is see-through as the server reads it, never as the look on the house it changes', () => {
  const a = look('a', where(['eave'], [[0, 9]]), { covered: ['none', 'none', 'none', 'none', 'none'] });
  const sparkle: TryOnLook = { item: 'n1', name: 'Sparkle', look: '', pattern: 'sparkle', place: where(['eave'], [[0, 9]]), settings: {}, values: { blend: 'over', opacity: 1 }, pitch: 0.03, see_through: { mode: 'mixes', amount: 1, gaps: true }, brightness: 1, lifetime: null, ends: null, sets: [] };
  const edit: TryOnLook = { ...sparkle, item: 'ea', edit: 'a', name: 'a', pattern: 'solid', see_through: { mode: 'adds', amount: 1, gaps: false }, sets: ['blend'] };
  const m = model({ site, house: [a], tryon: { version: '1', looks: [sparkle, edit], dark: [], also: [], over: [] }, now: 0 });
  assert.equal(m.rows[0]?.sheer, true, 'a sparkle over what is under it, whose values alone (over, full) read as covering');
  assert.equal(m.rows[1]?.sheer, true, 'the edit adds, though the look on the house covers');
  assert.equal(seenThrough({ see_through: { mode: 'off', amount: 1, gaps: false }, values: { blend: 'add' } }), false, 'the server\'s reading wins over the values');
  assert.equal(seenThrough({ see_through: null, values: { blend: 'add', opacity: 1 } }), true, 'not inspected: from its values');
});

test('a look that leaves gaps, or mixes, is see-through', () => {
  assert.equal(sheerOf({}, false), false);
  assert.equal(sheerOf({ blend: 'over', opacity: 1 }, true), true);
  assert.equal(sheerOf({ blend: 'over', opacity: 0.5 }, false), true);
  assert.equal(sheerOf({ blend: 'add', opacity: 1 }, false), true);
  assert.equal(sheerOf({ blend: 'replace', opacity: 1 }, true), false);
});

test('minutes left, the strip’s column, and the pills', () => {
  assert.equal(minutesLeft(null, 0), null);
  assert.equal(minutesLeft(new Date(9 * 60000 - 1).toISOString(), 0), '9 min left');
  assert.equal(minutesLeft(new Date(-1).toISOString(), 0), null);
  // S14: ten minutes asked, read ten seconds late on a clock that is itself a little behind the server's: never 11.
  assert.equal(minutesLeft(new Date(600_000).toISOString(), -10_000), '10 min left');
  assert.equal(minutesLeft(new Date(600_000).toISOString(), 0), '10 min left');
  assert.equal(minutesLeft(new Date(3_600_000).toISOString(), -10_000), '1 h left');
  const { cols } = columnsOf(site);
  assert.equal(columnOfStrip(cols, 3), 4);
  assert.equal(columnOfStrip(cols, 9), -1);
  // Six columns 64 px apart, 200 px in view from 64: one before, two after.
  assert.deepEqual(pillCounts([0, 64, 128, 192, 256, 320], 60, 64, 264), { before: 1, after: 2 });
  assert.equal(nextZoneStart([0, 200, 400], 0, 'after'), 200);
  assert.equal(nextZoneStart([0, 200, 400], 400, 'after'), null);
  assert.equal(nextZoneStart([0, 200, 400], 400, 'before'), 200);
  assert.equal(nextZoneStart([0, 200, 400], 250, 'before'), 200);
  assert.equal(nextZoneStart([0, 200, 400], 0, 'before'), 0);
});

test('a look dropped on a strip goes on the smallest named place that holds the strip', () => {
  const rung = (place: string, strip = false) => ({ place, name: place, also: null, lights: 1, ...(strip ? { strip: true } : {}) });
  const strips = [
    { ...site.strips?.[0], ladder: [rung('run:eave', true), rung('eave'), rung('shed'), rung('everything')] },
    { ...site.strips?.[1], ladder: null },
  ] as NonNullable<Site['strips']>;
  assert.equal(placeFor({ strips }, 0), 'eave', 'the first rung that is not the strip itself');
  assert.equal(placeFor({ strips }, 1), 'ridge', 'no ladder: the strip\'s own place');
  assert.equal(placeFor({ strips }, null), null, 'dropped on no strip');
  assert.equal(placeFor({ strips }, 9), null, 'no such strip');
});


// S9: the heading while trying on names the place a new look goes on and what is on there now; "everything" only of a
// look on every place; an edit is said to change in its place. From the bars: shares a column means under it.
test('the try-on heading names its place and what it goes on top of there (S9)', async () => {
  const { tryLine } = await import('./stack.ts');
  const { WORDS } = await import('./words.ts');
  const cell = (m: string) => ({ mark: m, part: false }) as never;
  const row = (key: string, name: string, place: string, section: 'try' | 'house', marks: string[], edit = false) =>
    ({ key, id: section === 'house' ? key : null, name, place, section, edit: edit ? ({} as never) : null, cells: marks.map(cell) }) as never;
  const ember = row('h1', 'Ember', 'Shed', 'house', ['lit', 'lit', 'empty', 'empty']);
  const tide = row('h2', 'Tide breath', 'Fence', 'house', ['empty', 'empty', 'lit', 'covered']);
  const rows: [string, never[], string][] = [
    ['everything', [row('t', 'White', 'Everything', 'try', ['lit', 'lit', 'lit', 'hatched']), ember], 'White will go on top of everything and cover it.'],
    ['one place, over one look', [row('t', 'White', 'Porch', 'try', ['empty', 'lit', 'empty', 'empty']), ember, tide], 'White will go on Porch, on top of Ember there.'],
    ['nothing there', [row('t', 'White', 'Gate', 'try', ['empty', 'empty', 'empty', 'empty']), ember], 'White will go on Gate, where nothing else is on.'],
    ['over two, a gap not counted', [row('t', 'White', 'Shed and Fence', 'try', ['lit', 'gap', 'empty', 'lit']), ember, tide], 'White will go on Shed and Fence, on top of Ember and Tide breath there.'],
    ['a new look and an edit', [row('t', 'White', 'Porch', 'try', ['empty', 'lit', 'empty', 'empty']), row('h1', 'Ember', 'Shed', 'house', ['lit', 'lit', 'empty', 'empty'], true)], 'White will go on Porch, on top of Ember there. Ember will change in its place.'],
  ];
  for (const [name, rs, want] of rows) assert.equal(tryLine(rs as never, WORDS.tryLine), want, name);
});

// S8, S22: a column puts out the house's dimmer times its zone's; a swatch is drawn in proportion above a floor; the
// Dimmers button names a zone that is off or lower than the house.
test('what a column puts out, how strongly a swatch is drawn, and what Dimmers says (S8, S22)', async () => {
  const { outputOf, swatchLevel, dimmersSay, SWATCH_FLOOR } = await import('./stack.ts');
  const d = { house: { level: 0.8 }, zones: [{ zone: 'shed', name: 'Shed', level: 0 }, { zone: 'tower', name: 'Tower', level: 0.5 }, { zone: 'porch', name: 'Porch', level: 1 }] };
  assert.equal(outputOf({ zone: 'shed' }, d), 0);
  assert.equal(outputOf({ zone: 'tower' }, d), 0.4);
  assert.equal(outputOf({ zone: 'porch' }, d), 0.8);
  assert.equal(outputOf({ zone: null }, d), 0.8);
  assert.equal(outputOf({ zone: 'shed' }, null), 1);
  assert.equal(swatchLevel(1), 1);
  assert.equal(swatchLevel(0), SWATCH_FLOOR);
  assert.ok(swatchLevel(0.49) < swatchLevel(1) - 0.3 && swatchLevel(0.49) > SWATCH_FLOOR, 'half reads darker than full, and above the floor');
  const pct = (l: number) => `${Math.round(l * 100)}%`;
  const rows: [string, Parameters<typeof dimmersSay>[0], string][] = [
    ['none', null, 'Dimmers · 100%'],
    ['all at the house', { house: { level: 0.77 }, zones: [{ zone: 'a', name: 'Street', level: 1 }] }, 'Dimmers · 77%'],
    ['one off', { house: { level: 0.77 }, zones: [{ zone: 'a', name: 'Street', level: 0 }] }, 'Dimmers · 77% · Street off'],
    ['one lower', { house: { level: 0.77 }, zones: [{ zone: 'a', name: 'Street', level: 0.4 }] }, 'Dimmers · 77% · Street 40%'],
    ['higher is not said', { house: { level: 0.5 }, zones: [{ zone: 'a', name: 'Street', level: 0.9 }] }, 'Dimmers · 50%'],
    ['two off, two lower', d && { house: { level: 1 }, zones: [{ zone: 'a', name: 'A', level: 0 }, { zone: 'b', name: 'B', level: 0 }, { zone: 'c', name: 'C', level: 0.3 }, { zone: 'd', name: 'D', level: 0.6 }] }, 'Dimmers · 100% · 2 zones off · 2 zones lower'],
  ];
  for (const [name, dd, want] of rows) assert.equal(dimmersSay(dd, pct), want, name);
});

// S1: a row whose look does not show carries its reason and "Why?", chosen or not; a covered look's is the stack's.
test('a row says why its look does not show (S1)', async () => {
  const { whyLine } = await import('./stack.ts');
  const w = { notShowing: (t: string) => `Not showing: ${t}`, notWired: 'Its places are not wired yet', partDark: (t: string, known: boolean) => `${t}: part ${known ? 'dark' : 'unknown'}` };
  const ns = (step: string, cause: string, text = 'x') => ({ showing: 'none', not_showing: { step, cause, text }, cant_light: null }) as never;
  // A look that shows in part, some of its lights unable to light (S-F1): its line from cant_light.
  const part = (step: string, text: string) => ({ showing: 'part', not_showing: null, cant_light: { step, cause: 'not_answering', text } }) as never;
  assert.deepEqual(whyLine(part('strips', 'A controller is not answering'), w), { words: 'A controller is not answering: part dark', tone: 'warn' });
  assert.deepEqual(whyLine(part('controllers', 'Not known yet'), w), { words: 'Not known yet: part unknown', tone: 'warn' });
  assert.equal(whyLine({ showing: 'all', not_showing: null, cant_light: null } as never, w), null);
  assert.deepEqual(whyLine(ns('dimmers', 'zero', 'Shed is at 0%'), w), { words: 'Not showing: Shed is at 0%', tone: 'warn' });
  assert.deepEqual(whyLine(ns('strips', 'not_wired'), w), { words: 'Its places are not wired yet', tone: 'plain' });
  assert.equal(whyLine(ns('look', 'covered'), w), null);
});

// S12: a cut name keeps its last word whole, so neighbors that differ only at the end stay apart.
test('a cut place name keeps its start and its last word (S12)', async () => {
  const { cutName } = await import('./stack.ts');
  const upTo = (n: number) => (t: string) => t.length <= n;
  assert.equal(cutName('Shed eave', upTo(20)), 'Shed eave', 'whole when it fits');
  assert.equal(cutName('Gate path east', upTo(12)), 'Gate p… east');
  assert.equal(cutName('Gate path west', upTo(12)), 'Gate p… west', 'apart from its neighbor');
  assert.equal(cutName('Far west fence sections past the cart gate', upTo(20)), 'Far west fence… gate');
  assert.equal(cutName('Courtyard', upTo(6)), 'Court…', 'one word: its start');
  assert.equal(cutName('Upper extraordinarily', upTo(10)), 'Upper ext…', 'a last word too long for any start: the start alone');
});

// S38: a look covered everywhere is on, and hidden, and says under what.
test('Looks says a look covered everywhere is on and hidden (S38)', async () => {
  const { onWords } = await import('./stack.ts');
  const w = { on: 'On the house now', hidden: (u: string) => (u ? `On, hidden under ${u}` : 'On, hidden') };
  assert.equal(onWords([], w), null);
  assert.equal(onWords([{ showing: 'all', hidden_by: null }], w), 'On the house now');
  assert.equal(onWords([{ showing: 'part', hidden_by: [{ id: '2', name: 'Ember' }] }], w), 'On the house now', 'partly hidden still shows');
  assert.equal(onWords([{ showing: 'hidden', hidden_by: [{ id: '2', name: 'Ember' }] }], w), 'On, hidden under Ember');
  assert.equal(onWords([{ showing: 'hidden', hidden_by: [{ id: '2', name: 'Ember' }] }, { showing: 'all', hidden_by: null }], w), 'On the house now', 'one of it shows');
});

// S46: a quick light is drawn in its own color, never its pattern's default picture; a saved look has none.
test('a look with no saved picture is drawn in its own color (S46)', async () => {
  const { ownColor } = await import('./stack.ts');
  assert.equal(ownColor({ look: '', values: { color: '#ffffff' } }), '#ffffff');
  assert.equal(ownColor({ look: 'harvest', values: { color: '#ffffff' } }), null);
  assert.equal(ownColor({ look: '', values: { colors: ['#ff0000'] } }), null);
});

test('FX2b, SB28: a covered cell and a dimmed one are told by their form: covered is faded and dotted, below full has a bar as long as its level', () => {
  const rows: [Parameters<typeof cellForm>[0], number, ReturnType<typeof cellForm>][] = [
    ['lit', 100, { faded: false, dotted: false, level: null }],
    ['lit', 50, { faded: false, dotted: false, level: 0.5 }],
    ['covered', 100, { faded: true, dotted: true, level: null }],
    ['covered', 40, { faded: true, dotted: true, level: 0.4 }],
    ['ghost', 30, { faded: false, dotted: false, level: 0.3 }],
    ['hatched', 50, { faded: false, dotted: false, level: null }],
    ['gap', 50, { faded: false, dotted: false, level: null }],
    ['empty', 50, { faded: false, dotted: false, level: null }],
    ['lit', 0, { faded: false, dotted: false, level: 0 }],
  ];
  for (const [mark, pct, want] of rows) assert.deepEqual(cellForm(mark, pct), want, `${mark} at ${pct}%`);
});

test('FX2b, SB23 (review 1, M5): a look said to show on most of the house only where it is known to show there', () => {
  const rows = [{ key: 'b', name: 'Newer', showing: 'all' }, { key: 'a', name: 'Older', showing: 'part' }];
  const lit = (row: string, dark = false) => ({ row, mark: 'lit' as const, dark });
  assert.equal(mostOf(rows, [lit('a'), lit('a'), lit('b')]), 'Older', 'more than half, lit, known to show');
  assert.equal(mostOf(rows, [lit('a'), lit('b'), { row: null, mark: 'empty' as const }]), null, 'a tie: none');
  assert.equal(mostOf(rows, [lit('a'), lit('a'), lit('b'), lit('b'), { row: 'a', mark: 'hatched' as const }]), null, 'the largest under half: none');
  assert.equal(mostOf(rows, [{ row: 'a', mark: 'hatched' as const }, { row: 'a', mark: 'hatched' as const }, lit('b')]), null, 'not wired yet does not show');
  assert.equal(mostOf(rows, [lit('a', true), lit('a', true), lit('b')]), null, 'a dimmer at 0%: dark, not shown');
  assert.equal(mostOf([{ key: 'a', name: 'Older', showing: 'unknown' }], [lit('a'), lit('a')]), null, 'not known: nothing claimed');
  assert.equal(mostOf(rows, []), null, 'nothing on');
});

// FX2b, SB10: a name that would fit at the header's height is read whole: a one-word name is broken with a hyphen into
// the lines above it, and a short two-word name keeps its first word, before anything is cut.
test('a place name is broken with a hyphen before it is cut (SB10)', async () => {
  const { cutName, SHY } = await import('./stack.ts');
  // A column `w` letters wide and three lines high: words wrap at spaces, and at a soft hyphen (which draws a "-").
  const lines = (w: number, n = 3) => (t: string) => {
    const pieces = t.split(' ').flatMap((word) => {
      const parts = word.split(SHY);
      return parts.map((p, i) => (i < parts.length - 1 ? `${p}-` : p));
    });
    let count = 1;
    let at = 0;
    for (const p of pieces) {
      if (p.length > w) return false;
      if (at === 0) at = p.length;
      else if (at + 1 + p.length <= w) at += 1 + p.length;
      else [count, at] = [count + 1, p.length];
    }
    return count <= n;
  };
  assert.equal(cutName('Windmill', lines(6)), `Wind${SHY}mill`, 'one word: whole, on two lines');
  assert.equal(cutName('Timber pergola', lines(6)), `Timber per${SHY}gola`, 'a short two-word name keeps its first word');
  assert.equal(cutName('Shed eave', lines(6)), 'Shed eave', 'whole when it fits');
  assert.equal(cutName('Greenhouse path', lines(6)), `Green${SHY}house path`, 'whole on three lines');
  assert.equal(cutName('Far west fence sections past the cart gate', lines(8)), 'Far west fence se… gate', 'a name too long for three lines is still cut, its last word whole');
});

test('FX2d, SC3: every row is whole in the rows\' window or counted at the edge it left', () => {
  const win = { top: 100, bottom: 240 };
  const rows = (...b: [number, number][]) => b.map(([top, bottom]) => ({ top, bottom }));
  assert.deepEqual(hiddenRows(rows([100, 146], [146, 192], [192, 238]), win), { above: 0, below: 0 }, 'all whole');
  assert.deepEqual(hiddenRows(rows([100, 146], [146, 192], [192, 238], [238, 284]), win), { above: 0, below: 1 }, 'one below, wholly out');
  assert.deepEqual(hiddenRows(rows([120, 166], [166, 212], [212, 258]), win), { above: 0, below: 1 }, 'one cut at the foot');
  assert.deepEqual(hiddenRows(rows([8, 54], [54, 100], [100, 146], [146, 192], [192, 238]), win), { above: 2, below: 0 }, 'two above');
  assert.deepEqual(hiddenRows(rows([80, 126], [126, 172], [172, 218], [218, 264]), win), { above: 1, below: 1 }, 'cut at both edges');
  assert.deepEqual(hiddenRows(rows([60, 300]), win), { above: 0, below: 1 }, 'taller than the window: counted once');
  assert.deepEqual(hiddenRows(rows([100.4, 146], [146, 240.4]), win), { above: 0, below: 0 }, 'half a pixel is in');
  assert.deepEqual(hiddenRows([], win), { above: 0, below: 0 });
});

test('FX2d (K-dense review, N3): a place in two zones is two columns, each with a key of its own', () => {
  const site = {
    columns: [
      { place: 'gates', name: 'Gates', strips: [1, 2] },
      { place: 'west', name: 'West', strips: [3] },
    ],
    zones: [
      { id: 'w', place: 'w', name: 'W', columns: [{ place: 'west', name: 'West' }, { place: 'gates', name: 'Gates' }] },
      { id: 'e', place: 'e', name: 'E', columns: [{ place: 'gates', name: 'Gates' }] },
    ],
    strips: [],
  } as unknown as Parameters<typeof columnsOf>[0];
  const { cols } = columnsOf(site);
  assert.deepEqual(cols.map((c) => c.place), ['west', 'gates', 'gates']);
  // Every list drawn per column keys by the column (Stack.tsx: the names, every row's cells, the result row).
  assert.equal(new Set(cols.map((c) => c.key)).size, cols.length);
});

test('T-main: the key on one row names every mark: whole marks, then "N more"; reserved places only after every mark', () => {
  // Every mark fits: all drawn, then the reserved places that fit after them.
  assert.deepEqual(keyOnOneLine([100, 100], [50, 50], 60, 300, 16), { marks: 2, reserved: 1, ownRow: false });
  assert.deepEqual(keyOnOneLine([100, 100], [50, 50], 60, 400, 16), { marks: 2, reserved: 2, ownRow: false });
  // Not all fit: as many as fit beside "N more", no reserved place, the rest behind it (never dropped).
  assert.deepEqual(keyOnOneLine([200, 180, 130, 150], [], 70, 500, 16), { marks: 2, reserved: 0, ownRow: false });
  assert.deepEqual(keyOnOneLine([200, 180, 130, 150], [60], 70, 690, 16), { marks: 3, reserved: 0, ownRow: false });
  // The last mark is never put behind "1 more" where the last one itself would fit in its place.
  assert.deepEqual(keyOnOneLine([200, 180, 130, 150], [], 70, 708, 16), { marks: 4, reserved: 0, ownRow: false });
  // No room even for one beside "N more": "N more" alone, naming them all.
  assert.deepEqual(keyOnOneLine([200, 180], [], 70, 100, 16), { marks: 0, reserved: 0, ownRow: false });
  // No room even for "N more" alone: a row of its own, every mark and reserved place drawn there.
  assert.deepEqual(keyOnOneLine([200, 180], [60], 70, 50, 16), { marks: 2, reserved: 1, ownRow: true });
});

test('T-main review 1, M1: the Dimmers button\'s words give way, one step at a time, before the key leaves the title\'s row', () => {
  // "N more" has room beside all the words: they stay.
  assert.deepEqual(keyRow([200, 180], [], 70, 520, [200, 120, 60], 16), { marks: 1, reserved: 0, ownRow: false, words: 0 });
  // No room beside them (520 - 440 - 16 < 70): its first two words, and "N more" fits.
  assert.deepEqual(keyRow([200, 180], [], 70, 520, [440, 120, 60], 16), { marks: 1, reserved: 0, ownRow: false, words: 1 });
  // Nothing to shorten in them (900 px, 130%, "Dimmers · 100%"): its level alone beside its icon.
  assert.deepEqual(keyRow([226, 227, 163], [253, 103, 192], 72, 273, [215, 215, 127], 16), { marks: 0, reserved: 0, ownRow: false, words: 2 });
  // Not even then: a row of its own, every mark drawn.
  assert.deepEqual(keyRow([200, 180], [], 70, 200, [190, 150, 140], 16), { marks: 2, reserved: 0, ownRow: true, words: 2 });
});
