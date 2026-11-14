// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createObligations } from './obligations.ts';

const sender = (busy = false) => ({ busy, idle() { return !this.busy; } });

test('a sender whose control went keeps its completed work in the record until it is answered (review 3, M1)', () => {
  const r = createObligations<ReturnType<typeof sender>>();
  const a = sender();
  r.add(a);
  assert.equal(r.unsettled(), false, 'idle: settled');
  a.busy = true; // a change sent and unanswered, a second end queued behind it
  assert.equal(r.unsettled(), true);
  r.left(a); // the cue let go: its panel and its sender's control are gone
  assert.equal(r.unsettled(), true, 'still unsettled after its control went');
  assert.equal(r.size(), 1);
  a.busy = false; // answered, and the queued end answered too
  assert.equal(r.unsettled(), false);
  assert.equal(r.size(), 0, 'and it leaves the record');
});

test('a sender that went idle is not kept; one added again is a control\'s again', () => {
  const r = createObligations<ReturnType<typeof sender>>();
  const a = sender();
  r.add(a);
  r.left(a);
  assert.equal(r.size(), 0, 'nothing unsettled: not kept');
  const b = sender(true);
  r.add(b);
  r.left(b);
  r.add(b); // the same control mounted again
  b.busy = false;
  assert.equal(r.unsettled(), false);
  assert.equal(r.size(), 1, 'a control\'s again, kept while it is there');
  r.left(sender()); // one never added
  assert.equal(r.size(), 1);
});
