// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tonight's dragged values (live.ts) on the one sender (sender.ts, decision
// 27), with the gesture's owner (kit/gesture.ts) in front, as useLive puts
// them: WP4's behaviors (one in flight with the newest waiting, one undo
// group per drag and per key step, the thumb kept until the house holds it,
// a refusal said and the truth shown, a drag cut short sending nothing
// more), re-pointed here, and WP6 review 3's two R3-M2 sequences.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLive } from './live.ts';
import type { Outcome, Pressed } from './commands.ts';
import { createSetting, FEED, type Binding, type SettingOptions } from '../kit/setting.ts';

/** A fake server: each fired press waits until answered by hand. The pacing clock stands still unless moved. */
function rig() {
  let v = 10;
  let groups = 0;
  let t = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const sent: { value: number; group: string; answer: (out: Outcome) => void }[] = [];
  const live = createLive({
    press(value, group): Pressed {
      return {
        id: `${value}`,
        fire() {
          let answer!: (out: Outcome) => void;
          const outcome = new Promise<Outcome>((r) => (answer = r));
          sent.push({ value, group, answer });
          return { id: `${value}`, outcome };
        },
      };
    },
    version: () => v,
    newGroup: () => `g${++groups}`,
    changed: () => {},
    pace: {
      now: () => t,
      later: (fn, ms) => {
        const h = { at: t + ms, fn };
        timers.push(h);
        return h;
      },
      cancel: (h) => void timers.splice(timers.indexOf(h as (typeof timers)[number]), 1),
    },
  });
  // The control's setting, as useLive gives it: a press's steps and its end, which send to live.
  const g = held(() => ({ send: live.send }));
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const done = async (i: number, at: number) => {
    sent[i]!.answer({ kind: 'done', reply: { v: at, text: '', ids: [], undo: null } as never });
    await settle();
  };
  const advance = (ms: number) => {
    t += ms;
    for (const h of timers.filter((x) => x.at <= t)) {
      timers.splice(timers.indexOf(h), 1);
      h.fn();
    }
  };
  return { live, g, sent, done, settle, advance, setV: (x: number) => (v = x) };
}

/**
 * held is a setting (kit/setting.ts) as a press's control feeds it: each press binds it anew; its steps,
 * its end (which ends that press), its abandonment; an end with no press under way is a completed change
 * (a key's step).
 */
function held(opts: () => SettingOptions<number>) {
  const s = createSetting<number>(opts);
  let b: Binding<number> | null = null;
  let gen = 0;
  const bound = () => (b ??= s[FEED].bind(++gen)!);
  return {
    get active() {
      return s.active;
    },
    shown: (v: number) => s.shown(v),
    move: (v: number) => bound().give(v, false),
    end: (v: number) => {
      if (!b) return s.complete(v);
      b.give(v, true);
      b.lapse('release');
      b = null;
    },
    cancel: () => {
      b?.lapse('abandon');
      b = null;
    },
    lapse: () => {
      b?.lapse('abandon');
      b = null;
    },
    down: () => {},
    /** A stepped value (a key's step) in its adjustment (decision 36): complete with its identity. */
    key: (v: number, group: string) => s.complete(v, { group }),
  };
}

test('a drag sends one value at a time, the newest waiting, all in one group', async () => {
  const { g, sent, done, advance } = rig();
  g.move(10);
  advance(40);
  g.move(20);
  advance(40);
  g.move(30);
  assert.deepEqual(sent.map((s) => s.value), [10]);
  await done(0, 11);
  assert.deepEqual(sent.map((s) => s.value), [10, 30]);
  g.end(40);
  await done(1, 12);
  assert.deepEqual(sent.map((s) => s.value), [10, 30, 40]);
  assert.deepEqual(new Set(sent.map((s) => s.group)), new Set(['g1']));
});

test('the thumb keeps its value until the state holds the last change', async () => {
  const { live, g, done, setV } = rig();
  g.move(50);
  g.end(50);
  assert.equal(live.value(), 50);
  await done(0, 15); // the reply came; the state is still at 10
  assert.equal(live.value(), 50);
  setV(15);
  live.check();
  assert.equal(live.value(), null);
});

test('a refusal drops the thumb to the truth and says why', async () => {
  const { live, g, sent, settle } = rig();
  g.move(70);
  g.end(70);
  sent[0]!.answer({ kind: 'refused', code: 'not_found', text: 'gone' });
  await settle();
  assert.equal(live.value(), null);
  assert.equal(live.failed()?.kind, 'refused');
});

