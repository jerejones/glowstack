// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The screen's origin as the studio presses and the socket tells it (FX2c review 2): the real store, the real start
// (tryStart.ts, through the lock), the commands played by the test. The reviewer's three schedules, their assertions
// as the review worded them; each failed at a46d358b.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Commands, Outcome } from '../api/commands.ts';
import { provideCommands } from '../api/client.ts';
import { store } from '../api/store.ts';
import { setLockClock } from './lock.ts';

const kept = new Map<string, string>();
(globalThis as { window?: unknown }).window = {
  sessionStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) },
};
const { tryFrom } = await import('./tryOrigin.ts');
const { startTryOn } = await import('../studio/tryStart.ts');

// Each start the commands are asked for, answered when the test says.
const asked: { args: unknown; answer: (o: Outcome) => void }[] = [];
const cmds: Commands = {
  floor() {},
  send(_name, args) {
    let answer!: (o: Outcome) => void;
    const outcome = new Promise<Outcome>((ok) => (answer = ok));
    asked.push({ args, answer });
    return { id: `${asked.length}-t`, outcome };
  },
  press() {
    throw new Error('not used');
  },
  booted: () => null,
};
provideCommands(cmds, () => null);
// The lock's clock: an unconfirmed answer pressed long ago no longer holds the lock (app/lock.ts, ending).
setLockClock({ now: () => 1e9, later: () => undefined });
const LONG_AGO: Outcome = { kind: 'unconfirmed', pressed: 0 };

let v = 0;
function state(looks: { item: string; gone?: boolean }[], first = false) {
  store.apply({ type: 'state', first, v: ++v, epoch: 1, gen: 1, session: 'fictional-session', screen: 'Review', topics: { mine: { tryon: looks.length ? { looks } : null } } } as never);
}
const tick = () => new Promise<void>((ok) => setImmediate(ok));

test('a locally refused second press must not erase the accepted first press origin', async () => {
  state([], true);
  const first = startTryOn({ pattern: 'show-a' }, null, 'shows'); // First press; its HTTP request is held.
  try {
    const second = await startTryOn({ pattern: 'show-b' }, null, 'shows'); // Second press; refused locally: the first holds the lock.
    assert.equal(second.kind, 'refused');
    assert.equal(asked.length, 1, 'only the first was sent');
    state([{ item: 't1', gone: false }]); // The first request is now released and accepted.
    assert.equal(tryFrom(), 'shows', 'the accepted first show must keep Shows');
  } finally {
    // Its answer, lost, so the next case starts with the lock free (its answer is not this case's question).
    asked[0]?.answer(LONG_AGO);
    await first;
    state([]);
  }
});

test('an unconfirmed answer must not disown a start whose mine state arrives later', async () => {
  state([], true);
  const start = startTryOn({ pattern: 'show-a' }, null, 'shows');
  asked.at(-1)?.answer(LONG_AGO); // A lost answer: the server may have taken it.
  await start;
  await tick();
  state([{ item: 't2', gone: false }]);
  assert.equal(tryFrom(), 'shows', 'a lost answer does not prove the start failed');
  state([]);
});

test('a resumed session must not attach the previous group origin to its replacement', async () => {
  state([], true);
  const start = startTryOn({ pattern: 'show-a' }, null, 'shows');
  state([{ item: 't3', gone: false }]);
  asked.at(-1)?.answer(LONG_AGO);
  await start;
  store.setStatus({ kind: 'lost', since: 0 } as never);
  // Another screen resumes this disconnected session, clears t3 and starts t4 from All.
  // This screen reconnects after that; the socket sends current state, not the intervening empty state.
  state([{ item: 't4', gone: false }], true);
  assert.equal(tryFrom(), null, 'replacement group must not inherit Shows');
  state([]);
});

test('FX2c review 2, R2-M1: a refusal of the start drops its mark, and a lost start then labels no later group', async () => {
  state([], true);
  const refused = startTryOn({ pattern: 'show-a' }, null, 'shows');
  asked.at(-1)?.answer({ kind: 'refused', code: 'gone', text: 'That show is gone.' });
  await refused;
  state([{ item: 't5', gone: false }]); // a later group of another start's (another tab's): from nowhere
  assert.equal(tryFrom(), null, 'a refused start labels nothing');
  state([]);
  // A start whose answer was lost and that never made a group: the command bar's group after it is not the start's.
  const lost = startTryOn({ pattern: 'show-a' }, null, 'shows');
  asked.at(-1)?.answer(LONG_AGO);
  await lost;
  state([{ item: 'b', bar: true, gone: false } as never]);
  assert.equal(tryFrom(), null, "the command bar's group is not the lost start's");
  state([]);
  state([{ item: 't6', gone: false }]);
  assert.equal(tryFrom(), null, 'nor is any group after it');
  state([]);
});

test('FX2c review 2, R2-M2: the tab keeps the origin with its group: the same group again keeps it', async () => {
  state([], true);
  const start = startTryOn({ pattern: 'show-a' }, null, 'shows');
  state([{ item: 't7', gone: false }]);
  asked.at(-1)?.answer(LONG_AGO);
  await start;
  assert.deepEqual(JSON.parse(kept.get('glowstack.tryFrom') ?? 'null'), { from: 'shows', items: ['t7'] });
  store.setStatus({ kind: 'lost', since: 0 } as never);
  state([{ item: 't7', gone: false }, { item: 't8', gone: false }], true); // resumed: the same group, a look added meanwhile
  assert.equal(tryFrom(), 'shows');
  state([]);
  assert.equal(kept.has('glowstack.tryFrom'), false, 'gone with its group');
});
