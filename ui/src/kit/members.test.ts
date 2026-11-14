// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whose a list's new value is (members.ts's createHands; decision 31's addendum,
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

/** A command that has left and is not answered yet (its outcome never settles here). */
const inFlight = new Promise<unknown>(() => {});
/** What a list editor's sender does with a list it was given: proposed (sent), then a command carrying it leaves (fired). */
const out = (h: ReturnType<typeof createHands>, list: unknown, outcome: Promise<unknown> = inFlight) => {
  h.sent(list);
  assert.ok(h.fired(list, outcome), 'the proposal is the one that left');
};
/** An answer in, and its promise's handlers run. */
const answered = async () => {
  await new Promise((r) => setTimeout(r, 0));
};

test("whose a list's value is: its interaction's echo, another hand's of the same length or another, one this interaction sent", () => {
  const h = createHands(RGB);
  out(h, [R(12), G(70), B]);
  assert.equal(h.arrive(RGB, true), 'same', 'nothing changed');
  assert.equal(h.arrive([R(12), G(70), B], true), 'own', 'its own step, echoed: continuous');
  assert.equal(h.arrive([B, G(70), R(12)], true), 'other', "a reorder from elsewhere, the same length (K2 review 1, Q1)");
  const k = createHands(RGB);
  assert.equal(k.arrive([G(70), B], true), 'other', 'a removal from elsewhere, another length (K2 review 1, M3)');
  const e = createHands(RGB);
  out(e, [R(12), G(70), B]);
  assert.equal(e.arrive([R(12), G(70), B], true), 'own', 'a value equal to one this live interaction sent: its own (nothing tells them apart)');
  // A row's key still follows the length (another screen's change of membership) and the generation (this one's).
  assert.notEqual(memberKey(0, 3, 1), memberKey(0, 2, 1));
  assert.notEqual(memberKey(0, 3, 1), memberKey(1, 3, 1));
});

test('a steady drag with its answers arriving stays one drag: each echo answers it and what came before it', () => {
  const h = createHands(RGB);
  for (const w of [11, 12, 13, 14]) out(h, [R(w), G(80 - w), B]);
  assert.equal(h.arrive([R(12), G(68), B], true), 'own', 'an answer arrives out of the middle (the queue kept the newest)');
  assert.equal(h.arrive([R(14), G(66), B], true), 'own');
  assert.equal(h.arrive([R(12), G(68), B], true), 'other', 'an older one again, after a newer was answered: not an echo now');
  const d = createHands(RGB);
  for (const w of [11, 12, 13]) out(d, [R(w), G(80 - w), B]);
  assert.equal(d.arrive([R(13), G(67), B], true), 'own', 'the newest answered');
  assert.equal(d.arrive([R(11), G(69), B], true), 'other', 'a value sent before an answered one is answered with it: arriving after, it is not an echo');
});

test("K2 review 2, M2 (historical_value_is_foreign): a value only a finished interaction sent is another hand's", () => {
  const h = createHands(RGB);
  // A press on One more: one list sent, answered, the press over.
  out(h, [R(11), G(70), B]);
  assert.equal(h.arrive([R(11), G(70), B], false), 'own');
  // Move right, locally: sent, answered, over.
  h.begin();
  out(h, [G(70), R(11), B]);
  assert.equal(h.arrive([G(70), R(11), B], false), 'own');
  // A new hold on band 1 (Green) steps it; then another screen restores the earlier list.
  h.begin();
  out(h, [G(71), R(11), B]);
  assert.equal(h.arrive([G(71), R(11), B], true), 'own');
  assert.equal(h.arrive([R(11), G(70), B], true), 'other', 'the earlier list again: another hand, never this hold\'s echo');
});

// K2c, after K2b review 1, M3: the record's interactions begin on events (a press claimed, focus coming in, a fresh
// key), and it counts as its own only what left.
test("K2b review 1, M3's schedule: two interactions with no arrival between; the first's list from elsewhere during the second is another hand's", () => {
  // The reviewer's (reviewer-hands.ts): a candidate of the first; an unchanged list arrives while it is live; it ends
  // with no arrival; the second begins and sends; the first's candidate arrives.
  const h = createHands('initial');
  h.sent('old candidate');
  assert.equal(h.arrive('initial', true), 'same');
  h.begin();
  out(h, 'second candidate');
  assert.equal(h.arrive('old candidate', true), 'other', "the first interaction's candidate, never sent: another hand's");
  // The same, with the first's list sent and answered before the second began.
  const a = createHands('initial');
  out(a, 'old', Promise.resolve('done'));
  return answered().then(() => {
    a.begin();
    out(a, 'second');
    assert.equal(a.arrive('old', true), 'other', "the first interaction's list, answered before the second began: another hand's");
  });
});

test('a list proposed and never sent (its pacer dropped it) is not its own, even while its interaction is live', () => {
  const h = createHands(RGB);
  h.sent([R(15), G(65), B]); // proposed; the pacer dropped it for a newer one
  out(h, [R(16), G(64), B]);
  assert.equal(h.arrive([R(15), G(65), B], true), 'other', 'the dropped list, from elsewhere: another hand, not an echo of what never went');
  const k = createHands(RGB);
  k.sent([R(15), G(65), B]);
  assert.equal(k.fired([R(14), G(66), B], inFlight), false, 'a command carrying a list it never proposed is not its');
  // Still waiting in its pacer (not left yet): a list equal to it from elsewhere cannot be its echo.
  const w = createHands(RGB);
  out(w, [R(16), G(64), B]);
  w.sent([R(17), G(63), B]);
  assert.equal(w.arrive([R(17), G(63), B], true), 'other', 'proposed and not yet left: a list equal to it is another hand\'s');
});

test("its own echo stays its own across the release: a last list that leaves after the press ends, and what is in flight when the next begins", () => {
  const h = createHands(RGB);
  out(h, [R(11), G(69), B]);
  // Released: the end is given while the step before is in flight, so it waits; the press is over.
  h.sent([R(12), G(68), B]);
  assert.equal(h.arrive([R(11), G(69), B], false), 'own', "the step's echo, after the release");
  assert.ok(h.fired([R(12), G(68), B], inFlight), 'the end leaves once the step is answered, after the press ended');
  assert.equal(h.arrive([R(12), G(68), B], false), 'own', "the end's echo: its own, not another hand's");
  // A new interaction begins while a list of the last is still in flight: its echo is still its own.
  const k = createHands(RGB);
  out(k, [R(13), G(67), B]);
  k.begin();
  assert.equal(k.arrive([R(13), G(67), B], true), 'own', 'in flight when the next began: its echo is its own');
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
