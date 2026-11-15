// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// within's bound holds whatever the page does (K2c review 1, S2): its reading of the page is best-effort with its own
// bound, so a page that never answers cannot hold the failure back (the reviewer's cell, reviewer-within.mjs). On a
// manual clock (node:test's mock timers), each deadline advanced by itself and the promises flushed between (K2d
// review 1, M2): no cell races a timer against the runner's own scheduling.

import test from 'node:test';
import assert from 'node:assert/strict';
import { until, within } from '../harness.mjs';

const never = new Promise(() => {});
/** Lets every promise already settled run its handlers (none of them waits on a timer). */
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
/** state reports what p has done so far, without waiting on any clock. */
const watch = (p) => {
  const s = { state: 'pending' };
  p.then(() => (s.state = 'resolved'), (e) => (s.state = `rejected: ${e.message}`));
  return s;
};

test("a page that never answers its reading: within fails at its bound and the reading's, each in turn, naming what it waited for", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = watch(within({ evaluate: () => never }, 'a stalled prerequisite', never, 1000, { diagnose: 500 }));
  await flush();
  assert.equal(w.state, 'pending', 'before its bound');
  t.mock.timers.tick(1000); // its bound: the page is asked, and does not answer
  await flush();
  assert.equal(w.state, 'pending', "past its bound, the page's reading still has its own");
  t.mock.timers.tick(499);
  await flush();
  assert.equal(w.state, 'pending', "just before the reading's bound");
  t.mock.timers.tick(1); // the reading's bound
  await flush();
  assert.match(w.state, /^rejected: a stalled prerequisite: not within 1 s; the page then: "\(the page did not answer within 0\.5 s\)"; its requests unanswered: none$/);
});

test('a page that answers: within fails with what it showed, at its bound; a page that rejects or throws: with that', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const shown = watch(within({ evaluate: async () => ({ at: '/v2/try' }) }, 'the seed', never, 1000, { diagnose: 500 }));
  const rejects = watch(within({ evaluate: () => Promise.reject(new Error('closed')) }, 'the seed', never, 1000));
  const throws = watch(within({ evaluate: () => { throw new Error('gone'); } }, 'the seed', never, 1000));
  t.mock.timers.tick(1000);
  await flush();
  assert.match(shown.state, /^rejected: the seed: not within 1 s; the page then: \{"at":"\/v2\/try"\}; its requests unanswered: none$/);
  assert.match(rejects.state, /the page could not be read: closed/);
  assert.match(throws.state, /the page could not be read: gone/);
});

test('what it waits for, in time: its value; and no failure after its bound', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = watch(within({ evaluate: () => never }, 'a value', Promise.resolve(7), 1000));
  await flush();
  assert.equal(w.state, 'resolved');
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(w.state, 'resolved', 'its timer was cleared');
});

test("until: an attempt that never settles cannot hold its failure back; a condition met returns", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const stalled = watch(until(() => never, 'a page that stopped answering', 2000));
  await flush();
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(stalled.state, 'pending', 'before its bound');
  t.mock.timers.tick(1);
  await flush();
  assert.equal(stalled.state, 'rejected: timed out: a page that stopped answering (not within 2 s)');
  let n = 0;
  const met = watch(until(() => ++n >= 2, 'the second attempt', 2000));
  await flush();
  t.mock.timers.tick(200); // the gap between attempts
  await flush();
  assert.equal(met.state, 'resolved');
  assert.equal(n, 2);
});


// K2e review 2, S1r: what within waits for is named when the inner wait rejects first (its own timeout, a closed
// page), with the inner error's words after the name and the error as its cause.
test("an inner wait that fails first: within's failure names what it waited for, the inner words after", async () => {
  const inner = new Error('page.waitForFunction: Timeout 20000ms exceeded.');
  await assert.rejects(within(null, "the raced key's 96 drawn", Promise.reject(inner), 1000), (e) => {
    assert.equal(e.message, "the raced key's 96 drawn: page.waitForFunction: Timeout 20000ms exceeded.");
    assert.equal(e.cause, inner);
    return true;
  });
});

// The merge of S1r and T-unroute: an inner wait that fails first with a page: the operation's name, the inner words,
// then what the page still waits for (its own reason and its requests unanswered), as at within's own bound.
test("an inner wait that fails first, with a page: the name, the inner words, then what the page still waits for", async () => {
  const page = { evaluate: async () => ({ at: '/v2/try', ready: false, notReady: "the try-on's lock holds" }) };
  await assert.rejects(within(page, 'Put on drawn able', Promise.reject(new Error('page.waitForFunction: Timeout 20000ms exceeded.')), 1000), (e) => {
    assert.match(e.message, /^Put on drawn able: page\.waitForFunction: Timeout 20000ms exceeded\.; the page then: .*the try-on's lock holds.*; its requests unanswered: /);
    return true;
  });
});
