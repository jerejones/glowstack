// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { enterHint, holdHint, keyFor, KEYS, putOnReady, TABLE, WHERES, whereOf, type Action, type Context, type Key, type Where } from './keys.ts';

/** Every combination of what the screen holds. */
function contexts(): Context[] {
  const out: Context[] = [];
  for (let i = 0; i < 256; i++) {
    const c = { waiting: !!(i & 1), canPutOn: !!(i & 2), sub: !!(i & 4), chosen: !!(i & 8), holding: !!(i & 16), pending: !!(i & 32), walking: !!(i & 64), place: !!(i & 128) };
    // Put on can be pressed only with something waiting; holding, and a change unanswered, only while something waits.
    if (c.canPutOn && !c.waiting) continue;
    if (c.holding && !c.waiting) continue;
    if (c.pending && !c.waiting) continue;
    out.push(c);
  }
  return out;
}

const every = (fn: (k: Key, w: Where, c: Context, a: Action) => void) => {
  for (const k of KEYS) for (const w of WHERES) for (const c of contexts()) fn(k, w, c, keyFor(k, w, c));
};

/** The actions that change the lights. */
const HOUSE: readonly Action[] = ['putOn', 'undo', 'nudge'];

test('no empty cell: every key has a stated result from every place the keyboard can be', () => {
  // The table's own rows and columns, not only the ones this test names: a row added without every key fails here.
  const wheres = Object.keys(TABLE) as Where[];
  assert.deepEqual([...wheres].sort(), [...WHERES].sort(), 'WHERES lists every row of the table');
  for (const w of wheres) {
    const row = TABLE[w];
    for (const k of KEYS) assert.ok(row[k] !== undefined, `${k} on ${w} has no stated result`);
    assert.deepEqual(Object.keys(row).sort(), [...KEYS].sort(), `the row ${w} has exactly the table's keys`);
  }
  const ACTIONS: readonly Action[] = ['native', 'putOn', 'notNow', 'undo', 'discard', 'closeSub', 'unchoose', 'holdStart', 'holdEnd', 'openBar', 'closeBar', 'walk', 'turn', 'choose', 'widen', 'endWalk', 'stackArrow', 'takeOff', 'rowMenu', 'keep', 'nudge'];
  every((k, w, c, a) => assert.ok(ACTIONS.includes(a), `${k} on ${w} with ${JSON.stringify(c)} gives ${String(a)}`));
});

test('rule 1: in a text field every key but Escape, Ctrl K and Ctrl Enter is the field’s', () => {
  every((k, w, c, a) => {
    // Letting go of a held Space ends the hold wherever focus went (it changes no lights).
    if ((w !== 'text' && w !== 'bar') || k === 'CtrlEnter' || k === 'CtrlK' || k === 'Escape' || (k === 'SpaceUp' && c.holding)) return;
    assert.equal(a, 'native', `${k} in a field`);
  });
  // Escape in a field cancels the field, never the house; in the bar it closes the bar (the bar's own).
  for (const c of contexts()) {
    assert.equal(keyFor('Escape', 'text', c), 'native');
    assert.equal(keyFor('Escape', 'bar', c), 'native');
    // Ctrl K from a field goes to the bar; Ctrl Enter in the bar is the bar's button, not what is waiting.
    assert.equal(keyFor('CtrlK', 'text', c), 'openBar');
    assert.equal(keyFor('CtrlEnter', 'bar', c), 'native');
  }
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
      assert.ok(c.waiting && c.canPutOn && !c.pending, `${k} on ${w} put on with nothing that could be put on now`);
      assert.ok(putOnReady(c));
      assert.ok(k === 'Enter' || k === 'CtrlEnter', `${k} put on`);
    }
    if (a === 'undo') assert.equal(k, 'CtrlZ');
  });
  // Ctrl Enter does nothing when nothing is waiting.
  for (const w of WHERES) assert.equal(keyFor('CtrlEnter', w, { waiting: false, canPutOn: false, sub: false, chosen: false, holding: false, pending: false, walking: false, place: false }), 'native');
});

