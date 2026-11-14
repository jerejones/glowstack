// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whose a list's new value is (members.ts's handOf; decision 31's addendum,
// item 3), as a table, and the owner's ending of the presses inside a list
// editor (press.ts's abandonWithin) that another hand's value brings.

import test from 'node:test';
import assert from 'node:assert/strict';
import { handOf, memberKey } from './members.ts';
import { abandonWithin, createPresses, pressesWithin, type Adapter } from './press.ts';

const j = (v: unknown) => JSON.stringify(v);
const RGB = [{ color: '#ff0000', width: 10 }, { color: '#00ff00', width: 70 }, { color: '#0000ff', width: 40 }];

test("handOf: the editor's own echo, another hand's value of the same length or another, and one equal to what this editor sent", () => {
  const sent = new Set([j([{ ...RGB[0], width: 12 }, RGB[1], RGB[2]])]);
  const was = j(RGB);
  assert.equal(handOf(was, was, sent), 'same', 'nothing changed');
  assert.equal(handOf(was, j([{ ...RGB[0], width: 12 }, RGB[1], RGB[2]]), sent), 'own', "its own step, echoed: continuous");
  assert.equal(handOf(was, j([RGB[2], RGB[1], RGB[0]]), sent), 'other', "a reorder from elsewhere, the same length (review 1, Q1): another hand's");
  assert.equal(handOf(was, j([RGB[1], RGB[2]]), sent), 'other', "a removal from elsewhere, another length (review 1, M3): another hand's");
  assert.equal(handOf(was, j([{ ...RGB[0], width: 12 }, RGB[1], RGB[2]]), sent), 'own', 'a value equal to one this editor sent is taken as its own: nothing tells them apart, and it holds what this editor wrote');
  // A list key still follows the length (a change of membership from this screen raises the generation).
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
