// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { enterHint, holdHint, keyFor, KEYS, putOnReady, SHOW_TABLE, SHOW_WHERES, showKeyFor, showWhereOf, TABLE, WHERES, whereOf, type Action, type Context, type Key, type ShowAction, type ShowContext, type ShowWhere, type Where } from './keys.ts';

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
const HOUSE: readonly Action[] = ['putOn', 'undo', 'redo', 'nudge'];

test('no empty cell: every key has a stated result from every place the keyboard can be', () => {
  // The table's own rows and columns, not only the ones this test names: a row added without every key fails here.
  const wheres = Object.keys(TABLE) as Where[];
  assert.deepEqual([...wheres].sort(), [...WHERES].sort(), 'WHERES lists every row of the table');
  for (const w of wheres) {
    const row = TABLE[w];
    for (const k of KEYS) assert.ok(row[k] !== undefined, `${k} on ${w} has no stated result`);
    assert.deepEqual(Object.keys(row).sort(), [...KEYS].sort(), `the row ${w} has exactly the table's keys`);
  }
  const ACTIONS: readonly Action[] = ['native', 'putOn', 'notNow', 'undo', 'redo', 'discard', 'closeSub', 'unchoose', 'holdStart', 'holdEnd', 'openBar', 'closeBar', 'walk', 'turn', 'choose', 'add', 'widen', 'endWalk', 'stackArrow', 'takeOff', 'rowMenu', 'keep', 'nudge'];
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
    if (a === 'redo') assert.equal(k, 'Redo');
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
    // FX7, G: Shift Enter on the walked strip is a Shift click (adds it, or takes it out); nowhere else is it the studio's.
    assert.equal(keyFor('ShiftEnter', 'house', c), c.walking ? 'add' : 'native');
    for (const w of WHERES) if (w !== 'house') assert.equal(keyFor('ShiftEnter', w, c), 'native', `Shift Enter on ${w} is its own`);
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

// The show editor's column (T1, T2a, T2b).

/** Every combination of what the editor holds. */
function showContexts(): ShowContext[] {
  const out: ShowContext[] = [];
  for (let i = 0; i < 8; i++) out.push({ chosen: !!(i & 1), showCue: !!(i & 2), inner: !!(i & 4) });
  return out;
}
const everyShow = (fn: (k: Key, w: ShowWhere, c: ShowContext, a: ShowAction) => void) => {
  for (const k of KEYS) for (const w of SHOW_WHERES) for (const c of showContexts()) fn(k, w, c, showKeyFor(k, w, c));
};

test('the editor: no empty cell, and every result one of its actions', () => {
  const wheres = Object.keys(SHOW_TABLE) as ShowWhere[];
  assert.deepEqual([...wheres].sort(), [...SHOW_WHERES].sort(), 'SHOW_WHERES lists every row');
  for (const w of wheres) {
    for (const k of KEYS) assert.ok(SHOW_TABLE[w][k] !== undefined, `${k} on ${w} has no stated result`);
    assert.deepEqual(Object.keys(SHOW_TABLE[w]).sort(), [...KEYS].sort(), `the row ${w} has exactly the table's keys`);
  }
  const ACTIONS: readonly ShowAction[] = ['native', 'quiet', 'play', 'undo', 'redo', 'unchoose', 'backOut', 'remove', 'nudge', 'seek', 'open'];
  everyShow((k, w, c, a) => assert.ok(ACTIONS.includes(a), `${k} on ${w} with ${JSON.stringify(c)} gives ${String(a)}`));
});

test('the editor, rule 3: nothing is waiting; Enter and Ctrl Enter never put the show on the house', () => {
  // No action of the editor's table reaches the house (the type has none); Enter is the focused control's or opens a
  // show inside the show, and Ctrl Enter does nothing, its browser meaning held back, outside a field and a menu.
  everyShow((k, w, c, a) => {
    if (k === 'Enter') assert.ok(a === 'native' || a === 'open', `Enter on ${w} gives ${a}`);
    if (k === 'CtrlEnter') assert.equal(a, 'quiet', `Ctrl Enter on ${w}`);
  });
  assert.equal(showKeyFor('Enter', 'cue', { chosen: true, showCue: true, inner: false }), 'open');
  assert.equal(showKeyFor('Enter', 'cue', { chosen: false, showCue: true, inner: false }), 'native', 'a show cue not chosen: Enter chooses it first');
});

test('the editor, rules 1 and 2: a field’s keys are its own; Space and Enter press a focused button or cue', () => {
  for (const k of KEYS) if (k !== 'CtrlEnter' && k !== 'Escape') assert.equal(showKeyFor(k, 'text', { chosen: true, showCue: false, inner: true }), 'native', `${k} in a field`);
  // Escape undoes one thing, the innermost first (FX4, T24): a field's typing, then the chosen thing.
  assert.equal(showKeyFor('Escape', 'text', { chosen: true, showCue: false, inner: true, typing: true }), 'native', 'Escape with typing in the field: the field\'s');
  assert.equal(showKeyFor('Escape', 'text', { chosen: true, showCue: false, inner: true, typing: false }), 'unchoose', 'then the choice');
  for (const w of ['button', 'cue', 'act', 'value'] as const) {
    assert.equal(showKeyFor('Space', w, { chosen: false, showCue: false, inner: false }), 'native', `Space on ${w}`);
    assert.equal(showKeyFor('Enter', w, { chosen: false, showCue: false, inner: false }), 'native', `Enter on ${w}`);
  }
});

test('the editor: Space plays and pauses from the timeline, the playhead, a handle, the house or nothing', () => {
  for (const w of ['timeline', 'playhead', 'handle', 'house', 'none'] as const) assert.equal(showKeyFor('Space', w, { chosen: false, showCue: false, inner: false }), 'play', w);
  everyShow((k, w, _c, a) => {
    if (a === 'play') assert.equal(k, 'Space', `${k} on ${w} plays`);
  });
});

test('the editor, rule 5: Delete takes out a cue only from that cue; the arrows move only what the keyboard is on', () => {
  everyShow((k, w, _c, a) => {
    if (a === 'remove') assert.deepEqual([k, w], ['Delete', 'cue']);
    if (a === 'nudge') assert.ok(k === 'Arrow' && (w === 'cue' || w === 'handle' || w === 'act'), `${k} on ${w} nudges`);
    if (a === 'seek') assert.deepEqual([k, w], ['Arrow', 'playhead']);
  });
  assert.equal(showKeyFor('Delete', 'cue', { chosen: false, showCue: false, inner: false }), 'remove');
});

test('the editor, rule 6: Escape lets go of the chosen thing, then backs out; Undo is the editor’s, never the house’s', () => {
  everyShow((k, w, c, a) => {
    if (k === 'Escape' && w !== 'text' && w !== 'menu') assert.equal(a, c.chosen ? 'unchoose' : c.inner ? 'backOut' : 'native', `Escape on ${w}`);
    if (k === 'CtrlZ') assert.ok(a === 'undo' || ((w === 'text' || w === 'menu') && a === 'native'), `Ctrl Z on ${w} gives ${a}`);
  });
});

test('the editor: where the keyboard is, from the focused element', () => {
  assert.equal(showWhereOf(null), 'none');
  assert.equal(showWhereOf({ tag: 'button', part: 'cue' }), 'cue');
  assert.equal(showWhereOf({ tag: 'div', part: 'handle', role: 'slider' }), 'handle');
  assert.equal(showWhereOf({ tag: 'div', part: 'playhead', role: 'slider' }), 'playhead');
  assert.equal(showWhereOf({ tag: 'div', part: 'timeline' }), 'timeline');
  assert.equal(showWhereOf({ tag: 'button', part: 'cue', inMenu: true }), 'menu');
  assert.equal(showWhereOf({ tag: 'input', type: 'text' }), 'text');
  assert.equal(showWhereOf({ tag: 'canvas', house: true }), 'house');
  assert.equal(showWhereOf({ tag: 'button' }), 'button');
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

// Redo (decision 33): the design's keys name none, so the platform's two (Ctrl Shift Z, Ctrl Y), wherever Ctrl Z is
// the house's Undo, and the field's or the browser's wherever Ctrl Z is (a field, the bar, a menu, a view). The show
// editor's Redo is the same rule over its own Undo (FX4, T34; review 1, M2): a text field keeps both.
test("Redo is wherever Undo is, and the field's where Ctrl Z is", () => {
  every((_k, w, c) => {
    const undo = keyFor('CtrlZ', w, c);
    assert.equal(keyFor('Redo', w, c), undo === 'undo' ? 'redo' : 'native', `Redo on ${w}`);
  });
  everyShow((_k, w, c) => assert.equal(showKeyFor('Redo', w, c), showKeyFor('CtrlZ', w, c) === 'undo' ? 'redo' : 'native', `the editor's Redo on ${w}`));
  assert.equal(showKeyFor('Redo', 'text', { chosen: false, showCue: false, inner: false }), 'native', "a text field's own redo");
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
