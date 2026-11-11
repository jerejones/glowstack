// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { enterHint, holdHint, keyFor, KEYS, WHERES, whereOf, type Action, type Context, type Key, type Where } from './keys.ts';

/** Every combination of what the screen holds. */
function contexts(): Context[] {
  const out: Context[] = [];
  for (let i = 0; i < 32; i++) {
    const c = { waiting: !!(i & 1), canPutOn: !!(i & 2), sub: !!(i & 4), chosen: !!(i & 8), holding: !!(i & 16) };
    // Put on can be pressed only with something waiting; holding only while something waits.
    if (c.canPutOn && !c.waiting) continue;
    if (c.holding && !c.waiting) continue;
    out.push(c);
  }
  return out;
}

const every = (fn: (k: Key, w: Where, c: Context, a: Action) => void) => {
  for (const k of KEYS) for (const w of WHERES) for (const c of contexts()) fn(k, w, c, keyFor(k, w, c));
};

/** The actions that change the lights. */
const HOUSE: readonly Action[] = ['putOn', 'undo'];

test('every cell has a stated result', () => {
  every((k, w, c, a) => assert.ok(a, `${k} on ${w} with ${JSON.stringify(c)}`));
});

test('rule 1: in a text field every key but Escape, Ctrl K and Ctrl Enter is the field’s', () => {
  every((k, w, c, a) => {
    // Letting go of a held Space ends the hold wherever focus went (it changes no lights).
    if (w !== 'text' || k === 'CtrlEnter' || k === 'Escape' || (k === 'SpaceUp' && c.holding)) return;
    assert.equal(a, 'native', `${k} in a field`);
  });
  // Escape in a field cancels the field, never the house.
  for (const c of contexts()) assert.equal(keyFor('Escape', 'text', c), 'native');
});

test('rule 2: Space and Enter on a focused button do what the button says, nothing else', () => {
  for (const c of contexts()) {
    assert.equal(keyFor('Enter', 'button', c), 'native');
    assert.equal(keyFor('Space', 'button', c), 'native');
    assert.equal(keyFor('Space', 'menu', c), 'native');
    assert.equal(keyFor('Enter', 'menu', c), 'native');
  }
});

test('rule 3: a key changes the house only as the warm button would, and only while it can be pressed', () => {
  every((k, w, c, a) => {
    if (a === 'putOn') {
      assert.ok(c.waiting && c.canPutOn, `${k} on ${w} put on with nothing that could be put on`);
      assert.ok(k === 'Enter' || k === 'CtrlEnter', `${k} put on`);
    }
    if (a === 'undo') assert.equal(k, 'CtrlZ');
  });
  // Ctrl Enter does nothing when nothing is waiting.
  for (const w of WHERES) assert.equal(keyFor('CtrlEnter', w, { waiting: false, canPutOn: false, sub: false, chosen: false, holding: false }), 'native');
});

test('rule 4: Space held shows what is on now only from the house or no control, and the hint follows', () => {
  every((k, w, c, a) => {
    if (a === 'holdStart') {
      assert.ok(w === 'house' || w === 'none', `Space held from ${w}`);
      assert.ok(c.waiting);
    }
    if (k === 'Space') assert.equal(holdHint(w, c), a === 'holdStart' || (c.holding && (w === 'house' || w === 'none')), `the hint on ${w}`);
  });
  const waiting = { waiting: true, canPutOn: true, sub: false, chosen: false, holding: false };
  assert.equal(holdHint('button', waiting), false, 'after a click on a look the keyboard is on the warm button: no Space cap');
  assert.equal(holdHint('house', waiting), true);
  assert.equal(holdHint('none', waiting), true);
  assert.equal(holdHint('text', waiting), false);
  assert.equal(holdHint('value', waiting), false);
  // Releasing Space always ends it; so does Escape.
  assert.equal(keyFor('SpaceUp', 'button', { ...waiting, holding: true }), 'holdEnd');
  assert.equal(keyFor('Escape', 'none', { ...waiting, holding: true }), 'holdEnd');
});

