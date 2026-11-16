// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { hintFor, barModel, buttonWords, darkFor, listFor, movePins, namesOf, onTop, placeShows, sendOf, sentence, untilOf, wordAt, writeIn } from './bar.ts';
import { read, type Pin } from './reader.ts';
import { one } from './choice.ts';

const SITE = {
  everything: 'everything',
  places: [
    { id: 'everything', name: 'Everything', everything: true, spans: [[0, 999]], lights: 1000 },
    { id: 'shed', name: 'Shed', spans: [[0, 199]], lights: 200 },
    { id: 'shed-eave', name: 'Shed eave', spans: [[0, 99]], lights: 100 },
    { id: 'loft-eave', name: 'Loft eave', spans: [[100, 199]], lights: 100 },
    { id: 'porch', name: 'Porch', spans: [[200, 299]], lights: 100 },
    { id: 'porch-rail', name: 'Porch rail', spans: [[200, 249]], lights: 50 },
  ],
  groups: [{ id: 'group:way-in', name: 'Way in', places: ['porch-rail', 'shed-eave'], spans: [[0, 99], [200, 249]], lights: 150 }],
  zones: [
    { id: 'shed', place: 'shed', name: 'Shed' },
    { id: 'porch', place: 'porch', name: 'Porch' },
  ],
} as unknown as Parameters<typeof namesOf>[0];
const LIBRARY = [
  { id: 'hearth-glow', name: 'Hearth glow', favorite: false },
  { id: 'amber-tide', name: 'Amber tide', favorite: false },
  { id: 'amber-haze', name: 'Amber haze', favorite: true },
  { id: 'night-market', name: 'Night market', favorite: false, show: true },
];
const HOUSE = [
  { id: 'busy-03', name: 'Hearth glow', spans: [[0, 99]] as [number, number][] },
  { id: 'busy-04', name: 'Amber tide', spans: [[200, 299]] as [number, number][] },
];
const NAMES = namesOf(SITE, LIBRARY, HOUSE, null);

test('namesOf: the places in order with their kinds, every group, the quick lights, no shows', () => {
  assert.deepEqual(NAMES.places.map((p) => `${p.name}:${p.kind}${p.dimmer !== undefined ? `:${p.dimmer}` : ''}`), [
    'Everything:everything:', 'Shed:zone:shed', 'Shed eave:place', 'Loft eave:place', 'Porch:zone:porch', 'Porch rail:place', 'Way in:group',
  ]);
  assert.deepEqual(NAMES.looks.map((l) => l.name), ['Hearth glow', 'Amber tide', 'Amber haze', 'White', 'Dark']);
  assert.deepEqual(NAMES.on.map((l) => l.id), ['busy-03', 'busy-04']);
});

test('wordAt: the word the caret is in or just after', () => {
  assert.deepEqual(wordAt('hearth on ea', 12), { start: 10, end: 12 });
  assert.deepEqual(wordAt('hearth on ea', 8), { start: 7, end: 9 });
  assert.equal(wordAt('hearth ', 7), null);
  assert.equal(wordAt('', 0), null);
});

test('the list: places only after "on", favorites first among looks, the reading’s name findable', () => {
  const text = 'hearth on ea';
  const r = read(text, NAMES);
  const l = listFor(text, text.length, NAMES, r);
  assert.ok(l);
  assert.deepEqual(l.looks, []);
  assert.deepEqual(l.places.map((p) => p.name), ['Shed eave', 'Loft eave']);
  assert.deepEqual([l.start, l.end, l.typed], [10, 12, 'ea']);
  const a = listFor('amber', 5, NAMES, read('amber', NAMES));
  assert.deepEqual(a?.looks.map((x) => x.name), ['Amber haze', 'Amber tide'], 'the favorite first, then A to Z');
  // Once the place is read, the list is looks only.
  const p = listFor('porch h', 7, NAMES, read('porch h', NAMES));
  assert.deepEqual([p?.looks.map((x) => x.name), p?.places], [['Amber haze', 'Hearth glow'], []]);
  // After "take off", the looks that are on, in the stack's order.
  const t = listFor('take off a', 10, NAMES, read('take off a', NAMES));
  assert.deepEqual(t?.looks.map((x) => `${x.kind}:${x.id}`), ['on:busy-04']);
  assert.equal(listFor('undo', 4, NAMES, read('undo', NAMES)), null);
});

test('Tab writes the name in and pins it; the reader then reads it as that name', () => {
  const text = 'hearth on ea';
  const w = writeIn(text, [], { start: 10, end: 12 }, { kind: 'place', id: 'loft-eave', name: 'Loft eave' });
  assert.equal(w.text, 'hearth on Loft eave ');
  assert.deepEqual(w.pins, [{ start: 10, end: 19, kind: 'place', id: 'loft-eave' }]);
  assert.equal(w.caret, 20);
  const r = read(w.text, NAMES, w.pins);
  assert.equal(r.kind, 'resolved');
  assert.equal(r.kind === 'resolved' && r.reading.place?.id, 'loft-eave');
});

