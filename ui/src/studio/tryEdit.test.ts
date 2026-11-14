// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The desk's settings panel on the one sender (tryEdit.ts): what the panel
// adds to the table of endings (api/sender.ts) — a key step in a field, a
// drag in the panel, leaving the panel with a step or an end waiting, the
// try-on locked mid-gesture — composed from the real createSender and
// newest, on a clock the test moves. (The edit's making by its first
// change is the server's: internal/uiapi/decision28_test.go.)

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Outcome, Pressed } from '../api/commands.ts';
import { createSender, type Values } from '../api/sender.ts';
import type { TryOnLook } from '../api/types.gen.ts';
import { changing, footOf, guarded, keyOf } from './tryEdit.ts';

function clock() {
  let t = 0;
  const timers: { at: number; fn: () => void }[] = [];
  return {
    pace: {
      gap: 34,
      now: () => t,
      later: (fn: () => void, ms: number) => {
        const h = { at: t + ms, fn };
        timers.push(h);
        return h;
      },
      cancel: (h: unknown) => void timers.splice(timers.indexOf(h as (typeof timers)[number]), 1),
    },
    advance(ms: number) {
      t += ms;
      for (const h of timers.filter((x) => x.at <= t)) {
        timers.splice(timers.indexOf(h), 1);
        h.fn();
      }
    },
  };
}

/** panel: the panel's sender (guarded, over the real sender and newest); every command waits for the test to answer it. */
function panel(o: { item?: string | null; locked?: string | null } = {}) {
  const c = clock();
  const fired: { item: string; settings: Values }[] = [];
  const answers: ((o: Outcome) => void)[] = [];
  const lines: Record<string, string> = {};
  let sending = 0;
  const state = { item: o.item === undefined ? 't1' : o.item, locked: o.locked ?? null };
  const press = (v: Values): Pressed => ({
    id: String(fired.length),
    fire: () => {
      fired.push({ item: state.item ?? '', settings: v });
      return { id: String(fired.length), outcome: new Promise<Outcome>((ok) => answers.push(ok)) };
    },
  });
  const s = guarded(createSender(press, c.pace), {
    locked: () => state.locked,
    refused: (key, why) => (lines[key] = why),
    sending: () => void sending++,
  });
  const answer = async (out: Outcome = { kind: 'done' } as Outcome) => {
    answers.shift()?.(out);
    for (let i = 0; i < 3; i++) await Promise.resolve();
  };
  return { s, fired, answer, advance: c.advance, lines, state, sends: () => sending };
}

const sent = (p: ReturnType<typeof panel>) => p.fired.map((f) => f.settings);

test('a key step in a field: its end, once, as tryon.change of the panel\'s item', async () => {
  const p = panel();
  p.s.set({ speed: 3 }, true); // a number typed and Enter, or an arrow key's step: an end with no step before it
  assert.deepEqual(p.fired, [{ item: 't1', settings: { speed: 3 } }]);
  await p.answer();
  p.advance(100);
  assert.deepEqual(sent(p), [{ speed: 3 }], 'nothing more');
  assert.equal(p.sends(), 1, 'a Put on\'s last answer is forgotten as the change goes');
});

test('a drag in the panel: the first step at once, one in flight, the newest waiting, its end sent once', async () => {
  const p = panel();
  p.s.set({ brightness: 0.2 }, false);
  p.advance(40);
  p.s.set({ brightness: 0.4 }, false); // waits behind the first, unanswered
  p.advance(40);
  p.s.set({ brightness: 0.6 }, false); // replaces it
  p.s.set({ brightness: 0.6 }, true); // the release repeats the step waiting: it is that step, made the end
  assert.deepEqual(sent(p), [{ brightness: 0.2 }]);
  await p.answer();
  assert.deepEqual(sent(p), [{ brightness: 0.2 }, { brightness: 0.6 }], 'the end went once the first was answered, and 0.4 never');
  await p.answer();
  p.advance(100);
  assert.equal(p.fired.length, 2);
});

