// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Decision 36 (K2e): one adjustment is one visit to a stepped control. The cell, as a table of every way it ends.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdjustment, isStepKey, noteCommand, type AdjustmentEnd, type Adjustments } from './adjustment.ts';

const ids = () => {
  let n = 0;
  return () => `g${++n}`;
};

test('an adjustment begins at the first stepped value and every later one carries it; nothing ends it but its endings', () => {
  const on: Adjustments = { open: new Set() };
  const a = createAdjustment(ids(), on);
  assert.equal(a.id, null, 'none before a stepped value');
  const first = a.step();
  assert.equal(first, 'g1');
  for (let i = 0; i < 9; i++) assert.equal(a.step(), first, 'ten taps, or keys with a pause between: one identity');
  assert.ok(on.open.has(a));
  noteCommand(first, on);
  assert.equal(a.id, first, 'its own command ends nothing');
});

test('every way it ends: the identity is forgotten, the next stepped value makes a new one', () => {
  const ends: AdjustmentEnd[] = ['unmount', 'focus', 'pointer', 'drag', 'key', 'command', 'foreign', 'hidden', 'window', 'link'];
  for (const why of ends) {
    const on: Adjustments = { open: new Set() };
    const a = createAdjustment(ids(), on);
    const first = a.step();
    if (why === 'command') noteCommand('another', on);
    else a.end(why);
    assert.equal(a.id, null, `${why}: forgotten`);
    assert.equal(a.ended, why, `${why}: said`);
    assert.equal(on.open.has(a), false, `${why}: no longer open`);
    assert.notEqual(a.step(), first, `${why}: the next stepped value is a new adjustment`);
  }
});

test('another command ends it: one with no group (an undo, a redo) or another group; its own old identity does not', () => {
  const on: Adjustments = { open: new Set() };
  const next = ids(); // identities are unique on a screen (randomID)
  const a = createAdjustment(next, on);
  const b = createAdjustment(next, on);
  a.step();
  noteCommand(undefined, on); // Undo: no group
  assert.equal(a.ended, 'command');
  const a2 = a.step();
  const b1 = b.step();
  assert.equal(a.id, a2);
  noteCommand(b1, on); // another control's command
  assert.equal(a.ended, 'command', "another control's command ends it");
  assert.equal(b.id, b1, "and leaves that control's own");
  // a's value of an ended adjustment fired after a new one began: its own, and ends nothing.
  const a3 = a.step();
  noteCommand(a2, on);
  assert.equal(a.id, a3, 'its own older identity is its own');
});

test('telling: open and ended, so the binding listens only while one is open; ending twice tells once', () => {
  const a = createAdjustment(ids(), { open: new Set() });
  const told: boolean[] = [];
  const off = a.onOpen((o) => told.push(o));
  a.step();
  a.step();
  a.end('focus');
  a.end('focus');
  a.step();
  off();
  a.end('key');
  assert.deepEqual(told, [true, false, true]);
});

test("the step keys of a slider, a strip and a dial", () => {
  for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']) assert.equal(isStepKey({ key }), true, key);
  for (const key of ['Enter', ' ', 'Escape', 'Tab', 'z', 'Delete']) assert.equal(isStepKey({ key }), false, key);
});