test('pins follow an edit: kept before it, moved after it, dropped when it reaches in or letters glue on', () => {
  const pin: Pin = { start: 10, end: 19, kind: 'place', id: 'loft-eave' };
  const t = 'hearth on Loft eave';
  assert.deepEqual(movePins(t, `${t} 50%`, [pin]), [pin], 'typed after, past a space');
  assert.deepEqual(movePins(t, `${t}s`, [pin]), [], 'a letter glued on: read again');
  assert.deepEqual(movePins(t, `the ${t}`, [pin]), [{ ...pin, start: 14, end: 23 }], 'typed before: it moves');
  assert.deepEqual(movePins(t, 'hearth on Loft eve', [pin]), [], 'a letter taken out of it');
  assert.deepEqual(movePins(t, 'heart on Loft eave', [pin]), [{ ...pin, start: 9, end: 18 }]);
});

test('the sentence and the button say the whole action', () => {
  const words = (text: string) => {
    const r = read(text, NAMES);
    assert.ok('reading' in r, text);
    return sentence(r.reading).map((p) => (p.strong ? `[${p.text}]` : p.gap ? '_' : p.text)).join('');
  };
  assert.equal(words('hearth on porch rail for 10 min at 60%'), 'Put [Hearth glow] on [Porch rail] [for 10 minutes], at [60%]');
  assert.equal(words('porch'), 'Put _ on [Porch] [until I take it off]');
  assert.equal(words('hearth until 10:30pm'), 'Put [Hearth glow] on [Everything] [until 10:30 pm]');
  assert.equal(words('take off amber on porch'), 'Take [Amber tide] off [Porch]');
  assert.equal(words('dim house to 40%'), 'Dim [the whole house] to [40%]');
  // FX2d, SC21: a part not typed is a gap, never a level nobody typed (plant: the level read as 0 fails at "dim").
  assert.equal(words('dim'), 'Dim _ to _', 'the act alone');
  assert.equal(words('dim to 40%'), 'Dim _ to [40%]', 'the act and a level');
  assert.equal(words('dim porch to 0'), 'Dim [Porch] to [0%]', 'a 0 typed is said');
  const chosen = read('hearth', { ...NAMES, chosen: 'porch' });
  assert.ok('reading' in chosen);
  assert.equal(sentence(chosen.reading).map((p) => p.text).join(''), 'Put Hearth glow on Porch, the chosen place, until I take it off');
  const button = (text: string) => {
    const r = read(text, NAMES);
    assert.ok('reading' in r);
    return buttonWords(r.reading, 'Hearth glow put on');
  };
  assert.equal(button('hearth'), 'Put on the house');
  assert.equal(button('take off amber on porch'), 'Take Amber tide off Porch');
  assert.equal(button('take off amber'), 'Take off Amber tide');
  assert.equal(button('dim shed to 0'), 'Dim Shed to 0%');
  assert.equal(button('undo'), 'Undo: Hearth glow put on');
  const u = read('undo', NAMES);
  assert.ok('reading' in u);
  assert.equal(buttonWords(u.reading, null), 'Nothing to undo');
});

test('Enter sends one command for an act that is not a look; a look is the ordinary Put on', () => {
  const send = (text: string) => {
    const r = read(text, NAMES);
    assert.equal(r.kind, 'resolved', text);
    return r.kind === 'resolved' ? sendOf(r.reading) : undefined;
  };
  assert.equal(send('porch white for 10 min'), null);
  assert.equal(send('hearth on way in for 2 h at 60%'), null);
  assert.deepEqual(send('take off amber'), { name: 'look.take_off', look: 'busy-04', place: null });
  assert.deepEqual(send('take off amber on porch rail'), { name: 'look.take_off', look: 'busy-04', place: 'porch-rail' });
  assert.deepEqual(send('dim house to 40%'), { name: 'dimmer.set', zone: '', level: 0.4 });
  assert.deepEqual(send('dim porch to 0'), { name: 'dimmer.set', zone: 'porch', level: 0 });
  assert.deepEqual(send('undo'), { name: 'undo' });
});

test('until: the next such time of day', () => {
  const now = new Date(2026, 10, 13, 21, 0, 0);
  assert.equal(untilOf(22, 0, now).getTime(), new Date(2026, 10, 13, 22, 0, 0).getTime());
  assert.equal(untilOf(21, 0, now).getTime(), new Date(2026, 10, 14, 21, 0, 0).getTime(), 'now is not ahead');
});

