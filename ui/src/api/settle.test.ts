// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from './store.ts';
import { settle } from './settle.ts';
import type { Outcome } from './commands.ts';
import type { CommandReply, StateMessage } from './types.gen.ts';

const msg = (m: Partial<StateMessage>): StateMessage => ({ type: 'state', v: 1, gen: 0, epoch: 1, topics: {}, changes: [], touched: [], ...m });
const done = (v: number): Outcome => ({ kind: 'done', reply: { v, text: '', ids: [], undo: null, undo_step: null } as CommandReply });
const server = (boot: string) => ({ version: '', boot, gen: 0, practice: false, started: '', zone: '' });
const tick = () => new Promise((ok) => setTimeout(ok, 0));

test('done settles only once the state at its version has come (reply before state)', async () => {
  const s = createStore();
  s.apply(msg({ first: true, v: 5, topics: { server: server('b1') } }));
  const got: { o: Outcome | null } = { o: null };
  void settle(s, Promise.resolve(done(7))).then((o) => (got.o = o));
  await tick();
  assert.equal(got.o, null, 'the reply alone is not the result');
  s.apply(msg({ v: 6 }));
  await tick();
  assert.equal(got.o, null);
  s.apply(msg({ v: 8 }));
  await tick();
  assert.equal((got.o as Outcome | null)?.kind, 'done');
});

test('state before reply: settles as soon as the reply comes', async () => {
  const s = createStore();
  s.apply(msg({ first: true, v: 9, topics: { server: server('b1') } }));
  assert.equal((await settle(s, Promise.resolve(done(9)))).kind, 'done');
});

test('a refusal, no answer and a restart settle at once', async () => {
  const s = createStore();
  s.apply(msg({ first: true, v: 1 }));
  for (const out of [{ kind: 'refused', code: 'stale', text: 't' }, { kind: 'unconfirmed' }, { kind: 'restarted' }] as Outcome[]) {
    assert.equal((await settle(s, Promise.resolve(out))).kind, out.kind);
  }
});

test('a server that restarted after answering: its first state is the truth', async () => {
  const s = createStore();
  s.apply(msg({ first: true, v: 50, topics: { server: server('b1') } }));
  const got: { o: Outcome | null } = { o: null };
  void settle(s, Promise.resolve(done(51))).then((o) => (got.o = o));
  await tick();
  assert.equal(got.o, null);
  s.apply(msg({ first: true, v: 3, epoch: 2, topics: { server: server('b2') } }));
  await tick();
  assert.equal((got.o as Outcome | null)?.kind, 'done');
});
