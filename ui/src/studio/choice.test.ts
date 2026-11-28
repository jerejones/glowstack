// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { click, climb, miss, one, onlyOf, says, toggle, widen, type Choice } from './choice.ts';
import { lookupOf } from '../app/placeSet.ts';
import { wider } from '../app/walk.ts';

// A porch of three steps and a rail (its zone), and a shed whose door is a strip with a place of its own.
const place = (id: string, name: string, a: number, b: number) => ({ id, name, spans: [[a, b]] as [number, number][], lights: b - a + 1 });
const PLACES = [place('everything', 'Everything', 0, 99), place('porch', 'Porch', 0, 39), place('porch-steps', 'Porch steps', 0, 29), place('shed', 'Shed', 50, 99), place('shed-door', 'Shed door', 50, 59)];
const rung = (p: string, strip = false) => ({ place: p, name: p, also: [], lights: 0, ...(strip ? { strip } : {}) });
const step = (n: number) => ({ id: `step-${n}`, name: `Step ${n}`, place: `run:step-${n}`, first: (n - 1) * 10, last: (n - 1) * 10 + 9, ladder: [rung(`run:step-${n}`, true), rung('porch-steps'), rung('porch'), rung('everything')] });
const STRIPS = [step(1), step(2), step(3), { id: 'rail', name: 'Rail', place: 'run:rail', first: 30, last: 39, ladder: [rung('run:rail', true), rung('porch'), rung('everything')] }, { id: 'door', name: 'Door', place: 'shed-door', first: 50, last: 59, ladder: [{ ...rung('shed-door', true), also: ['door-also'] }, rung('shed'), rung('everything')] }];
const LOOK = lookupOf({ places: PLACES, strips: STRIPS, groups: [], columns: [] } as never);
const [S1, S2, , RAIL, DOOR] = STRIPS as [(typeof STRIPS)[0], (typeof STRIPS)[0], unknown, (typeof STRIPS)[0], (typeof STRIPS)[0]];

test('a plain click chooses the strip alone, though it shares its place with others (A1)', () => {
  assert.deepEqual(climb(null, S1), one('run:step-1'), 'nothing chosen');
  assert.deepEqual(climb(one('shed'), S1), one('run:step-1'), 'another place chosen, off its ladder');
  assert.deepEqual(climb(one('run:step-2'), S1), one('run:step-1'), 'another strip of the same place');
  assert.deepEqual(climb({ targets: ['run:step-1', 'shed-door'], except: [] }, S1), one('run:step-1'), 'a set that holds it is no rung: the strip alone');
  assert.deepEqual(climb({ targets: ['porch'], except: ['run:step-2'] }, S1), one('run:step-1'), 'a place with an exception is no rung');
});

test('further plain clicks climb the ladder, and past the top start over at the strip (A2)', () => {
  const seen: (string | null)[] = [];
  let c: Choice = null;
  for (let i = 0; i < 5; i++) {
    c = climb(c, S1);
    seen.push(onlyOf(c));
  }
  assert.deepEqual(seen, ['run:step-1', 'porch-steps', 'porch', 'everything', 'run:step-1']);
  assert.deepEqual(climb(one('porch'), RAIL), one('everything'), 'a rung chosen by another strip climbs from there');
  assert.deepEqual(climb(one('door-also'), DOOR), one('shed'), 'a rung chosen by another of its names');
  assert.deepEqual(climb(null, { place: 'run:x' }), one('run:x'), 'no ladder: the strip\'s own place');
});

test('a click off the strips chooses nothing; with Shift it changes nothing (B, C)', () => {
  const set = { targets: ['run:step-1', 'shed-door'], except: [] };
  assert.equal(miss(set, false), null);
  assert.equal(miss(one('porch'), false), null);
  assert.equal(miss(set, true), set);
  assert.equal(miss(null, true), null);
});

test('Shift and a click adds the strip, takes out one chosen by itself, and excepts one inside a wider place (C)', () => {
  let c: Choice = click(null, S1, true, LOOK);
  assert.deepEqual(c, one('run:step-1'), 'from nothing: the strip');
  c = click(c, DOOR, true, LOOK);
  assert.deepEqual(c, { targets: ['run:step-1', 'shed-door'], except: [] }, 'added');
  c = click(c, S2, true, LOOK);
  assert.deepEqual(c, { targets: ['run:step-1', 'shed-door', 'run:step-2'], except: [] });
  c = click(c, S1, true, LOOK);
  assert.deepEqual(c, { targets: ['shed-door', 'run:step-2'], except: [] }, 'chosen by itself: out again');
  c = click(c, S2, true, LOOK);
  c = click(c, DOOR, true, LOOK);
  assert.equal(c, null, 'the last one out: nothing chosen');

  // Inside a wider place: excepted from it, and back in by another Shift click.
  c = click(one('porch'), S2, true, LOOK);
  assert.deepEqual(c, { targets: ['porch'], except: ['run:step-2'] }, 'Porch, except Step 2');
  c = click(c, RAIL, true, LOOK);
  assert.deepEqual(c, { targets: ['porch'], except: ['run:step-2', 'run:rail'] });
  c = click(c, S2, true, LOOK);
  assert.deepEqual(c, { targets: ['porch'], except: ['run:rail'] }, 'an excepted strip clicked again is back in');
  assert.equal(click(one('shed-door'), DOOR, true, LOOK), null, 'a place that is all of the strip: nothing left');
  // A target that goes takes the exceptions that lay only in it.
  assert.deepEqual(toggle({ targets: ['porch', 'shed-door'], except: ['run:step-2'] }, 'porch', LOOK), { targets: ['shed-door'], except: [] });
  assert.equal(toggle(one('porch'), 'no-such-place', LOOK)?.targets[0], 'porch', 'a place the site does not have changes nothing');
});

