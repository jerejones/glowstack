// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The command bar's table (D4): every sentence the mockup reviews tried,
// each with a fictional equivalent from the large site that has the same
// shape of collision, then collisions of its own. Expected results are
// decision 4's: a word that fits several names asks; list order,
// favorites and "a look beats a place" settle nothing.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fit, read, type LookName, type Names, type PlaceName, type Pin, type Result } from './reader.ts';

const look = (id: string, name: string, extra: Partial<LookName> = {}): LookName => ({ id, name, ...extra });
const LOOKS: LookName[] = [
  look('hearth-glow', 'Hearth glow'),
  look('signal-amber', 'Signal amber'),
  look('plum-dusk', 'Plum dusk'),
  look('cinder-walk', 'Cinder walk'),
  look('northern-veil', 'Northern veil'),
  look('lane-markers', 'Lane markers'),
  look('lanterns', 'Lanterns drifting past the far cart gate'),
  look('lanterns-lane', 'Lanterns on the lane'),
  look('amber-tide', 'Amber tide'),
  look('amber-haze', 'Amber haze'),
  look('teal-tide', 'Teal tide'),
  look('porch-glow', 'Porch glow'),
  look('dim-amber', 'Dim amber'),
  look('warm-white', 'Warm white', { favorite: true }),
  look('quick:white', 'White', { quick: 'white' }),
  look('quick:dark', 'Dark', { quick: 'dark' }),
];

let next = 0;
const place = (id: string, name: string, kind: PlaceName['kind'] = 'place', dimmer?: string): PlaceName => {
  const at = (next += 100);
  return { id, name, kind, ...(dimmer !== undefined ? { dimmer } : {}), spans: kind === 'everything' ? [[0, 100000]] : [[at, at + 99]] };
};
const PLACES: PlaceName[] = [
  place('everything', 'Everything', 'everything', ''),
  place('shed', 'Shed', 'zone', 'shed'),
  place('shed-eave', 'Shed eave'),
  place('loft-eave', 'Loft eave'),
  place('shed-gables', 'Shed gables', 'group'),
  place('tower', 'Tower', 'zone', 'tower'),
  place('tower-rings', 'Tower rings'),
  place('lower-rings', 'Lower rings'),
  place('upper-rings', 'Upper rings'),
  place('west-fence', 'West Fence', 'zone', 'west-fence'),
  place('far-west', 'Far west fence sections past the cart gate'),
  place('west-side', 'West side'),
  place('west-gable', 'West gable'),
  place('porch', 'Porch', 'zone', 'porch'),
  place('porch-rail', 'Porch rail'),
  place('porch-steps', 'Porch steps'),
  place('awning', 'Awning', 'zone', 'awning'),
  place('awning-west', 'Awning west'),
  place('under-porch-roof', 'Under the porch roof', 'group'),
  place('north-fence', 'North fence'),
  place('gate-1', 'Gate 1'),
  place('gate-2', 'Gate 2'),
  place('gate-3', 'Gate 3'),
];
const spansOf = (id: string) => PLACES.find((p) => p.id === id)?.spans ?? null;
const NAMES: Names = {
  looks: LOOKS,
  places: PLACES,
  on: [
    { id: 'busy-03', name: 'Hearth glow', spans: spansOf('shed') },
    { id: 'busy-08', name: 'Plum dusk', spans: spansOf('awning') },
    { id: 'busy-09', name: 'Plum dusk', spans: spansOf('porch') },
    { id: 'busy-11', name: 'Cinder walk', spans: spansOf('north-fence') },
  ],
  chosen: null,
};

/** What a result says, in one short string the table compares. */
function say(r: Result): string {
  switch (r.kind) {
    case 'empty':
      return 'empty';
    case 'invalid':
      return `red: ${r.line}`;
    case 'ambiguous':
      return `ask: ${r.ask} ${r.candidates.map((c) => c.name).join(' | ')}`;
    case 'incomplete':
    case 'resolved': {
      const g = r.reading;
      const time = g.time === null ? '' : 'for' in g.time ? ` for ${g.time.for} ${g.time.unit}` : ` until ${g.time.until.h}:${String(g.time.until.m).padStart(2, '0')}`;
      const level = g.level === null ? '' : ` at ${g.level}%`;
      const head = r.kind === 'incomplete' ? `gap (${r.ask}): ` : '';
      switch (g.act) {
        case 'put':
          return `${head}put ${g.look?.name ?? '…'} on ${g.place?.name}${g.placeFrom === 'typed' ? '' : ` (${g.placeFrom})`}${time}${level}`;
        case 'takeOff':
          return `${head}take off ${g.on?.id}${g.place ? ` on ${g.place.name}` : ''}`;
        case 'dim':
          return `${head}dim ${g.place?.name} to ${g.level}%`;
        case 'undo':
          return 'undo';
        case 'why':
          return `${head}why ${g.on ? g.on.id : (g.place?.name ?? '…')}`;
      }
    }
  }
}

