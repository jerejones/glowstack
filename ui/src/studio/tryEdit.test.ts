// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The desk's settings panel on the one sender (tryEdit.ts): what the panel
// adds to the table of endings (api/sender.ts) — a key step in a field, a
// drag in the panel, leaving the panel with a step or an end waiting, the
// try-on locked mid-gesture, a change before the edit exists — composed
// from the real createSender and newest, on a clock the test moves.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Outcome, Pressed } from '../api/commands.ts';
import { createSender, type Values } from '../api/sender.ts';
import type { HouseLook, TryOnLook } from '../api/types.gen.ts';
import { changing, guarded, keyOf, STARTING, untouched } from './tryEdit.ts';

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
    item: () => state.item,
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

test('a change before the edit of a look that is on exists: nothing is sent, and it says so', () => {
  const p = panel({ item: null });
  p.s.set({ speed: 1 }, true);
  assert.deepEqual(p.fired, []);
  assert.equal(p.lines.speed, STARTING);
  assert.equal(p.sends(), 0);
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

test('an edit that sets nothing is untouched, and not waiting; a new look always waits; a gone one never', () => {
  const base = { name: 'x', look: 'x', pattern: 'solid', place: { targets: [], except: [], name: '', spans: [], lights: 0 }, settings: {}, values: {}, pitch: 0.03, see_through: null, brightness: 1, lifetime: null } as const;
  const started = { ...base, item: 'e1', edit: 'a', sets: [] } as unknown as TryOnLook;
  const changed = { ...started, sets: ['brightness'] } as unknown as TryOnLook;
  const timed = { ...started, lifetime: { for: '10 min' } } as unknown as TryOnLook;
  const fresh = { ...base, item: 't1', sets: [] } as unknown as TryOnLook;
  const gone = { ...changed, item: 'e2', gone: true } as unknown as TryOnLook;
  const house = [{ id: 'a' }] as unknown as HouseLook[];
  assert.equal(untouched(started), true);
  assert.equal(untouched(changed), false);
  assert.equal(untouched(timed), false, 'its own lifetime is a change');
  assert.equal(untouched(fresh), false, 'a new look is not an edit');
  assert.deepEqual(changing([started, fresh, gone], house).map((l) => l.item), ['t1']);
  assert.deepEqual(changing([changed], house).map((l) => l.item), ['e1']);
  assert.deepEqual(changing([started], []).map((l) => l.item), ['e1'], 'its look no longer on: not taken for untouched');
});
