// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The guard's rules (gestures.ts), each by the sequence of events that
// tests it, as the document and the control see it. A press is a pointer's down and lift on
// the control; its click comes as the browser makes one (trusted, detail
// 1) or as a script or React Aria's fallback does (not trusted).

import test from 'node:test';
import assert from 'node:assert/strict';
import { createGestures, inert, reasonOff, type Gestures, type Seen } from './gestures.ts';

/** rig: the page's gestures and one control, able to act unless said. */
function rig(off = false) {
  const g = createGestures();
  const c = g.seen(off);
  return { g, c };
}

/** down and up: a pointer's press on the control (a finger, or a mouse's button). */
function down(g: Gestures, c: Seen, { id = 1, button = 0, unavailable = false } = {}) {
  g.pointerDown(id, button);
  g.downOn(c, unavailable);
}
function up(g: Gestures, c: Seen, id = 1) {
  g.pointerLift(id);
  g.upOn(c);
}
/** clicked: the browser's click after a press, or a script's (React Aria's fallback). */
const clicked = (g: Gestures, c: Seen, by: 'browser' | 'script' = 'browser') => {
  g.click(by === 'browser', by === 'browser' ? 1 : 0);
  return g.clickOn(c);
};
/** reports: a report made now, by the gesture of the event being handled. */
const reports = (g: Gestures, c: Seen) => g.judge(g.current, c);

test('reasonOff: its own reason first; a control that changes the lights takes the lost link\'s while they are not live', () => {
  const live = { live: true, reason: 'Reconnecting to Glowstack…' };
  const lost = { live: false, reason: 'Reconnecting to Glowstack…' };
  assert.equal(reasonOff(null, true, live), null);
  assert.equal(reasonOff(null, true, lost), 'Reconnecting to Glowstack…');
  assert.equal(reasonOff(undefined, false, lost), null, 'a control that changes no light stays');
  assert.equal(reasonOff('12 bands is the most', true, lost), '12 bands is the most');
  assert.equal(reasonOff('', true, live), null);
});

test('inert: disabled for a reason, busy or read-only', () => {
  assert.equal(inert({ why: null }), false);
  assert.equal(inert({ why: 'Nothing is on here' }), true);
  assert.equal(inert({ why: null, busy: true }), true);
  assert.equal(inert({ why: null, readOnly: true }), true);
});

test('a tap on a control able to act: its click and its report go through, once', () => {
  const { g, c } = rig();
  down(g, c);
  up(g, c);
  assert.equal(clicked(g, c), true);
  assert.equal(reports(g, c), true);
  // the same sequence lends nothing to a second click, the browser's or React Aria's fallback (M11)
  assert.equal(clicked(g, c, 'script'), false);
  assert.equal(clicked(g, c), false);
});

test('a press begun while the control is inert never acts, whatever it becomes before the release', () => {
  const { g, c } = rig(true);
  down(g, c);
  g.draw(c, false); // the link back while held
  up(g, c);
  assert.equal(clicked(g, c), false);
  assert.equal(clicked(g, c, 'script'), false, 'nor the delayed click after it');
  // a new press now does
  down(g, c, { id: 2 });
  up(g, c, 2);
  assert.equal(clicked(g, c), true);
});

test('a press begun able and cut while held reports nothing after the cut, released in place or moved, the link back or not', () => {
  for (const back of [false, true]) {
    const { g, c } = rig();
    down(g, c);
    g.draw(c, true); // the link lost while held
    g.pointerMove(1);
    assert.equal(reports(g, c), false, 'a move after the cut reports nothing');
    if (back) g.draw(c, false);
    up(g, c);
    assert.equal(clicked(g, c), false, `released ${back ? 'after the link came back' : 'while lost'}`);
  }
});

test('a key held across the loss, let go after the link is back, activates nothing', () => {
  for (const key of [' ', 'Enter']) {
    const { g, c } = rig();
    g.keyDown(key, false);
    g.draw(c, true);
    g.draw(c, false);
    g.keyDown(key, true); // a held key repeats: the same gesture
    assert.equal(reports(g, c), false, `${JSON.stringify(key)} repeating`);
    // the activation: Enter's on its (repeated) way down, Space's on its way up
    if (key === ' ') g.keyUp(key);
    g.click(true, 0);
    assert.equal(g.clickOn(c), false, JSON.stringify(key));
  }
});