test('review 1, M1: with targets that overlap, taking a strip out takes its lights out, and the words say so', () => {
  // A strip, then Shift on its place's name: the set says the same lights the short way, the place alone.
  const placed = toggle(one('run:step-1'), 'porch-steps', LOOK);
  assert.deepEqual(placed, one('porch-steps'), 'the strip inside the place added is no target of its own');
  // Written long (an address made by hand, or before this): taking the strip out excepts it where the place still covers it.
  const long = { targets: ['run:step-1', 'porch-steps'], except: [] };
  assert.equal(says(long, S1, true, LOOK).does, 'takeOut');
  assert.deepEqual(click(long, S1, true, LOOK), { targets: ['porch-steps'], except: ['run:step-1'] }, 'none of its lights stays chosen');
  assert.deepEqual(click(placed, S1, true, LOOK), { targets: ['porch-steps'], except: ['run:step-1'] });
  // Two places that overlap: one taken out leaves the other whole less the first's lights.
  assert.deepEqual(toggle({ targets: ['porch', 'porch-steps'], except: [] }, 'porch-steps', LOOK), { targets: ['porch'], except: ['porch-steps'] });
  // A target that is all of the lights chosen, taken out: nothing.
  assert.equal(toggle({ targets: ['run:step-1', 'porch-steps'], except: [] }, 'porch-steps', LOOK), null);
  // The words follow the lights: a change that adds no light and takes none is no change.
  assert.equal(says(one('porch-steps'), S1, true, LOOK).does, 'takeOut');
  assert.equal(says({ targets: ['porch-steps'], except: ['run:step-1'] }, S1, true, LOOK).does, 'add', 'an excepted strip goes back in');
});

test('FX7b: two addresses of the same lights do the same thing: an excepted strip listed as a target too comes back on one click', () => {
  const short = { targets: ['porch-steps'], except: ['run:step-1'] };
  const long = { targets: ['run:step-1', 'porch-steps'], except: ['run:step-1'] };
  assert.equal(says(short, S1, true, LOOK).does, 'add');
  assert.equal(says(long, S1, true, LOOK).does, 'add', 'the long form says the same');
  assert.deepEqual(click(short, S1, true, LOOK), one('porch-steps'));
  assert.deepEqual(click(long, S1, true, LOOK), one('porch-steps'), 'and gives the same lights, said the short way');
});

test('N1: a set reduced to one target is that target, a rung again', () => {
  let c: Choice = click(one('run:step-1'), DOOR, true, LOOK);
  c = click(c, DOOR, true, LOOK);
  assert.deepEqual(c, one('run:step-1'), 'the other strip out: the strip alone');
  assert.deepEqual(click(c, S1, false, LOOK), one('porch-steps'), 'a plain click on it climbs');
  assert.deepEqual(widen(c, (p) => wider(p, S1.ladder)), one('porch-steps'), 'Escape widens');
});

test('the pointer says what a click would do, Shift or not (F)', () => {
  assert.deepEqual(says(null, S1, false, LOOK), { does: 'choose', place: 'run:step-1', next: one('run:step-1') });
  assert.equal(says(one('run:step-1'), S1, false, LOOK).place, 'porch-steps', 'the next rung when a click would climb');
  assert.deepEqual(says(one('run:step-1'), DOOR, true, LOOK).does, 'add');
  assert.deepEqual(says(one('run:step-1'), DOOR, true, LOOK).place, 'shed-door', 'what is added is outlined');
  assert.equal(says({ targets: ['run:step-1', 'shed-door'], except: [] }, DOOR, true, LOOK).does, 'takeOut');
  assert.equal(says(one('porch'), S1, true, LOOK).does, 'takeOut', 'excepted from a wider place');
  assert.equal(says(one('porch'), S1, true, LOOK).place, 'run:step-1');
});

test('Escape widens one place a rung, and lets go of a set whole', () => {
  const ladder = S1.ladder;
  assert.deepEqual(widen(one('porch-steps'), (p) => wider(p, ladder)), one('porch'));
  assert.equal(widen(one('everything'), (p) => wider(p, ladder)), null);
  assert.equal(widen({ targets: ['run:step-1', 'shed-door'], except: [] }, (p) => wider(p, ladder)), null);
  assert.equal(widen(null, (p) => wider(p, ladder)), null);
});

