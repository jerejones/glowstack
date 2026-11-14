// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Outcome } from '../../api/commands.ts';
import { createMoves, goneWords } from './moves.ts';

const answer = () => {
  let say!: (o: Outcome) => void;
  const p = new Promise<Outcome>((ok) => (say = ok));
  return { p, say };
};
const flush = () => new Promise<void>((ok) => setImmediate(() => ok()));
const done = { kind: 'done', reply: { ids: ['p'] } } as unknown as Outcome;
const gone = { kind: 'refused', code: 'not_found', text: "Drift isn't a saved travel." } as Outcome;

test("a path's moves are counted until answered, outside the sender; the last not kept is said, and a later kept one replaces it (review 2, R2-M1)", async () => {
  const m = createMoves();
  const a = answer();
  const b = answer();
  m.sent('p', a.p);
  m.sent('p', b.p);
  assert.equal(m.get('p').out, 2);
  assert.match(goneWords(m.get('p'), true), /^Waiting for the answer to this screen’s last 2 moves/);
  a.say(done);
  await flush();
  assert.deepEqual(m.get('p'), { out: 1, lost: null });
  b.say(gone);
  await flush();
  assert.deepEqual(m.get('p'), { out: 0, lost: { why: "Drift isn't a saved travel.", refused: true } });
  assert.match(goneWords(m.get('p'), true), /^This screen’s last move of it was not kept: Drift isn't a saved travel\. Only the last move Glowstack accepted is kept here/);
  assert.match(goneWords(m.get('p'), false), /No move of it was kept, so there is nothing to save\.$/);
  // Another path's moves are its own; forgetting ends what was lost.
  assert.deepEqual(m.get('q'), { out: 0, lost: null });
  m.forget('p');
  assert.deepEqual(m.get('p'), { out: 0, lost: null });
  const c = answer();
  m.sent('p', c.p);
  c.say({ kind: 'unconfirmed' });
  await flush();
  assert.match(goneWords(m.get('p'), true), /may not have been kept/);
  const d = answer();
  m.sent('p', d.p);
  d.say(done);
  await flush();
  assert.equal(m.get('p').lost, null, 'a later move kept: the draft holds it');
  assert.match(goneWords(m.get('p'), true), /^The last move of it this screen made that Glowstack accepted is kept here/);
});