test('a key pressed while able activates: Enter going down, Space coming up', () => {
  for (const [key, on] of [['Enter', 'down'], [' ', 'up']] as const) {
    const { g, c } = rig();
    g.keyDown(key, false);
    if (on === 'up') g.keyUp(key);
    g.click(true, 0);
    assert.equal(g.clickOn(c), true, JSON.stringify(key));
  }
});

test('a press begun on a part at its limit never acts, though a sibling clears the limit before the release (M13)', () => {
  const { g, c } = rig();
  down(g, c, { unavailable: true }); // a stepper's minus at its least
  g.keyDown(' ', false); // the sibling steps, by key: its own gesture, its own report
  assert.equal(reports(g, c), true, 'the sibling\'s own step');
  g.keyUp(' ');
  g.pointerMove(1);
  up(g, c);
  assert.equal(clicked(g, c), false);
  assert.equal(clicked(g, c, 'script'), false);
});

test('a refused press lends no permit to a newer press held on the control, nor to a script\'s click (M11)', () => {
  const { g, c } = rig(true); // an Apply that waits: the number is wrong
  down(g, c);
  up(g, c);
  g.draw(c, false); // the number made right
  g.pointerDown(2, 2); // the right button, held on it
  g.downOn(c, false);
  assert.equal(clicked(g, c, 'script'), false, 'React Aria\'s fallback for the refused press');
  g.pointerDown(3, 0); // the left, held on it
  g.downOn(c, false);
  assert.equal(clicked(g, c, 'script'), false, 'nor a script\'s click while it is held');
});

test('a press the browser took for a scroll (cancelled) clicks nothing', () => {
  const { g, c } = rig();
  down(g, c);
  g.pointerLift(1);
  g.cancelOn(c);
  assert.equal(clicked(g, c), false);
  assert.equal(clicked(g, c, 'script'), false);
});

test('only the main button\'s press can click', () => {
  const { g, c } = rig();
  down(g, c, { button: 2 });
  up(g, c);
  assert.equal(clicked(g, c), false);
});

test('a press that went down elsewhere lends nothing to a click on this control', () => {
  const { g, c } = rig();
  const other = g.seen(false);
  down(g, other);
  up(g, other);
  assert.equal(clicked(g, c), false);
});

test('a step taken for a press reports with that press\'s permit: never after the control goes inert, nor once it is able again (a held stepper)', () => {
  const { g, c } = rig();
  down(g, c);
  const g0 = g.current;
  assert.equal(g.judge(g0, c), true, 'a step while held and able');
  g.draw(c, true);
  assert.equal(g.judge(g0, c), false, 'cut: the hold stops reporting');
  g.draw(c, false);
  assert.equal(g.judge(g0, c), false, 'and does not start again when the link is back');
});

test('assistive activation (a click with no pointer or key): through unless a press on the control is held or was refused', () => {
  const { g, c } = rig();
  g.click(true, 0);
  assert.equal(g.clickOn(c), true, 'a new activation');
  down(g, c);
  g.click(true, 0);
  assert.equal(g.clickOn(c), false, 'not while a press is held on it');
  up(g, c);
  const r = rig(true);
  down(r.g, r.c);
  up(r.g, r.c);
  r.g.draw(r.c, false);
  r.g.click(true, 0);
  assert.equal(r.g.clickOn(r.c), false, 'not after a refused press, until an action is accepted');
});

test('a form submit and every report are judged by the gesture of the event that caused them', () => {
  const { g, c } = rig();
  g.keyDown('Enter', false);
  assert.equal(reports(g, c), true, 'Enter in a live form submits');
  g.draw(c, true); // the form starts to wait
  assert.equal(reports(g, c), false, 'the same Enter, now the form waits');
  g.draw(c, false);
  assert.equal(reports(g, c), false, 'and after the wait');
  g.keyUp('Enter');
  g.keyDown('Enter', false);
  assert.equal(reports(g, c), true, 'a fresh Enter submits');
});