test('rule 3, review 1 M1: a change unanswered holds every key that puts on; the press does nothing and keeps nothing', () => {
  // The pending cell of every key that changes the house: no putOn from anywhere, only notNow or the
  // control's own; notNow is a press of Put on's key that does nothing (useKeys says so if its cap showed).
  every((k, w, c, a) => {
    if (!c.pending) return;
    assert.notEqual(a, 'putOn', `${k} on ${w} put on with a change unanswered`);
    const ready = keyFor(k, w, { ...c, pending: false, canPutOn: true });
    if (ready === 'putOn') assert.equal(a, 'notNow', `${k} on ${w}: the press is refused, not native or kept`);
    if (k === 'CtrlZ') assert.equal(a, ready, 'the house\'s Undo is the house\'s newest step, not the try-on\'s: a change to the try-on does not hold it');
  });
  // One rule for the key, the button and the cap: the cap shows only where the key puts on, and the key puts on only while putOnReady.
  for (const c of contexts()) for (const w of WHERES) {
    assert.equal(enterHint(w, c), keyFor('Enter', w, c) === 'putOn');
    if (enterHint(w, c)) assert.ok(putOnReady(c));
  }
  const ready = { waiting: true, canPutOn: true, sub: false, chosen: false, holding: false, pending: false, walking: false, place: false };
  assert.equal(keyFor('Enter', 'value', { ...ready, pending: true }), 'notNow', 'Enter on the slider whose change is unanswered');
  assert.equal(keyFor('CtrlEnter', 'text', { ...ready, pending: true }), 'notNow');
  assert.equal(keyFor('Enter', 'none', { ...ready, canPutOn: false }), 'notNow', 'busy or locked');
  assert.equal(keyFor('Enter', 'none', { ...ready, waiting: false, canPutOn: false }), 'native', 'nothing waiting: Enter is not Put on\'s');
  assert.equal(putOnReady({ ...ready, pending: true }), false);
});

test('rule 4: Space held shows what is on now only from the house or no control, and the hint follows', () => {
  every((k, w, c, a) => {
    if (a === 'holdStart') {
      assert.ok(w === 'house' || w === 'none', `Space held from ${w}`);
      assert.ok(c.waiting);
    }
    if (k === 'Space') assert.equal(holdHint(w, c), a === 'holdStart' || (c.holding && (w === 'house' || w === 'none')), `the hint on ${w}`);
  });
  const waiting = { waiting: true, canPutOn: true, sub: false, chosen: false, holding: false, pending: false, walking: false, place: false };
  assert.equal(holdHint('button', waiting), false, 'after a click on a look the keyboard is on the warm button: no Space cap');
  assert.equal(holdHint('house', waiting), true);
  assert.equal(holdHint('none', waiting), true);
  assert.equal(holdHint('text', waiting), false);
  assert.equal(holdHint('value', waiting), false);
  // Releasing Space always ends it; so does Escape.
  assert.equal(keyFor('SpaceUp', 'button', { ...waiting, holding: true }), 'holdEnd');
  assert.equal(keyFor('Escape', 'none', { ...waiting, holding: true }), 'holdEnd');
});

test('rule 5: Delete takes a look off only from its own chosen row; anywhere else it is the focused control\'s or nothing', () => {
  every((k, w, _c, a) => {
    if (a === 'takeOff') assert.ok(k === 'Delete' && w === 'chosenRow', `${k} on ${w} takes a look off`);
    if (k === 'Delete') assert.equal(a, w === 'chosenRow' ? 'takeOff' : 'native', `Delete on ${w}`);
  });
  // The cases D3a's entry names: Delete in the command bar and in a settings field, with a row chosen, take nothing off.
  for (const c of contexts()) {
    assert.equal(keyFor('Delete', 'bar', { ...c, chosen: true }), 'native');
    assert.equal(keyFor('Delete', 'text', { ...c, chosen: true }), 'native');
    assert.equal(keyFor('Delete', 'row', { ...c, chosen: true }), 'native', 'Up or Down to another row: Delete there does nothing');
  }
});