// [typed, what the bar reads]. Rows marked R3 #n are review 3's "Rule 1" table (slices/M2/review-3.md),
// R2 its review 2 (must fix 1, S12), A the author's worked table (slices/M2/implementer.md), S review 3's
// should-fix items; the rest are this table's own collisions.
const TABLE: [string, string][] = [
  // R3 #1, #4, A1: a quick light on a zone typed in full, for a time.
  ['porch white for 10 min', 'put White on Porch for 10 min'],
  ['porch white 10 min', 'put White on Porch for 10 min'],
  // R3 #2, A2
  ['northern veil on tower at 60%', 'put Northern veil on Tower at 60%'],
  // R3 #3, A3
  ['take off hearth glow', 'take off busy-03'],
  // R3 #5, A4: the parts in any order; one look to a sentence.
  ['tower northern', 'put Northern veil on Tower'],
  // R3 #6, A9: one piece is fewer than two (a look named with a place's word).
  ['porch glow', 'put Porch glow on Everything (everything)'],
  // A10: "on" splits the runs.
  ['porch glow on porch', 'put Porch glow on Porch'],
  // R3 #7
  ['white porch', 'put White on Porch'],
  ['10 min porch white', 'put White on Porch for 10 min'],
  ['60% amber tide shed', 'put Amber tide on Shed at 60%'],
  // R3 #8, #9: a word that starts several places. Decision 4: ask, never list order.
  ['hearth on eave', 'ask: Which eave? Shed eave | Loft eave'],
  ['hearth on rings', 'ask: Which rings? Tower rings | Lower rings | Upper rings'],
  // R3 #10: a name typed in full is the name meant, over a group that is only started.
  ['hearth on shed', 'put Hearth glow on Shed'],
  ['hearth on shed gables', 'put Hearth glow on Shed gables'],
  // R3 #11 (the picture): a letter after "on" that starts many places asks.
  ['lanterns drifting past far cart gate on aw', 'ask: Which aw? Awning | Awning west'],
  // R3 #12, A11: a lone word that fits several looks asks; one that fits one look is that look.
  ['amber', 'ask: Which amber? Signal amber | Amber tide | Amber haze | Dim amber'],
  ['cinder', 'put Cinder walk on Everything (everything)'],
  // R3 #13, #14: a place and no look.
  ['porch', 'gap (Which look?): put … on Porch'],
  ['porch rail', 'gap (Which look?): put … on Porch rail'],
  ['on awning', 'gap (Which look?): put … on Awning'],
  // R3 #15: nothing left to read.
  ['for 10 min', 'gap (Which look?): put … on Everything (everything) for 10 min'],
  ['60%', 'gap (Which look?): put … on Everything (everything) at 60%'],
  ['on', 'gap (Which look?): put … on Everything (everything)'],
  // R3 #16: a number that belongs to a name.
  ['hearth on gate 2', 'put Hearth glow on Gate 2'],
  ['hearth on gate', 'ask: Which gate? Far west fence sections past the cart gate | Gate 1 | Gate 2 | Gate 3'],
  // R3 #16, the case to decide: "to 3" is a level; a range of places is not in the grammar.
  ['hearth on gate 1 to 3', 'put Hearth glow on Gate 1 at 3%'],
  // R3 #17: a bare number nothing can use.
  ['porch white for 10', 'red: 10 what? Type 10 min or 10%.'],
  ['porch white 10', 'red: 10 what? Type 10 min or 10%.'],
  ['hearth 60', 'red: 60 what? Type 60 min or 60%.'],
  // R3 #18, S1: a number with % is a level anywhere.
  ['hearth 60%', 'put Hearth glow on Everything (everything) at 60%'],
  // R3 #19
  ['hearth at 150%', 'red: A level is 0 to 100%.'],
  // R3 #20, S2: the time forms.
  ['hearth for 10 minutes', 'put Hearth glow on Everything (everything) for 10 min'],
  ['hearth 2 hours', 'put Hearth glow on Everything (everything) for 2 h'],
  ['hearth 10min', 'put Hearth glow on Everything (everything) for 10 min'],
  ['hearth 1hr', 'put Hearth glow on Everything (everything) for 1 h'],
  ['hearth until 10 pm', 'put Hearth glow on Everything (everything) until 22:00'],
  ['hearth until 10pm', 'put Hearth glow on Everything (everything) until 22:00'],
  ['hearth until 10:30pm', 'put Hearth glow on Everything (everything) until 22:30'],
  ['hearth until 22:00', 'put Hearth glow on Everything (everything) until 22:00'],
  ['hearth until 10', 'red: Until when? Type until 10pm or until 22:00.'],
  ['hearth 10pm', 'red: 10pm what? Type until 10pm.'],
  // S2: a second time or level.
  ['hearth for 10 min for 1 h', 'red: One time at a time.'],
  ['hearth 50% at 60', 'red: One level at a time.'],
  // R3 #21, S3: "put on" is the act.
  ['put on hearth', 'put Hearth glow on Everything (everything)'],
  ['put on warm white', 'put Warm white on Everything (everything)'],
  ['put hearth on porch', 'put Hearth glow on Porch'],
  // R3 #22, S3: the words after "on" read as no place, so that "on" is read again as nothing.
  ['at 60% on tower northern veil', 'put Northern veil on Tower at 60%'],
  // S3: after "on" the red line names the kind looked for.
  ['hearth on stret', 'red: No place starts with “stret”.'],
  // R3 #23, S4: "the" and "house".
  ['hearth on the shed', 'put Hearth glow on Shed'],
  ['dim the house to 40%', 'dim Everything to 40%'],
  ['hearth on house', 'put Hearth glow on Everything'],
  ['take off the hearth glow', 'take off busy-03'],
  // R3 #24, S5: two looks.
  ['hearth cinder', 'red: One look at a time: Hearth glow or Cinder walk.'],
  // R2 must fix 1: two places.
  ['hearth on shed tower', 'red: One place at a time: Shed or Tower.'],
  // R3 #25, S5: pieces are unbroken.
  ['porch hearth rail', 'red: One place at a time: Porch or Porch rail.'],
  // R3 #26, S5: red lines with words.
  ['dim porch', 'red: Dim Porch to what? Type a level, like 40%.'],
  ['dim to 40%', 'gap (Dim what? The house or a zone.): dim undefined to 40%'],
  ['dim porch rail to 40%', 'red: Dimmers are for the house and the zones.'],
  ['dim hearth to 40%', 'red: Dimmers are for the house and the zones.'],
  ['undo hearth', 'red: Undo takes no other words.'],
  ['take off on porch', 'gap (Take off which look?): take off undefined on Porch'],
  // R3 #27
  ['purpel on tower', 'red: No look or place starts with “purpel”.'],
  ['stret', 'red: No look or place starts with “stret”.'],
  // R3 #28
  ['', 'empty'],
  ['   ', 'empty'],
  // R3 #29, R2 S12
  ['take off', 'gap (Take off which look?): take off undefined'],
  // FX2, S61: a sentence not finished is asked, never red: an act's word still being typed, an act with nothing after it.
  ['dim', 'gap (Dim what? The house or a zone.): dim undefined to null%'],
  ['ta', 'gap (Keep typing: “take”…): put … on undefined (everything)'],
  ['zzz', 'red: No look or place starts with “zzz”.'],
  // R3 #30: a look with "on" in its name is reached by typing past it.
  ['lanterns on the lane', 'put Lanterns on the lane on Everything (everything)'],
  // R2 S12: take off a look that is not on; after take off, only the looks that are on.
  ['take off northern veil', 'red: Northern veil is not on the house.'],
  ['take off cinder', 'take off busy-11'],
  // Two looks on with one name: ask which, never the first.
  ['take off plum', 'ask: Which plum? Plum dusk | Plum dusk'],
  // Take off at one place: only where it is.
  ['take off hearth on shed', 'take off busy-03 on Shed'],
  ['take off hearth on porch', 'red: Hearth glow is not on Porch.'],
  ['take off hearth for 10 min', 'red: Take off takes no time or level.'],
  // The dimmers.
  ['dim house to 0', 'dim Everything to 0%'],
  ['dim tower to 40%', 'dim Tower to 40%'],
  ['dim 40% tower', 'dim Tower to 40%'],
  // A look whose name starts with an act word is typed after "put".
  ['put dim amber on porch', 'put Dim amber on Porch'],
  // A name typed in full is the name meant, over a favorite only started (A7).
  ['white', 'put White on Everything (everything)'],
  ['warm', 'put Warm white on Everything (everything)'],
  // A quick light has no level.
  ['porch white at 50%', 'red: White is a quick light: it has no level.'],
  // A word that is a place and part of a look's name, with a second piece: the look's own words decide.
  ['porch glow porch', 'put Porch glow on Porch'],
  // A word that starts a zone and a place across zones asks.
  ['hearth on west', 'ask: Which west? West Fence | Far west fence sections past the cart gate | West side | West gable | Awning west'],
  ['hearth on far', 'put Hearth glow on Far west fence sections past the cart gate'],
  // A group.
  ['hearth on under porch roof', 'put Hearth glow on Under the porch roof'],
  // Punctuation is ignored; case does not matter.
  ['Hearth, on Shed!', 'put Hearth glow on Shed'],
  ['UNDO', 'undo'],
  // Review 1, M3: the large site's literal names, typed whole with their small words, a look and a place together.
  // A name keeps its identity across the small words it has; one look, one place and asking are unchanged.
  ['lanterns drifting past the far cart gate on far west fence sections past the cart gate', 'put Lanterns drifting past the far cart gate on Far west fence sections past the cart gate'],
  ['far west fence sections past the cart gate lanterns drifting past the far cart gate', 'put Lanterns drifting past the far cart gate on Far west fence sections past the cart gate'],
  ['lanterns drifting past the far cart gate on under the porch roof for 10 min', 'put Lanterns drifting past the far cart gate on Under the porch roof for 10 min'],
  ['put on lanterns drifting past the far cart gate', 'put Lanterns drifting past the far cart gate on Everything (everything)'],
  ['hearth glow on the far west fence sections past the cart gate', 'put Hearth glow on Far west fence sections past the cart gate'],
  ['lanterns on the lane on the shed', 'put Lanterns on the lane on Shed'],
  ['lanterns on porch', 'ask: Which lanterns? Lanterns drifting past the far cart gate | Lanterns on the lane'],
  ['lanterns drifting past the far cart gate cinder walk', 'red: One look at a time: Lanterns drifting past the far cart gate or Cinder walk.'],
  // Review 1, S3: a sign before a number is the number's, at the lexical boundary; a time is more than nothing.
  ['dim house to -40%', 'red: A level is 0 to 100%.'],
  ['dim house to -40', 'red: A level is 0 to 100%.'],
  ['hearth at -10%', 'red: A level is 0 to 100%.'],
  ['hearth for -10 min', 'red: How long? A time is more than 0, like 10 min.'],
  ['hearth -10min', 'red: How long? A time is more than 0, like 10 min.'],
  ['hearth for 0 min', 'red: How long? A time is more than 0, like 10 min.'],
  ['dim house to 0%', 'dim Everything to 0%'],
  ['hearth at 100%', 'put Hearth glow on Everything (everything) at 100%'],
  ['hearth at 100.5%', 'red: A level is 0 to 100%.'],
  ['hearth on gate-2', 'put Hearth glow on Gate 2'],
  // With faults in two places, the first by position.
  ['purpel hearth at 150%', 'red: No look or place starts with “purpel”.'],
  // FX2, S1: "why" and a place or a look on the house opens the light path; what a person types around it is nothing.
  ['why shed', 'why Shed'],
  ['why is the shed dark', 'why Shed'],
  ['why cinder', 'why busy-11'],
  ['why is cinder walk not lit', 'why busy-11'],
  ['why', 'gap (Why is which place or look dark?): why …'],
  ['why northern veil', 'red: Northern veil is not on the house.'],
  ['why shed at 40%', 'red: Why takes no time or level: type a place or a look.'],
  ['why purpel', 'red: No look on the house or place starts with “purpel”.'],
  ['why on eave', 'ask: Which eave? Shed eave | Loft eave'],
  // FX2, S27: "take {look} off {place}", the Undo label's order, as well as "take off {look} {place}".
  ['take hearth off shed', 'take off busy-03 on Shed'],
  ['take hearth glow off shed', 'take off busy-03 on Shed'],
  ['take hearth off porch', 'red: Hearth glow is not on Porch.'],
  ['take northern veil off tower', 'red: Northern veil is not on the house.'],
];

