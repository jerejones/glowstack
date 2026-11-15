// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Outcome, Sent } from './commands.ts';
import { follow, idOf, type Known, type KnownFrom } from './known.ts';
import type { Touch } from './types.gen.ts';

// A stand-in for the store, the link and the restarts, moved by the test.
function rig() {
  let fns: ((t: readonly Touch[], gap: boolean) => void)[] = [];
  let current: (() => void) | null = null;
  let restarts = 0;
  const from: KnownFrom = {
    onTouched: (fn) => {
      fns.push(fn);
      return () => (fns = fns.filter((f) => f !== fn));
    },
    me: () => 'Desk',
    whenCurrent: () => new Promise((r) => (current = r)),
    restarts: () => restarts,
    now: () => 1000,
  };
  return {
    from,
    touch: (t: Partial<Touch>, gap = false) => fns.forEach((f) => f([{ v: 1, by: { kind: 'screen', label: 'Desk', screen: 'Desk' }, things: [], ...t }], gap)),
    listening: () => fns.length,
    current: () => current?.(),
    restart: () => (restarts += 1),
  };
}
const sentOf = (id: string) => {
  let answer!: (o: Outcome) => void;
  const outcome = new Promise<Outcome>((r) => (answer = r));
  return { sent: { id, outcome } as Sent, answer };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

// FX5c review 1, M4: what is known of a save, from its answer or the server's account of whose write it was
// (decision 34: by the screen and the command's seq, never by values). Review 2, B3: only proof is an answer (a write
// found, or a refusal); a save whose write is not found by the time the screen is current is not known, with or
// without a gap. (Plants: matching the write by its screen alone fails "another command's write is not this save's";
// not finding it taken as not saved fails "nothing listed by the time it is current".)
test('a save is known by its answer, or by the server’s account once the screen is current', async () => {
  const cases: [string, (r: ReturnType<typeof rig>, answer: (o: Outcome) => void) => Promise<void>, Known['kind'][]][] = [
    ['done', async (_r, answer) => answer({ kind: 'done', reply: { v: 2 } as never }), ['done']],
    ['refused', async (_r, answer) => answer({ kind: 'refused', code: 'x', text: 'No.' }), ['refused']],
    ['no answer, its write listed first', async (r, answer) => {
      r.touch({ seq: 7, things: ['timed:t9'] });
      answer({ kind: 'unconfirmed' });
    }, ['saved']],
    ['no answer, its write listed while checking', async (r, answer) => {
      answer({ kind: 'unconfirmed' });
      await tick();
      r.touch({ seq: 7, things: ['timed:t9'] });
      r.current();
    }, ['checking', 'saved']],
    ['no answer, nothing listed by the time it is current', async (r, answer) => {
      answer({ kind: 'unconfirmed' });
      await tick();
      r.current();
    }, ['checking', 'not_known']],
    ['another command’s write is not this save’s', async (r, answer) => {
      r.touch({ seq: 6, things: ['timed:t8'] });
      answer({ kind: 'unconfirmed' });
      await tick();
      r.current();
    }, ['checking', 'not_known']],
    ['another screen’s write with the same seq is not this save’s', async (r, answer) => {
      r.touch({ seq: 7, by: { kind: 'screen', label: 'Hall', screen: 'Hall' }, things: ['timed:t8'] });
      answer({ kind: 'unconfirmed' });
      await tick();
      r.current();
    }, ['checking', 'not_known']],
    // FX5c review 2, B3: the save's write is gone from the server's bounded list, and a later message says the screen
    // missed some (gap): nothing is concluded from not finding it.
    ['its write lost to a gap', async (r, answer) => {
      answer({ kind: 'unconfirmed' });
      await tick();
      r.touch({ seq: 9, things: ['timed:t3'] }, true);
      r.current();
    }, ['checking', 'not_known']],
    ['a restart while checking', async (r, answer) => {
      answer({ kind: 'unconfirmed' });
      await tick();
      r.restart();
      r.current();
    }, ['checking', 'restarted']],
  ];
  for (const [name, play, want] of cases) {
    const r = rig();
    const { sent, answer } = sentOf('7-abc');
    const got: Known[] = [];
    follow(sent, (k) => got.push(k), r.from);
    await play(r, answer);
    await tick();
    await tick();
    assert.deepEqual(got.map((k) => k.kind), want, name);
    assert.equal(r.listening(), 0, `${name}: let go of the writes once known`);
    if (want.at(-1) === 'saved') assert.deepEqual((got.at(-1) as { things: string[] }).things, ['timed:t9'], name);
  }
});

test('the id a write names: a timed look’s, a group’s', () => {
  assert.equal(idOf(['timed:t9'], 'timed'), 't9');
  assert.equal(idOf(['group:group:side-lane', 'group:group:side-lane/*', 'order:group'], 'group'), 'group:side-lane');
  assert.equal(idOf(['name:porch'], 'group'), null);
});