test('focus entering a text field is a gesture of its own: typed in while able, it reports', () => {
  const { g, c } = rig();
  g.focusText();
  assert.equal(reports(g, c), true);
  g.draw(c, true);
  g.draw(c, false);
  assert.equal(reports(g, c), false, 'a focus from before the loss lends nothing after it');
});

test('a guard inside another judges the click on its own, after the outer one has matched it', () => {
  const g = createGestures();
  const outer = g.seen(false);
  const inner = g.seen(false);
  g.pointerDown(1, 0);
  g.downOn(outer, false); // capture: the outer guard first
  g.downOn(inner, false);
  g.pointerLift(1);
  g.upOn(outer);
  g.upOn(inner);
  g.click(true, 1);
  assert.equal(g.clickOn(outer), true);
  assert.equal(g.clickOn(inner), true, 'the inner control\'s own press');
  // the inner one inert: refused there, though the outer let it through
  g.pointerDown(2, 0);
  g.downOn(outer, false);
  g.downOn(inner, false);
  g.draw(inner, true);
  g.pointerLift(2);
  g.upOn(outer);
  g.upOn(inner);
  g.click(true, 1);
  assert.equal(g.clickOn(outer), true);
  assert.equal(g.clickOn(inner), false);
});

// K2f: a kit Menu runs a line's action for the key's own down (control.tsx, keyed), given its event, so a listener's
// click inside that down's dispatch (refused, current then unmatched) changes nothing of the key's gesture or permit.
// K2f review 1, N1: the key's gesture is answered only for that very event, a person's first down, still in its
// dispatch: a key's name, an old event, a repeat, a script's keydown are no authority.
test("keyFor: the gesture of the key down being dispatched, for that event only", () => {
  const { g, c } = rig();
  const ev = (key: string, o: { repeat?: boolean; trusted?: boolean } = {}) => ({ key, repeat: !!o.repeat, isTrusted: o.trusted ?? true, eventPhase: 1 });
  const enter = ev('Enter');
  g.keyDown('Enter', false, enter);
  const key = g.keyFor(enter);
  assert.ok(key && key.kind === 'key');
  assert.equal(clicked(g, c, 'script'), false, "a listener's script click inside the down: refused");
  assert.equal(g.current?.kind, 'unmatched', 'and it leaves current unmatched');
  assert.equal(g.keyFor(enter), key, "the key's own gesture is unchanged");
  assert.equal(g.judge(key, c), true, 'and it holds its permit');
  // A stale key (the reviewer's lifetime probe): after its up, a blur, another key and a script click, the old event,
  // its dispatch over, is no one's; nor is a copy of it with its phase.
  (enter as { eventPhase: number }).eventPhase = 0;
  g.keyUp('Enter');
  g.blur();
  g.keyDown('x', false, ev('x'));
  clicked(g, c, 'script');
  assert.equal(g.keyFor(enter), null, 'the old down, its dispatch over');
  assert.equal(g.keyFor({ ...enter, eventPhase: 1 }), null, 'another event that names the same key');
  // A repeat, and a script's keydown, are no authority either.
  const held = ev('Enter');
  g.keyDown('Enter', false, held);
  const repeat = ev('Enter', { repeat: true });
  g.keyDown('Enter', true, repeat);
  assert.equal(g.keyFor(repeat), null, 'a repeat');
  assert.equal(g.keyFor(held), null, 'the down before its repeat: not the latest');
  const scripted = ev('Enter', { trusted: false });
  g.keyDown('Enter', false, scripted);
  assert.equal(g.keyFor(scripted), null, "a script's keydown");
  const fresh = ev('Enter');
  g.keyDown('Enter', false, fresh);
  assert.notEqual(g.keyFor(fresh), key, 'a new down is a new gesture');
  const off = rig(true);
  const down = ev('Enter');
  off.g.keyDown('Enter', false, down);
  assert.equal(off.g.judge(off.g.keyFor(down), off.c), false, 'a key on an inert control has no permit');
});
