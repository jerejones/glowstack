// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whose a list's new value is (members.ts's handOf; decision 31's addendum,
// item 3), as a table, and the owner's ending of the presses inside a list
// editor (press.ts's abandonWithin) that another hand's value brings.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHands, memberKey } from './members.ts';
import { abandonWithin, createPresses, pressesWithin, type Adapter } from './press.ts';

const j = (v: unknown) => JSON.stringify(v);
const RGB = [{ color: '#ff0000', width: 10 }, { color: '#00ff00', width: 70 }, { color: '#0000ff', width: 40 }];

const R = (w: number) => ({ color: '#ff0000', width: w });
const G = (w: number) => ({ color: '#00ff00', width: w });
const B = { color: '#0000ff', width: 40 };

test("whose a list's value is: its interaction's echo, another hand's of the same length or another, one this interaction sent", () => {
  const h = createHands(RGB);
  h.sent([R(12), G(70), B]);
  assert.equal(h.arrive(RGB, true), 'same', 'nothing changed');
  assert.equal(h.arrive([R(12), G(70), B], true), 'own', 'its own step, echoed: continuous');
  assert.equal(h.arrive([B, G(70), R(12)], true), 'other', "a reorder from elsewhere, the same length (K2 review 1, Q1)");
  const k = createHands(RGB);
  assert.equal(k.arrive([G(70), B], true), 'other', 'a removal from elsewhere, another length (K2 review 1, M3)');
  const e = createHands(RGB);
  e.sent([R(12), G(70), B]);
  assert.equal(e.arrive([R(12), G(70), B], true), 'own', 'a value equal to one this live interaction sent: its own (nothing tells them apart)');
  // A row's key still follows the length (another screen's change of membership) and the generation (this one's).
  assert.notEqual(memberKey(0, 3, 1), memberKey(0, 2, 1));
  assert.notEqual(memberKey(0, 3, 1), memberKey(1, 3, 1));
});

test('a steady drag with its answers arriving stays one drag: each echo answers it and what came before it', () => {
  const h = createHands(RGB);
  for (const w of [11, 12, 13, 14]) h.sent([R(w), G(80 - w), B]);
  assert.equal(h.arrive([R(12), G(68), B], true), 'own', 'an answer arrives out of the middle (the queue kept the newest)');
  assert.equal(h.arrive([R(14), G(66), B], true), 'own');
  assert.equal(h.arrive([R(12), G(68), B], true), 'other', 'an older one again, after a newer was answered: not an echo now');
  const d = createHands(RGB);
  for (const w of [11, 12, 13]) d.sent([R(w), G(80 - w), B]);
  assert.equal(d.arrive([R(13), G(67), B], true), 'own', 'the newest answered');
  assert.equal(d.arrive([R(11), G(69), B], true), 'other', 'a value sent before an answered one is answered with it: arriving after, it is not an echo');
});

test("K2 review 2, M2 (historical_value_is_foreign): a value only a finished interaction sent is another hand's", () => {
  const h = createHands(RGB);
  // A press on One more: one list sent, answered, the press over.
  h.sent([R(11), G(70), B]);
  assert.equal(h.arrive([R(11), G(70), B], false), 'own');
  // Move right, locally: sent, answered, over.
  h.sent([G(70), R(11), B]);
  assert.equal(h.arrive([G(70), R(11), B], false), 'own');
  // A new hold on band 1 (Green) steps it; then another screen restores the earlier list.
  h.sent([G(71), R(11), B]);
  assert.equal(h.arrive([G(71), R(11), B], true), 'own');
  assert.equal(h.arrive([R(11), G(70), B], true), 'other', 'the earlier list again: another hand, never this hold\'s echo');
});

test('a value recorded and never sent (paced away) is forgotten once its interaction is over', () => {
  const h = createHands(RGB);
  h.sent([R(15), G(65), B]); // recorded; the sender's pacer dropped it
  assert.equal(h.arrive(RGB, false), 'same', 'the interaction is over, nothing of it echoed');
  assert.equal(h.arrive([R(15), G(65), B], false), 'other', 'the same list later, from elsewhere: another hand, not an echo of what never went');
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