for (const [typed, want] of TABLE) {
  test(`reads ${JSON.stringify(typed)}`, () => {
    assert.equal(say(read(typed, NAMES)), want);
  });
}

test('no place typed: the chosen place, and the reading says so', () => {
  const n = { ...NAMES, chosen: 'porch-rail' };
  assert.equal(say(read('hearth', n)), 'put Hearth glow on Porch rail (chosen)');
  assert.equal(say(read('hearth on shed', n)), 'put Hearth glow on Shed');
  assert.equal(say(read('take off hearth', n)), 'take off busy-03', 'take off is everywhere unless a place is typed');
});

test('a pinned name is one piece, read as that name and not again', () => {
  const text = 'hearth on eave';
  const pin: Pin = { start: 10, end: 14, kind: 'place', id: 'loft-eave' };
  assert.equal(say(read(text, NAMES, [pin])), 'put Hearth glow on Loft eave');
  // Typed with its name written in: the same.
  const written = 'hearth on Loft eave';
  assert.equal(say(read(written, NAMES, [{ start: 10, end: 19, kind: 'place', id: 'loft-eave' }])), 'put Hearth glow on Loft eave');
  // One more word settles it too.
  assert.equal(say(read('hearth on loft eave', NAMES)), 'put Hearth glow on Loft eave');
  // A pinned look counts as the sentence's one look.
  assert.equal(say(read('Porch glow porch', NAMES, [{ start: 0, end: 10, kind: 'look', id: 'porch-glow' }])), 'put Porch glow on Porch');
});