test('leaving the panel with a step waiting: it is retired; a command in flight finishes', async () => {
  const p = panel();
  p.s.set({ speed: 1 }, false);
  p.advance(40);
  p.s.set({ speed: 2 }, false); // waiting behind speed 1
  p.s.leave();
  await p.answer();
  p.advance(100);
  assert.deepEqual(sent(p), [{ speed: 1 }], 'the step waiting never went');
});

test('leaving the panel with an end waiting: the end the person let go of still goes', async () => {
  const p = panel();
  p.s.set({ speed: 1 }, false);
  p.advance(40);
  p.s.set({ speed: 2 }, true); // released, waiting behind speed 1
  p.s.leave();
  await p.answer();
  assert.deepEqual(sent(p), [{ speed: 1 }, { speed: 2 }]);
});

test('the try-on locked mid-drag (a Put on unanswered): the change is the gesture\'s cancel, its waiting step retired, and its control says why', async () => {
  const p = panel();
  p.s.set({ speed: 1 }, false);
  p.advance(40);
  p.s.set({ speed: 2 }, false); // waiting
  p.state.locked = 'Wait for Put on to finish.';
  p.s.set({ speed: 3 }, false);
  p.s.set({ speed: 3 }, true);
  assert.equal(p.lines[keyOf({ speed: 3 })], 'Wait for Put on to finish.');
  await p.answer();
  p.advance(100);
  assert.deepEqual(sent(p), [{ speed: 1 }], 'nothing more of the gesture went');
});

test('a cancel always reaches the sender, locked or not: what waits of the gesture is retired', async () => {
  const p = panel();
  p.s.set({ speed: 1 }, false);
  p.advance(40);
  p.s.set({ speed: 2 }, false);
  p.state.locked = 'locked';
  p.s.set({ speed: 2 }, 'cancel');
  await p.answer();
  assert.deepEqual(sent(p), [{ speed: 1 }]);
  assert.equal(p.lines.speed, undefined, 'a cancel is not a refused change');
});

test('what waits to be put on: the try-on less a look that is gone (an edit exists only once a change made it)', () => {
  const base = { name: 'x', look: 'x', pattern: 'solid', place: { targets: [], except: [], name: '', spans: [], lights: 0 }, settings: {}, values: {}, pitch: 0.03, see_through: null, brightness: 1, lifetime: null, sets: [] } as const;
  const edit = { ...base, item: 'e1', edit: 'a', sets: ['settings/brightness'] } as unknown as TryOnLook;
  const fresh = { ...base, item: 't1' } as unknown as TryOnLook;
  const gone = { ...edit, item: 'e2', gone: true } as unknown as TryOnLook;
  assert.deepEqual(changing([edit, fresh, gone]).map((l) => l.item), ['e1', 't1']);
  assert.deepEqual(changing(null), []);
});

test('the foot: a first change unanswered and nothing to put on shows Discard alone (review 5, S1)', () => {
  const base = { name: 'x', look: 'x', pattern: 'solid', place: { targets: [], except: [], name: '', spans: [], lights: 0 }, settings: {}, values: {}, pitch: 0.03, see_through: null, brightness: 1, lifetime: null, sets: [] } as const;
  const edit = { ...base, item: 'e1', edit: 'a', sets: ['settings/brightness'] } as unknown as TryOnLook;
  const gone = { ...edit, gone: true } as unknown as TryOnLook;
  // Pending, no item: Discard (it drops the change in flight), never Put on, and not the tried-first line.
  assert.deepEqual(footOf(null, true), { discard: true, putOn: false, triedFirst: false });
  assert.deepEqual(footOf([gone], true), { discard: true, putOn: false, triedFirst: false }, 'a gone edit is nothing to put on');
  // Something to put on: both, pending or not (Put on waits for the change through its own rule, putOnReady).
  assert.deepEqual(footOf([edit], true), { discard: true, putOn: true, triedFirst: false });
  assert.deepEqual(footOf([edit], false), { discard: true, putOn: true, triedFirst: false });
  // Nothing, nothing pending: the line.
  assert.deepEqual(footOf(null, false), { discard: false, putOn: false, triedFirst: true });
  assert.deepEqual(footOf([gone], false), { discard: false, putOn: false, triedFirst: true });
});