test('what it goes on top of, and the dimmers at 0% that keep the place dark', () => {
  const porch = NAMES.places.find((p) => p.id === 'porch-rail') ?? null;
  assert.deepEqual(onTop(porch?.spans, HOUSE), ['Amber tide']);
  const dimmers = { house: { level: 1, by: null, at: null }, zones: [{ zone: 'shed', name: 'Shed', level: 0, by: null, at: null }, { zone: 'porch', name: 'Porch', level: 0, by: null, at: null }] };
  assert.deepEqual(darkFor(porch, dimmers, NAMES.places).map((d) => d.zone), ['porch']);
  const everything = NAMES.places[0] ?? null;
  assert.deepEqual(darkFor(everything, { ...dimmers, house: { level: 0, by: null, at: null } }, NAMES.places).map((d) => d.zone), ['', 'shed', 'porch']);
  assert.deepEqual(darkFor(porch, { ...dimmers, zones: [] }, NAMES.places), []);
});

test('the bar: the arrows move the reading to a name, but an ambiguous reading only shows it until Tab settles it', () => {
  const at = (text: string, pick: number | null) => barModel({ text, pins: [], caret: text.length, pick }, NAMES);
  // Asking: the candidates are the list, the first highlighted and shown.
  const a = at('hearth on eave', null);
  assert.equal(a.result.kind, 'ambiguous');
  assert.deepEqual([a.items.map((i) => i.name), a.hi], [['Shed eave', 'Loft eave'], 0]);
  assert.equal('reading' in a.result && a.result.reading.place?.name, 'Shed eave');
  const b = at('hearth on eave', 1);
  assert.equal(b.result.kind, 'ambiguous', 'the arrows do not settle a question');
  assert.equal('reading' in b.result && b.result.reading.place?.name, 'Loft eave', 'but the highlighted one is shown');
  // Not asking: the arrows move the reading itself.
  const c = at('hearth on shed', null);
  assert.equal(c.result.kind, 'resolved');
  assert.equal(c.items[c.hi]?.name, 'Shed', 'the reading’s own name is highlighted');
  const d = at('hearth on shed', c.items.findIndex((i) => i.name === 'Shed eave'));
  assert.equal(d.result.kind, 'resolved');
  assert.equal('reading' in d.result && d.result.reading.place?.name, 'Shed eave');
  assert.equal(at('hearth ', null).list, null, 'after a space, no list');
});

test('a strip chosen on the house is the place a put-on with none typed goes on, though it cannot be typed', () => {
  const site = { ...SITE, strips: [{ id: 's1', name: 'Shed eave east', place: 'run:shed-eave-east', first: 0, last: 49, lights: 50 }] } as unknown as Parameters<typeof namesOf>[0];
  const n = namesOf(site, LIBRARY, HOUSE, one('run:shed-eave-east'));
  const r = read('hearth', n);
  assert.equal(r.kind === 'resolved' && `${r.reading.place?.name} ${r.reading.placeFrom}`, 'Shed eave east chosen');
  assert.equal(read('hearth on shed eave east', n).kind, 'invalid', 'a strip is not a name the bar reads');
});

test('a word read as a time, a level or a small word gets no list', () => {
  for (const text of ['hearth on porch for 2 h', 'hearth at 60%', 'hearth on', 'hearth until 10pm']) {
    assert.equal(listFor(text, text.length, NAMES, read(text, NAMES)), null, text);
  }
  assert.ok(listFor('purpel he', 9, NAMES, read('purpel he', NAMES)), 'a red line still lists what its word starts');
});

test('a place\'s dots: the look showing on its first column that shows one; hatched when none of it is wired', () => {
  const cols = [
    { strips: [0, 1], unwired: false },
    { strips: [2], unwired: false },
    { strips: [3], unwired: true },
  ];
  const result = [
    { mark: 'empty', picture: null },
    { mark: 'lit', picture: { look: 'hearth-glow' } },
    { mark: 'hatched', picture: { look: 'amber-tide' } },
  ];
  assert.deepEqual(placeShows([0, 1, 2], cols, result), { picture: { look: 'hearth-glow' }, hatched: false });
  assert.deepEqual(placeShows([0], cols, result), { picture: null, hatched: false }, 'nothing on it');
  assert.deepEqual(placeShows([3], cols, result), { picture: null, hatched: true }, 'not wired yet');
  assert.deepEqual(placeShows([9], cols, result), { picture: null, hatched: false }, 'no column of it');
});

test('the bar\'s hint is whole: the long one where it fits, else the short one (FX2d, SC4)', () => {
  const long = 'Type what you want: porch white for 10 min';
  const short = 'Type what you want';
  for (const [room, width, want] of [
    [320, 300, long],
    [300, 300, long],
    [299.5, 300, short],
    [120, 300, short],
  ] as const) assert.equal(hintFor(room, width, long, short), want, `${room} px of room for ${width} px of words`);
});
