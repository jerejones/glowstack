// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A stepper button's press (pressRepeat.ts), on a clock the test moves:
// a scroll begun on the button steps nothing, a tap steps once, a finger
// held still repeats and owns the touch until it lifts, a slow start and
// then a pan is the page's, a mouse steps at once, a key on its press,
// and every step carries its own press's permit. The press events are
// React Aria's (a scroll's pointercancel ends the press with no press);
// that the browser honours a prevented touchmove is the browser's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPressRepeat, HOLD_MS, REPEAT_MS } from './pressRepeat.ts';

/** A clock the test moves by hand. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimeout(fn: () => void, ms: number) {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout(t: unknown) {
      timers.delete(t as number);
    },
    run(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
    get pending() {
      return timers.size;
    },
  };
}

function button() {
  const clock = fakeClock();
  let permits = 0;
  const steps: number[] = [];
  // The endings from outside the button (the window blurred), as the owner's watchEnds delivers them.
  let abandon: (() => void) | null = null;
  const m = createPressRepeat<number>((p) => steps.push(p), () => ++permits, clock, (fn) => {
    abandon = fn;
    return () => void (abandon = null);
  });
  return { m, clock, steps, blur: () => abandon?.(), listening: () => abandon !== null };
}

test('the design\'s figures: a hold is claimed at 450 ms, and repeats every 80 ms', () => {
  assert.equal(HOLD_MS, 450);
  assert.equal(REPEAT_MS, 80);
});

test('a scroll begun on the button steps nothing: the press ends (the browser took it) before the hold', () => {
  const { m, clock, steps } = button();
  m.pressStart('touch');
  clock.run(120); // the finger moves; the browser decides it is a scroll
  assert.equal(m.touchMove(), false, 'the pan is not prevented');
  m.pressEnd(); // pointercancel: React Aria ends the press, and sends no press
  clock.run(2000);
  m.lifted();
  assert.deepEqual(steps, []);
  assert.equal(clock.pending, 0, 'no timer left behind');
});

test('a slow start, then a pan, steps nothing, however long the slow start, as long as it is short of the hold', () => {
  const { m, clock, steps } = button();
  m.pressStart('touch');
  clock.run(HOLD_MS - 1);
  assert.equal(m.touchMove(), false);
  m.pressEnd();
  clock.run(1000);
  assert.deepEqual(steps, []);
});

test('a tap steps once, at its press', () => {
  const { m, clock, steps } = button();
  m.pressStart('touch');
  clock.run(60);
  m.pressEnd();
  m.press();
  m.lifted();
  clock.run(1000);
  assert.deepEqual(steps, [1]);
});

test('a finger held still claims the hold: it steps, repeats, and owns the touch until it lifts, even after the press ended', () => {
  const { m, clock, steps } = button();
  m.pressStart('touch');
  clock.run(HOLD_MS - 1);
  assert.deepEqual(steps, [], 'nothing before the hold');
  clock.run(1);
  assert.deepEqual(steps, [1], 'the hold steps');
  assert.equal(m.touchMove(), true, 'the pan is prevented from now on');
  clock.run(REPEAT_MS * 3);
  assert.equal(steps.length, 4, 'and repeats');
  m.pressEnd(); // the finger panned off the button
  assert.equal(m.touchMove(), true, 'still the hold\'s: the page does not scroll');
  clock.run(1000);
  assert.equal(steps.length, 4, 'no step after the press ended');
  m.press(); // React Aria may still call press for the hold's lift
  assert.equal(steps.length, 4, 'a hold that stepped steps no more at its press');
  m.lifted();
  assert.equal(m.touchMove(), false, 'lifted: the next touch is free');
});

test('a mouse steps at once and repeats while held, and its press steps no second time', () => {
  const { m, clock, steps } = button();
  m.pressStart('mouse');
  assert.deepEqual(steps, [1]);
  clock.run(HOLD_MS + REPEAT_MS);
  assert.equal(steps.length, 3);
  m.pressEnd();
  m.press();
  clock.run(1000);
  assert.equal(steps.length, 3);
});

test('a key steps on its press only; a held key repeats by itself (each repeat is a press)', () => {
  const { m, clock, steps } = button();
  m.pressStart('keyboard');
  clock.run(2000);
  assert.deepEqual(steps, [], 'no hold timer for a key');
  m.press();
  m.pressEnd();
  assert.deepEqual(steps, [1]);
  m.pressStart('virtual');
  m.press();
  assert.deepEqual(steps, [1, 2]);
});

test('disabled during a hold: no more steps', () => {
  const { m, clock, steps } = button();
  m.pressStart('mouse');
  clock.run(HOLD_MS);
  const n = steps.length;
  m.disabled();
  clock.run(2000);
  assert.equal(steps.length, n);
  assert.equal(clock.pending, 0);
});

test('every step carries the permit of the press it belongs to, taken when that press started', () => {
  const { m, clock, steps } = button();
  m.pressStart('mouse');
  clock.run(HOLD_MS);
  m.pressEnd();
  m.pressStart('touch');
  m.pressEnd();
  m.press();
  assert.deepEqual(steps, [1, 1, 2], 'the hold\'s steps are press 1\'s, the tap press 2\'s');
});

// WP6 review 3, R3-M3: a press and its hold are a gesture, and stop on every ending the owner knows.
test('a hold established with the mouse stops when the window blurs, and steps nothing more until a fresh press', () => {
  const { m, clock, steps, blur, listening } = button();
  m.pressStart('mouse'); // steps at once
  clock.run(HOLD_MS + REPEAT_MS); // the hold is claimed and repeats
  const before = steps.length;
  assert.ok(before >= 2);
  blur();
  clock.run(10 * REPEAT_MS);
  assert.equal(steps.length, before, 'no step after the blur');
  assert.equal(clock.pending, 0);
  assert.equal(listening(), false, 'nothing left listening');
  m.pressEnd(); // React Aria's press end, late
  m.press();
  assert.equal(steps.length, before, 'nor from the press ending late');
  m.pressStart('mouse');
  assert.equal(steps.length, before + 1, 'a fresh press steps again');
});

test('a finger down but not yet holding: the window blurs before the hold; neither the hold nor the lift steps', () => {
  const { m, clock, steps, blur } = button();
  m.pressStart('touch');
  clock.run(HOLD_MS / 2);
  blur();
  clock.run(HOLD_MS * 2);
  m.pressEnd();
  m.press(); // the tap's press, after the blur
  assert.deepEqual(steps, []);
});

test('the control made inert (the link lost, Undo\'s question) mid-hold stops it, and the press\'s permit is void', () => {
  const { m, clock, steps } = button();
  m.pressStart('mouse');
  clock.run(HOLD_MS);
  const before = steps.length;
  m.disabled();
  clock.run(10 * REPEAT_MS);
  m.press();
  assert.equal(steps.length, before);
  assert.equal(m.permit, null);
});

test('an ordinary hold still repeats until its own press end, and stops listening then', () => {
  const { m, clock, steps, listening } = button();
  m.pressStart('mouse');
  assert.equal(listening(), true);
  clock.run(HOLD_MS + 3 * REPEAT_MS);
  m.pressEnd();
  assert.equal(listening(), false);
  assert.equal(steps.length, 5, 'the press, the hold, three repeats');
});