test('D3a: the stack\'s stops: the arrows move along it, the menu key opens a row\'s menu, a name chooses as a button', () => {
  for (const c of contexts()) {
    for (const w of ['names', 'row', 'chosenRow'] as const) assert.equal(keyFor('Arrow', w, c), 'stackArrow', w);
    assert.equal(keyFor('Arrow', 'handle', c), 'native', 'a handle\'s arrows move its end');
    for (const w of ['row', 'chosenRow', 'handle'] as const) assert.equal(keyFor('Menu', w, c), 'rowMenu', w);
    assert.equal(keyFor('Menu', 'names', c), 'native', 'on a place name the menu key does nothing');
    for (const w of ['names', 'row', 'chosenRow'] as const) {
      assert.equal(keyFor('Enter', w, c), 'native', 'Enter chooses (the stop\'s own press)');
      assert.equal(keyFor('Space', w, c), 'native', 'rule 2 and rule 4: Space presses it, and holds nothing');
    }
    for (const w of WHERES) if (!['row', 'chosenRow', 'handle'].includes(w)) assert.equal(keyFor('Menu', w, c), 'native', w);
  }
  const ready = { waiting: true, canPutOn: true, sub: false, chosen: true, holding: false, pending: false, walking: false, place: false };
  assert.equal(keyFor('Enter', 'handle', ready), 'putOn', 'after a handle is moved, Enter puts it on');
  assert.equal(keyFor('Escape', 'chosenRow', { ...ready, waiting: false, canPutOn: false }), 'unchoose');
  assert.equal(whereOf({ tag: 'button', stack: 'chosenRow' }), 'chosenRow');
  assert.equal(whereOf({ tag: 'div', role: 'slider', stack: 'handle' }), 'handle');
  assert.equal(whereOf({ tag: 'button', stack: 'row', inMenu: true }), 'menu');
});

test('review 1, M4: on a button in the bar\'s panel, Escape closes the bar, Ctrl K goes to its field, Enter and Space press the button', () => {
  for (const c of contexts()) {
    assert.equal(keyFor('Escape', 'barPanel', c), 'closeBar');
    assert.equal(keyFor('CtrlK', 'barPanel', c), 'openBar');
    assert.equal(keyFor('Enter', 'barPanel', c), 'native');
    assert.equal(keyFor('Space', 'barPanel', c), 'native');
    for (const k of ['CtrlEnter', 'CtrlZ', 'Delete', 'Arrow'] as const) assert.equal(keyFor(k, 'barPanel', c), 'native', `${k}: nothing reaches the house from inside the open bar`);
  }
  assert.equal(whereOf({ tag: 'button', barPanel: true }), 'barPanel');
  assert.equal(whereOf({ tag: 'button', barPanel: true, inMenu: true }), 'menu', 'a dialog opened over it is its own');
});

test('D4: Ctrl K goes to the bar from anywhere but an open menu or dialog', () => {
  for (const c of contexts()) {
    // A Workshop view has no command bar (W2b).
    for (const w of WHERES) assert.equal(keyFor('CtrlK', w, c), w === 'menu' || w === 'view' || w === 'calibrate' ? 'native' : 'openBar', w);
    // In the bar every key is the bar's: none reaches the house.
    for (const k of KEYS) {
      if (k === 'CtrlK' || (k === 'SpaceUp' && c.holding)) continue;
      assert.equal(keyFor(k, 'bar', c), 'native', `${k} in the bar`);
    }
  }
});

test('D5: on the house the arrows walk the strips, Enter chooses the one the keyboard is on, Escape widens', () => {
  const quiet: Context = { waiting: false, canPutOn: false, sub: false, chosen: false, holding: false, pending: false, walking: false, place: false };
  for (const c of contexts()) {
    assert.equal(keyFor('Arrow', 'house', c), 'walk');
    for (const w of WHERES) if (!['house', 'view', 'calibrate', 'names', 'row', 'chosenRow'].includes(w)) assert.equal(keyFor('Arrow', w, c), 'native', `arrows on ${w} are its own`);
    if (c.walking) assert.equal(keyFor('Enter', 'house', c), 'choose', 'Enter on a strip chooses, with or without something waiting');
  }
  assert.equal(keyFor('Enter', 'house', { ...quiet, waiting: true, canPutOn: true }), 'putOn', 'on the house with no strip, Enter has no other job');
  // Review 1, S2: Ctrl and an arrow turn and tilt the picture; anywhere else they are the focused control's (a word in a field).
  for (const c of contexts()) for (const w of WHERES) assert.equal(keyFor('CtrlArrow', w, c), w === 'house' || w === 'view' || w === 'calibrate' ? 'turn' : 'native', w);
  // WP9 review 1, S2: Shift and an arrow is the focused control's everywhere: a brightness strip steps a tenth (the
  // chosen row's at a desk, kit/range.ts's shiftStep), the picture its own; no row of the stack takes it.
  for (const c of contexts()) for (const w of WHERES) assert.equal(keyFor('ShiftArrow', w, c), 'native', w);
  assert.equal(keyFor('Escape', 'house', { ...quiet, walking: true, place: true }), 'widen', 'a chosen place widens a rung');
  assert.equal(keyFor('Escape', 'none', { ...quiet, place: true }), 'widen');
  assert.equal(keyFor('Escape', 'house', { ...quiet, walking: true }), 'endWalk');
  assert.equal(keyFor('Escape', 'house', { ...quiet, walking: true, place: true, waiting: true }), 'discard', 'what is waiting goes first');
  assert.equal(keyFor('Escape', 'house', { ...quiet, place: true, chosen: true }), 'unchoose', 'then the chosen row, then the place');
});