test('rule 5: no cell of this table takes a look off', () => {
  every((_k, _w, _c, a) => assert.ok(!['takeOff', 'delete'].includes(a)));
});

test('rule 6: Escape never changes the house and closes the innermost thing first', () => {
  every((k, w, c, a) => {
    if (k === 'Escape') assert.ok(!HOUSE.includes(a), `Escape on ${w}`);
  });
  const all = { waiting: true, canPutOn: true, sub: true, chosen: true, holding: false };
  assert.equal(keyFor('Escape', 'none', all), 'closeSub', 'a setting open in the panel first');
  assert.equal(keyFor('Escape', 'none', { ...all, sub: false }), 'discard', 'then what is waiting, all of it');
  assert.equal(keyFor('Escape', 'none', { ...all, sub: false, waiting: false, canPutOn: false }), 'unchoose', 'then the chosen row');
  assert.equal(keyFor('Escape', 'none', { waiting: false, canPutOn: false, sub: false, chosen: false, holding: false }), 'native');
  assert.equal(keyFor('Escape', 'menu', all), 'native', 'an open menu closes itself');
});

test('rule 6: Undo follows where the keyboard is, and leaves what is waiting alone', () => {
  for (const c of contexts()) {
    assert.equal(keyFor('CtrlZ', 'text', c), 'native', 'a field takes back typing');
    for (const w of ['button', 'value', 'house', 'none'] as const) assert.equal(keyFor('CtrlZ', w, c), 'undo');
  }
});

test('Enter puts on only where it has no other job; Ctrl Enter from anywhere but a menu', () => {
  const ready = { waiting: true, canPutOn: true, sub: false, chosen: false, holding: false };
  assert.equal(keyFor('Enter', 'none', ready), 'putOn');
  assert.equal(keyFor('Enter', 'value', ready), 'putOn', 'after a drag the keyboard is on the slider');
  assert.equal(keyFor('Enter', 'house', ready), 'putOn');
  assert.equal(keyFor('Enter', 'button', ready), 'native', 'Enter on Discard discards');
  assert.equal(keyFor('Enter', 'text', ready), 'native');
  assert.equal(keyFor('Enter', 'none', { ...ready, canPutOn: false }), 'native', 'Put on is busy or disabled');
  for (const w of ['text', 'button', 'value', 'house', 'none'] as const) assert.equal(keyFor('CtrlEnter', w, ready), 'putOn', w);
  assert.equal(keyFor('CtrlEnter', 'menu', ready), 'native');
  assert.equal(enterHint('value', ready), true);
  assert.equal(enterHint('button', ready), false);
});

test('where the keyboard is, from the focused element', () => {
  assert.equal(whereOf(null), 'none');
  assert.equal(whereOf({ tag: 'body' }), 'none');
  assert.equal(whereOf({ tag: 'h1' }), 'none');
  assert.equal(whereOf({ tag: 'input', type: 'text' }), 'text');
  assert.equal(whereOf({ tag: 'input', type: 'number' }), 'text');
  assert.equal(whereOf({ tag: 'input', type: 'search' }), 'text');
  assert.equal(whereOf({ tag: 'input', type: 'range' }), 'value');
  assert.equal(whereOf({ tag: 'input', type: 'checkbox' }), 'button');
  assert.equal(whereOf({ tag: 'textarea' }), 'text');
  assert.equal(whereOf({ tag: 'div', contentEditable: true }), 'text');
  assert.equal(whereOf({ tag: 'canvas', house: true }), 'house');
  assert.equal(whereOf({ tag: 'button' }), 'button');
  assert.equal(whereOf({ tag: 'a' }), 'button');
  assert.equal(whereOf({ tag: 'div', role: 'switch' }), 'button');
  assert.equal(whereOf({ tag: 'div', role: 'slider' }), 'value');
  assert.equal(whereOf({ tag: 'button', inMenu: true }), 'menu');
  assert.equal(whereOf({ tag: 'input', type: 'text', inMenu: true }), 'menu');
});