test('an ambiguous result lists the candidates where they differ, the first highlighted in its reading', () => {
  const r = read('hearth on eave', NAMES);
  assert.equal(r.kind, 'ambiguous');
  if (r.kind !== 'ambiguous') return;
  assert.deepEqual([r.start, r.end], [10, 14]);
  assert.equal(r.reading.place?.id, r.candidates[0]?.id);
  assert.equal(r.others.length, 2);
});

test('pieces say where each name was read, for the caret and Tab', () => {
  const r = read('porch white for 10 min', NAMES);
  assert.equal(r.kind, 'resolved');
  if (r.kind !== 'resolved') return;
  assert.deepEqual(r.reading.pieces.map((p) => [p.start, p.end, p.name, p.full]), [[0, 5, 'Porch', true], [6, 11, 'White', true]]);
});

test('fit: each typed word starts a different word of the name, in any order', () => {
  assert.deepEqual(fit(['tide'], ['amber', 'tide']), { fits: true, full: false });
  assert.deepEqual(fit(['tide', 'amber'], ['amber', 'tide']), { fits: true, full: true });
  assert.deepEqual(fit(['am', 'am'], ['amber', 'tide']), { fits: false, full: false }, 'two words cannot start one');
  assert.deepEqual(fit(['2'], ['gate', '2']), { fits: true, full: false });
});

