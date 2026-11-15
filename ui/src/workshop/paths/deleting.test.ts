// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import assert from 'node:assert/strict';
import test from 'node:test';
import type { Outcome } from '../../api/commands.ts';
import { deleting } from './deleting.ts';

// A command's outcome, settled when the test says.
function later(): { outcome: Promise<Outcome>; settle: (o: Outcome) => Promise<void> } {
  let settle!: (o: Outcome) => void;
  const outcome = new Promise<Outcome>((ok) => (settle = ok));
  return { outcome, settle: async (o) => { settle(o); await outcome; await Promise.resolve(); } };
}
const done = { kind: 'done', reply: {} } as unknown as Outcome;
const refused = { kind: 'refused', code: 'not_found', text: 'There is no such path.' } as unknown as Outcome;
const said = (o: Outcome) => (o.kind === 'refused' ? 'Refused.' : null);

// FX5a review 3, M1: each delete is its own request; a completion settles only its own; a refusal is one attempt's,
// kept only while that attempt is the newest for its path and the path has not been saved again since.
test('FX5a review 3, M1: a delete, Undo, the same path deleted again: the first answer settles only the first', async () => {
  deleting.reset();
  deleting.saw(['x', 'y']);
  const first = later();
  void deleting.sent('x', 'Drift', first.outcome, said);
  deleting.saw(['y']); // the list without it
  deleting.saw(['x', 'y']); // an Undo: saved again
  const second = later();
  void deleting.sent('x', 'Drift', second.outcome, said);
  deleting.saw(['y']);
  await first.settle(done);
  assert.equal(deleting.asked().get('x'), 'Drift', 'the second delete is still unanswered after the first completes');
  await second.settle(done);
  assert.equal(deleting.asked().has('x'), false);
  deleting.reset();
});

test('FX5a review 3, M1: an older refusal arriving after a newer delete of the restored path succeeded is not kept', async () => {
  deleting.reset();
  deleting.saw(['x']);
  const first = later();
  void deleting.sent('x', 'Drift', first.outcome, said);
  deleting.saw([]); // another screen deleted it
  deleting.saw(['x']); // and restored it
  const second = later();
  void deleting.sent('x', 'Drift', second.outcome, said);
  await second.settle(done);
  deleting.saw([]);
  await first.settle(refused);
  assert.equal(deleting.refusal(), null, 'the old attempt\'s refusal is not the newest attempt\'s');
  deleting.reset();
});

test('FX5a review 3, M1: a refusal is retired by the path\'s return, and not shown again when another screen deletes it later', async () => {
  deleting.reset();
  deleting.saw(['x']);
  const one = later();
  void deleting.sent('x', 'Drift', one.outcome, said);
  deleting.saw([]); // another screen won
  await one.settle(refused);
  assert.deepEqual(deleting.refusal(), { n: 1, id: 'x', text: 'Refused.' }, 'refused while the list lacks it: said');
  deleting.saw(['x']); // saved again
  assert.equal(deleting.refusal(), null, 'retired by the return');
  deleting.saw([]); // deleted on another screen later
  assert.equal(deleting.refusal(), null, 'not shown again');
  // A refusal while the path is saved (its panel says it) is not kept for a later absence.
  const two = later();
  void deleting.sent('x', 'Drift', two.outcome, said);
  deleting.saw(['x']);
  await two.settle(refused);
  assert.equal(deleting.refusal(), null, 'refused while saved: not kept');
  deleting.reset();
});
