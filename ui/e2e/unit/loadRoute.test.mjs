// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// T-seed: a route whose load sends a command (a link's try-on: tryon.start) is read only after that command is
// answered (sweep.mjs, loadRoute; harness.mjs, loadCommands). Read at once, it is read in its lock's window, where
// what waits for it is drawn disabled: the sweep's dark read failed on that (Raise in #968d82 on amber, 1.81 to 1),
// at 390 px in one run and at 768 px in another, by when it happened to read.

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRoute } from '../sweep/sweep.mjs';

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** A page that, as it loads, sends the commands named (each answered when its answer() is called). */
function fakePage(commands) {
  const listeners = new Set();
  const answers = new Map();
  const page = {
    on: (ev, fn) => ev === 'request' && listeners.add(fn),
    off: (ev, fn) => ev === 'request' && listeners.delete(fn),
    context: () => ({ addInitScript: async () => {} }),
    evaluate: async () => ({ at: '/v2/try' }),
    goto: async () => {
      for (const name of commands) {
        let answer;
        const finished = new Promise((ok) => (answer = ok));
        answers.set(name, answer);
        const res = { finished: () => finished };
        for (const fn of [...listeners]) fn({ method: () => 'POST', url: () => `http://127.0.0.1:1/api/ui/v1/do/${name}`, response: async () => res });
      }
      return null;
    },
  };
  return { page, listeners, answer: (name) => answers.get(name)?.() };
}

const watch = (p) => {
  const s = { state: 'pending', value: undefined };
  p.then((v) => ((s.state = 'resolved'), (s.value = v)), (e) => (s.state = `rejected: ${e.message}`));
  return s;
};

test('a route whose load sends tryon.start is read only after its answer, and at rest again after it', async () => {
  const { page, answer } = fakePage(['tryon.start']);
  let rests = 0;
  const loaded = watch(loadRoute(page, 'http://x', '/v2/try?look=a&on=b', { rest: async () => { rests++; } }));
  await flush();
  assert.equal(loaded.state, 'pending', 'at rest, its own command unanswered: not read yet');
  assert.equal(rests, 1);
  answer('tryon.start');
  await flush();
  assert.equal(loaded.state, 'resolved');
  assert.deepEqual(loaded.value, { rested: true, commands: ['tryon.start'] });
  assert.equal(rests, 2, 'at rest again after the answer');
});

test('a route that sends nothing is read at rest; held (FX1b\'s hook) reads the window on purpose', async () => {
  const quiet = watch(loadRoute(fakePage([]).page, 'http://x', '/v2/looks', { rest: async () => {} }));
  await flush();
  assert.deepEqual(quiet.value, { rested: true, commands: [] });
  const { page } = fakePage(['tryon.start']);
  const held = watch(loadRoute(page, 'http://x', '/v2/try?look=a&on=b', { rest: async () => {}, held: true }));
  await flush();
  assert.deepEqual(held.value, { rested: true, commands: ['tryon.start'] }, 'returned at rest, its command named, unanswered');
});

test('an answer that never comes fails, bounded, naming the command it waited for', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { page } = fakePage(['tryon.start']);
  const loaded = watch(loadRoute(page, 'http://x', '/v2/try?look=a&on=b', { rest: async () => {} }));
  await flush();
  t.mock.timers.tick(20_000);
  await flush();
  t.mock.timers.tick(1000);
  await flush();
  assert.match(loaded.state, /^rejected: the route's own tryon\.start answered before it is read: not within 20 s/);
});

test("the route's own commands are let go of on every way out: answered, held, a failed rest, a failed load", async () => {
  // K2d review 3, S2: repeated held loads need not keep their collectors.
  const answered = fakePage(['tryon.start']);
  const a = watch(loadRoute(answered.page, 'http://x', '/v2/try?look=a&on=b', { rest: async () => {} }));
  await flush();
  answered.answer('tryon.start');
  await flush();
  assert.equal(a.state, 'resolved');
  assert.equal(answered.listeners.size, 0, 'answered');

  const held = fakePage(['tryon.start']);
  await loadRoute(held.page, 'http://x', '/v2/try?look=a&on=b', { rest: async () => {}, held: true });
  assert.equal(held.listeners.size, 0, 'held');

  const unready = fakePage([]);
  const r = await loadRoute(unready.page, 'http://x', '/v2/looks', { rest: async () => { throw new Error('Timeout 6000ms exceeded.\n  more'); } });
  assert.deepEqual(r, { rested: false, commands: [], why: 'Timeout 6000ms exceeded.' }, 'a failed rest says what the wait said');
  assert.equal(unready.listeners.size, 0, 'a failed rest');

  const broken = fakePage([]);
  broken.page.goto = async () => { throw new Error('net::ERR_CONNECTION_REFUSED'); };
  await assert.rejects(loadRoute(broken.page, 'http://x', '/v2/looks', { rest: async () => {} }), /ERR_CONNECTION_REFUSED/);
  assert.equal(broken.listeners.size, 0, 'a failed load');
});