test('review 1, M2: a fixed name whose id is gone is a red line, never dropped, never found again by its name', () => {
  const without = (kind: 'looks' | 'places' | 'on', id: string): Names => ({ ...NAMES, [kind]: (NAMES[kind] as unknown as { id: string }[]).filter((x) => x.id !== id) });
  const pin = (start: number, end: number, kind: Pin['kind'], id: string): Pin => ({ start, end, kind, id });
  // A place a reload took away: not Everything.
  assert.equal(say(read('hearth on Shed', without('places', 'shed'), [pin(10, 14, 'place', 'shed')])), 'red: There is no place Shed now. Type the place again.');
  // A group.
  assert.equal(say(read('hearth on Shed gables', without('places', 'shed-gables'), [pin(10, 21, 'place', 'shed-gables')])), 'red: There is no place Shed gables now. Type the place again.');
  // A look.
  assert.equal(say(read('Hearth glow on shed', without('looks', 'hearth-glow'), [pin(0, 11, 'look', 'hearth-glow')])), 'red: There is no look Hearth glow now. Type the look again.');
  // A look taken off the house since it was fixed.
  assert.equal(say(read('take off Hearth glow', without('on', 'busy-03'), [pin(9, 20, 'on', 'busy-03')])), 'red: Hearth glow is not on the house now. Type the look again.');
  // Another id with the same name is not it.
  const moved: Names = { ...NAMES, places: NAMES.places.map((p) => (p.id === 'shed' ? { ...p, id: 'shed-2' } : p)) };
  assert.equal(say(read('hearth on Shed', moved, [pin(10, 14, 'place', 'shed')])), 'red: There is no place Shed now. Type the place again.');
  // Renamed, the same id: it is still that place, under its new name.
  const renamed: Names = { ...NAMES, places: NAMES.places.map((p) => (p.id === 'shed' ? { ...p, name: 'Big shed' } : p)) };
  assert.equal(say(read('hearth on Shed', renamed, [pin(10, 14, 'place', 'shed')])), 'put Hearth glow on Big shed');
});