test('each drag, and each key step, is its own undo group', async () => {
  const { g, sent, done, advance } = rig();
  g.move(10);
  g.end(10);
  await done(0, 11);
  advance(40);
  g.end(20); // a key's step
  await done(1, 12);
  advance(40);
  g.move(30);
  g.end(30);
  await done(2, 13);
  assert.deepEqual(sent.map((s) => s.group), ['g1', 'g2', 'g3']);
});

test("a drag cut short (the link lost) ends at once: nothing more is sent, the server's value shows, and the next drag is a new step", async () => {
  const { live, g, sent, done, advance } = rig();
  g.move(30);
  advance(40);
  g.move(40); // waits behind 30
  assert.equal(g.shown(0), 40);
  g.lapse(); // the owner hears the link lost
  assert.equal(g.active, false, 'the drag is over');
  assert.equal(g.shown(0), 0, "the server's value shows at once");
  assert.equal(live.value(), null);
  await done(0, 11); // the change already in flight is answered
  assert.deepEqual(sent.map((s) => s.value), [30], 'the waiting value is dropped, never sent');
  g.down();
  advance(40);
  g.move(60);
  g.end(60);
  assert.notEqual(sent.at(-1)!.group, sent[0]!.group, 'a new drag after it is a new undo step');
});

// WP6 review 3, R3-M2: the reviewer's two sequences, on the one sender.
test('leaving Tonight mid-drag with a step waiting: the step is never sent (review 3, R3-M2)', async () => {
  const { live, g, sent, done, advance } = rig();
  g.move(38); // in flight
  advance(40);
  g.move(81); // waits behind it
  g.lapse(); // the card unmounts: its owner lapses the gesture
  live.leave(); // and the screen leaves
  await done(0, 11);
  assert.deepEqual(sent.map((s) => s.value), [38]);
});

test('a released value survives a later gesture cancelled before the reply (review 3, R3-M2)', async () => {
  const { g, sent, done, advance } = rig();
  g.move(20); // in flight
  advance(40);
  g.move(80);
  g.end(80); // released at the waiting value: the end
  g.down();
  advance(40);
  g.move(40); // a later gesture's step, in front of it
  g.cancel(); // abandoned
  await done(0, 11);
  assert.deepEqual(sent.map((s) => s.value), [20, 80], 'the released 80 goes; the abandoned 40 never does');
});

test('an end let go of still goes after leaving; a step waiting does not', async () => {
  const { live, g, sent, done, advance } = rig();
  g.move(20);
  advance(40);
  g.end(70); // waits, an end
  live.leave();
  await done(0, 11);
  assert.deepEqual(sent.map((s) => s.value), [20, 70]);
});

// FX2 review 3, R3-B1: another hand's write ends the released value at once (forget), as it ends a setting's completed
// value: the control shows the server's, and the next key steps from it. What was sent still goes; its answer later
// changes nothing shown.
test("another hand's write drops the released value at once; the sending goes on", async () => {
  const { live, g, done, setV } = rig();
  g.move(95);
  g.end(95);
  assert.equal(live.value(), 95, 'released: shown until the house holds it');
  live.forget();
  assert.equal(live.value(), null, "another hand's write: the server's value is shown");
  await done(0, 15);
  setV(15);
  live.check();
  assert.equal(live.value(), null, 'the answer later shows nothing of the old value');
});

// Decision 36 (K2e): a stepped value carries its control's adjustment, so a visit's keys are one undo step; a drag
// keeps a group of its own; and each value keeps the group it had when it entered the queue, whenever it is fired.
test("a visit's keys carry their adjustment's group; a drag between them is its own; a key with none is its own", async () => {
  const { g, sent, done, advance } = rig();
  g.key(11, 'adj1');
  await done(0, 11);
  advance(40);
  g.key(12, 'adj1');
  await done(1, 12);
  advance(40);
  g.move(30); // a drag: its own group
  g.end(30);
  await done(2, 13);
  advance(40);
  g.key(31, 'adj2'); // the keys after the drag: a new adjustment
  await done(3, 14);
  advance(40);
  g.end(32); // a completed change with no adjustment: a group of its own
  await done(4, 15);
  assert.deepEqual(sent.map((x) => x.group), ['adj1', 'adj1', 'g1', 'adj2', 'g2']);
});
