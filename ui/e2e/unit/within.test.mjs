// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// within's bound holds whatever the page does (K2c review 1, S2): its reading of the page is best-effort with its own
// bound, so a page that never answers cannot hold the failure back (the reviewer's cell, reviewer-within.mjs).

import test from 'node:test';
import assert from 'node:assert/strict';
import { until, within } from '../harness.mjs';

const never = new Promise(() => {});
const settled = async (p, ms) => {
  let state = 'pending';
  p.then(() => (state = 'resolved'), (e) => (state = `rejected: ${e.message}`));
  await new Promise((r) => setTimeout(r, ms));
  return state;
};

test("a page that never answers its reading: within still fails, at its bound and the reading's, naming what it waited for", async () => {
  const page = { evaluate: () => never };
  const state = await settled(within(page, 'a stalled prerequisite', never, 1, { diagnose: 5 }), 60);
  assert.match(state, /^rejected: a stalled prerequisite: not within 0\.001 s; the page then: "\(the page did not answer within 0\.005 s\)"$/);
});

test('a page that answers: within fails with what it showed; a page that throws: with that', async () => {
  const shown = await settled(within({ evaluate: async () => ({ at: '/v2/try' }) }, 'the seed', never, 1, { diagnose: 1000 }), 40);
  assert.match(shown, /^rejected: the seed: not within 0\.001 s; the page then: \{"at":"\/v2\/try"\}$/);
  const thrown = await settled(within({ evaluate: () => Promise.reject(new Error('closed')) }, 'the seed', never, 1), 40);
  assert.match(thrown, /the page could not be read: closed/);
  const thrownNow = await settled(within({ evaluate: () => { throw new Error('gone'); } }, 'the seed', never, 1), 40);
  assert.match(thrownNow, /the page could not be read: gone/);
});

test('what it waits for, in time: its value, and no failure after', async () => {
  assert.equal(await within({ evaluate: () => never }, 'a value', Promise.resolve(7), 50), 7);
  await new Promise((r) => setTimeout(r, 80));
});

test("until: an attempt that never settles cannot hold its failure back; a condition met returns", async () => {
  const state = await settled(until(() => never, 'a page that stopped answering', 20), 80);
  assert.match(state, /^rejected: timed out: a page that stopped answering \(not within 0\.02 s\)$/);
  let n = 0;
  await until(() => ++n >= 2, 'the second attempt', 2000);
  assert.equal(n, 2);
});
