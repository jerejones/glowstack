// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whose a list's write is (members.ts's foreign; decision 31's addendum,
// item 3), as a table, and the owner's ending of the presses inside a list
// editor (press.ts's abandonWithin) that another hand's value brings.

import test from 'node:test';
import assert from 'node:assert/strict';
import { covers, foreign, memberKey } from './members.ts';
import type { Touch } from '../api/types.gen.ts';
import { abandonWithin, createPresses, pressesWithin, type Adapter } from './press.ts';


/** A write as the server lists it (decision 34): by a screen, of these things. */
const wrote = (screen: string, ...things: string[]): Touch => ({ v: 1, by: { kind: 'screen', label: screen, screen }, things });
const BANDS = 'look:L/settings/bands';

test("another hand's write of the list is foreign; this screen's own never is, whatever the values", () => {
  assert.equal(foreign([wrote('s2', BANDS)], false, [BANDS], 's1'), true, 'another screen wrote it');
  assert.equal(foreign([wrote('s1', BANDS)], false, [BANDS], 's1'), false, "this screen's own echo");
  assert.equal(foreign([wrote('s2', 'look:L/settings/speed')], false, [BANDS], 's1'), false, 'another setting of the look');
  assert.equal(foreign([wrote('s2', 'look:L/*')], false, [BANDS], 's1'), true, 'all of the look (a put-on, an equal value written)');
  assert.equal(foreign([wrote('s2', 'look:M/settings/bands')], false, [BANDS], 's1'), false, "another look's");
  assert.equal(foreign([{ v: 1, by: { kind: 'automation', label: 'Home Assistant' }, things: [BANDS] } as Touch], false, [BANDS], 's1'), true, 'an automation: no screen, not this one');
  // Coalesced: another hand's write and then this screen's own, in one message: still foreign (decision 34).
  assert.equal(foreign([wrote('s2', BANDS), wrote('s1', BANDS)], false, [BANDS], 's1'), true, 'foreign, then own, in one message');
  assert.equal(foreign([], true, [BANDS], 's1'), true, 'a gap: writes the server could not list');
  assert.equal(foreign([wrote('s2', BANDS)], true, [], 's1'), false, 'a list no write can name (a new look in a try-on): only its own commands change it');
});

test('covers is the marks\' rule (internal/uiapi/marks.go)', () => {
  assert.ok(covers(BANDS, BANDS));
  assert.ok(covers('look:L/*', BANDS));
  assert.ok(covers(BANDS, 'look:L/*'));
  assert.ok(!covers('look:L', BANDS), "a look's existence alone is not its values");
  assert.ok(!covers('look:L/settings/bands', 'look:L/settings/speed'));
  assert.ok(covers('group:G/*', 'group:G/members'));
  assert.ok(!covers('dimmer:porch', 'dimmer:shed'));
});

test('a row\'s key follows the list\'s shape', () => {
  assert.notEqual(memberKey(0, 3, 1), memberKey(0, 2, 1));
  assert.notEqual(memberKey(0, 3, 1), memberKey(1, 3, 1));
});

test('abandonWithin ends the presses claimed inside a list editor, and none outside it', () => {
  const doc = new EventTarget();
  const win = new EventTarget();
  const presses = createPresses({ doc, win });
  const heard: string[] = [];
  const adapter = (who: string): Adapter<null, null> => ({ down: () => [null, []], on: (s, e) => (heard.push(`${who}:${e.type}`), [s, []]) });
  const inside = { id: 'inside' };
  const outside = { id: 'outside' };
  const editor = { contains: (n: unknown) => n === inside };
  const fire = (type: string, id: number) => doc.dispatchEvent(Object.assign(new Event(type), { pointerId: id, pointerType: 'mouse', buttons: 1, clientX: 0 }));
  fire('pointerdown', 1);
  assert.ok(presses.claim(1, {}, () => true, { adapter: adapter('in'), ctx: null, el: inside as unknown as Element }));
  fire('pointerdown', 2);
  assert.ok(presses.claim(2, {}, () => true, { adapter: adapter('out'), ctx: null, el: outside as unknown as Element }));
  assert.equal(pressesWithin(editor), true);
  abandonWithin(editor);
  assert.equal(pressesWithin(editor), false, 'the press inside ended');
  fire('pointermove', 1);
  fire('pointermove', 2);
  assert.deepEqual(heard, ['out:move'], 'only the press outside hears its pointer');
  presses.stop();
});

// FX2 review 2, B1: a completed value is ended only by another hand's write of what it is (kit/setting.ts, S50): an
// unrelated write (a dimmer's, while a cue's brightness waits for its answer) ends nothing, and a value that is this
// screen's own (things: [], a show's draft, a try-on) is ended by no one else's write, nor a gap.
test("a completed value is ended only by another hand's write of what it is", () => {
  const look = 'look:busy-04/settings/brightness';
  assert.equal(foreign([wrote('s2', 'dimmer:shed')], false, [look], 's1'), false, "another hand's dimmer");
  assert.equal(foreign([wrote('s2', 'dimmer:shed')], false, [], 's1'), false, 'a private value: an unrelated write');
  assert.equal(foreign([wrote('s2', look)], true, [], 's1'), false, 'a private value: not even its look written, nor a gap');
  assert.equal(foreign([wrote('s2', 'look:busy-04/*')], false, [look], 's1'), true, 'the whole look written by another hand');
});