test('rule 6: Escape never changes the house and closes the innermost thing first', () => {
  every((k, w, c, a) => {
    if (k === 'Escape') assert.ok(!HOUSE.includes(a), `Escape on ${w}`);
  });
  const all = { waiting: true, canPutOn: true, sub: true, chosen: true, holding: false, pending: false, walking: false, place: false };
  assert.equal(keyFor('Escape', 'none', all), 'closeSub', 'a setting open in the panel first');
  assert.equal(keyFor('Escape', 'none', { ...all, sub: false }), 'discard', 'then what is waiting, all of it');
  assert.equal(keyFor('Escape', 'none', { ...all, sub: false, waiting: false, canPutOn: false }), 'unchoose', 'then the chosen row');
  assert.equal(keyFor('Escape', 'none', { waiting: false, canPutOn: false, sub: false, chosen: false, holding: false, pending: false, walking: false, place: false }), 'native');
  assert.equal(keyFor('Escape', 'menu', all), 'native', 'an open menu closes itself');
});

test('rule 6: Undo follows where the keyboard is, and leaves what is waiting alone', () => {
  for (const c of contexts()) {
    assert.equal(keyFor('CtrlZ', 'text', c), 'native', 'a field takes back typing');
    for (const w of ['button', 'value', 'house', 'names', 'row', 'chosenRow', 'handle', 'none'] as const) assert.equal(keyFor('CtrlZ', w, c), 'undo');
  }
});

test('Enter puts on only where it has no other job; Ctrl Enter from anywhere but a menu', () => {
  const ready = { waiting: true, canPutOn: true, sub: false, chosen: false, holding: false, pending: false, walking: false, place: false };
  assert.equal(keyFor('Enter', 'none', ready), 'putOn');
  assert.equal(keyFor('Enter', 'value', ready), 'putOn', 'after a drag the keyboard is on the slider');
  assert.equal(keyFor('Enter', 'house', ready), 'putOn');
  assert.equal(keyFor('Enter', 'button', ready), 'native', 'Enter on Discard discards');
  assert.equal(keyFor('Enter', 'text', ready), 'native');
  assert.equal(keyFor('Enter', 'none', { ...ready, canPutOn: false }), 'notNow', 'Put on is busy or disabled: nothing');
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

test('W2b: the house in a view changes nothing; arrows walk, Enter keeps the strip and never widens, Escape lets go then ends the walk', () => {
  for (const c of contexts()) {
    for (const k of KEYS) {
      const a = keyFor(k, 'view', c);
      assert.ok(!['putOn', 'undo', 'discard', 'holdStart', 'openBar', 'choose', 'widen'].includes(a), `${k} in a view gives ${a}`);
    }
    assert.equal(keyFor('Arrow', 'view', c), 'walk');
    assert.equal(keyFor('CtrlArrow', 'view', c), 'turn');
    assert.equal(keyFor('Enter', 'view', c), c.walking ? 'keep' : 'native');
    assert.equal(keyFor('Escape', 'view', c), c.chosen ? 'unchoose' : c.walking ? 'endWalk' : 'native');
  }
  assert.equal(whereOf({ tag: 'canvas', house: true, view: true }), 'view');
  assert.equal(whereOf({ tag: 'canvas', house: true }), 'house');
});

// W8: the house on Calibrate's page at a desk. While Calibrate lights (walking), the arrows move the mark one light;
// idle they do nothing. No other key there changes anything: Enter and Space are the focused button's (rule 2), Escape
// changes nothing (rule 6), Ctrl Z is never the session's Undo, Ctrl K opens no bar.
test('Calibrate\'s row: the arrows move the mark only while it lights; nothing else is the page\'s', () => {
  for (const c of contexts()) {
    assert.equal(keyFor('Arrow', 'calibrate', c), c.walking ? 'nudge' : 'native');
    assert.equal(keyFor('CtrlArrow', 'calibrate', c), 'turn');
    for (const k of ['Enter', 'CtrlEnter', 'CtrlZ', 'Escape', 'Space', 'CtrlK', 'Delete'] as const) assert.equal(keyFor(k, 'calibrate', c), 'native', k);
  }
  assert.equal(whereOf({ tag: 'canvas', house: true, calibrate: true }), 'calibrate');
});
