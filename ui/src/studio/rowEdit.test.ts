// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The edit a row opens, as a table (rowEdit.ts; review 3 of WP8, M2, S1,
// S2): each state it can be in, each ending, and what follows. Close is
// one event for every way a row ends (its close, Escape, another row,
// leaving the studio: Studio.tsx closes the row in each), so its column
// stands for all of them. Then the review's schedules, whole.

import test from 'node:test';
import assert from 'node:assert/strict';
import { NOT_STARTED, step, type Effect, type Event, type Row } from './rowEdit.ts';

const L = 'look-1';
const base: Row = { look: L, phase: 'opening', open: true, item: null, work: 0, kept: false, dropping: false, awaiting: false, error: null };

/** The states of the review's list. */
const STATES: Record<string, Row> = {
  'opened, start unanswered': base,
  'start answer lost, checking': { ...base, phase: 'checking' },
  'started, untouched': { ...base, phase: 'started', item: 'e1' },
  'changed, a step in flight': { ...base, phase: 'started', item: 'e1', work: 1 },
  'changed and acknowledged': { ...base, phase: 'started', item: 'e1', kept: true },
  'start refused': { ...base, phase: 'refused', error: 'Busy.' },
};

type Want = { row: Partial<Row> | null; effects: Effect[] };
/** The table: state × event → what follows (row fields that matter, and effects). '-' is: nothing changes. */
const TABLE: [string, Event, Want | '-'][] = [
  // close (the panel closed, Escape, another row, the studio left)
  ['opened, start unanswered', { kind: 'close' }, { row: { open: false, phase: 'opening' }, effects: [] }],
  ['start answer lost, checking', { kind: 'close' }, { row: { open: false, phase: 'checking' }, effects: [] }],
  ['started, untouched', { kind: 'close' }, { row: { open: false, dropping: true }, effects: [{ kind: 'drop', item: 'e1' }] }],
  ['changed, a step in flight', { kind: 'close' }, { row: { open: false, awaiting: true, dropping: false }, effects: [{ kind: 'awaitWork' }] }],
  ['changed and acknowledged', { kind: 'close' }, { row: null, effects: [] }],
  ['start refused', { kind: 'close' }, { row: null, effects: [] }],
  // the start answered: the state shows the edit
  ['opened, start unanswered', { kind: 'state', item: 'e1' }, { row: { phase: 'started', item: 'e1' }, effects: [] }],
  ['start answer lost, checking', { kind: 'state', item: 'e1' }, { row: { phase: 'started', item: 'e1' }, effects: [] }],
  // the state shows none: the start did not happen
  ['start answer lost, checking', { kind: 'state', item: null }, { row: { phase: 'refused', error: NOT_STARTED }, effects: [] }],
  // a refused start (refused, not live, restarted): said once, with Try again
  ['opened, start unanswered', { kind: 'startRefused', text: 'Busy.' }, { row: { phase: 'refused', error: 'Busy.' }, effects: [] }],
  ['start refused', { kind: 'retry' }, { row: { phase: 'opening', error: null }, effects: [{ kind: 'start' }] }],
  // link loss: a start's answer lost is never sent again; the state, once current, says
  ['opened, start unanswered', { kind: 'startUnknown' }, { row: { phase: 'checking' }, effects: [{ kind: 'reconcile' }] }],
  ['start answer lost, checking', { kind: 'retry' }, '-'],
  ['started, untouched', { kind: 'retry' }, '-'],
  // a step answered: read again (done or unknown keeps; refused does not)
  ['changed, a step in flight', { kind: 'work', work: 0, kept: true }, { row: { work: 0, kept: true }, effects: [] }],
  // put on, discarded or cleared while open: a fresh start
  ['started, untouched', { kind: 'gone' }, { row: { phase: 'opening', item: null }, effects: [{ kind: 'start' }] }],
  ['changed and acknowledged', { kind: 'gone' }, { row: { phase: 'opening', item: null, kept: false }, effects: [{ kind: 'start' }] }],
  // opening again a row whose panel is open is nothing new
  ['started, untouched', { kind: 'open' }, '-'],
];

test('the table: every state of a row\'s edit, every ending', () => {
  for (const [name, e, want] of TABLE) {
    const r = STATES[name]!;
    const got = step(r, e, L);
    const at = `${name} × ${e.kind}`;
    if (want === '-') {
      assert.deepEqual(got, { row: r, effects: [] }, at);
      continue;
    }
    assert.deepEqual(got.effects, want.effects, `${at}: effects`);
    if (want.row === null) assert.equal(got.row, null, `${at}: let go`);
    else for (const [k, v] of Object.entries(want.row)) assert.deepEqual(got.row?.[k as keyof Row], v, `${at}: ${k}`);
  }
});

test('every state meets every ending: close never drops anything but an untouched, started edit with nothing in flight', () => {
  for (const [name, r] of Object.entries(STATES)) {
    const { effects } = step(r, { kind: 'close' }, L);
    const drops = effects.filter((f) => f.kind === 'drop');
    if (name === 'started, untouched') assert.equal(drops.length, 1, name);
    else assert.equal(drops.length, 0, `${name}: closing drops nothing`);
  }
});

/** run plays events from no row, each event's effects collected. */
function run(events: Event[]): { row: Row | null; effects: Effect[] } {
  let row: Row | null = null;
  const effects: Effect[] = [];
  for (const e of events) {
    const s = step(row, e, L);
    row = s.row;
    effects.push(...s.effects);
  }
  return { row, effects };
}

const kinds = (fx: Effect[]) => fx.map((f) => f.kind);

test('review 3, M2: a completed change in flight, then the row left: its owner waits for the answer, and keeps the edit', () => {
  const s = run([
    { kind: 'open' },
    { kind: 'state', item: 'e1' },
    { kind: 'work', work: 1, kept: false }, // the key step, sent and unanswered
    { kind: 'close' }, // the brand's link: not Discard
  ]);
  assert.deepEqual(kinds(s.effects), ['start', 'awaitWork'], 'no drop while the change is unanswered');
  const after = step(s.row, { kind: 'work', work: 0, kept: true }, L);
  assert.deepEqual(after, { row: null, effects: [] }, 'answered done: the edit is the person\'s; nothing dropped');
  const refused = step(s.row, { kind: 'work', work: 0, kept: false }, L);
  assert.deepEqual(refused.effects, [{ kind: 'drop', item: 'e1' }], 'answered refused: in fact untouched, so dropped');
});

test('review 3, S1: closed before the start is answered: the start is followed, and its edit dropped when it comes', () => {
  const s = run([{ kind: 'open' }, { kind: 'close' }, { kind: 'state', item: 'e1' }]);
  assert.deepEqual(s.effects, [{ kind: 'start' }, { kind: 'drop', item: 'e1' }]);
  const refused = run([{ kind: 'open' }, { kind: 'close' }, { kind: 'startRefused', text: 'x' }]);
  assert.deepEqual(refused, { row: null, effects: [{ kind: 'start' }] }, 'refused after it closed: nothing left, nothing said');
  const lost = run([{ kind: 'open' }, { kind: 'close' }, { kind: 'startUnknown' }, { kind: 'state', item: 'e1' }]);
  assert.deepEqual(lost.effects, [{ kind: 'start' }, { kind: 'reconcile' }, { kind: 'drop', item: 'e1' }], 'its answer lost: the state says it is there, and it is dropped');
});

test('review 3, S1: a drop not sent (not live) or whose answer is lost: the state says, and it is dropped again only if still there', () => {
  const s = run([{ kind: 'open' }, { kind: 'state', item: 'e1' }, { kind: 'close' }, { kind: 'dropUnknown' }]);
  assert.deepEqual(kinds(s.effects), ['start', 'drop', 'reconcile']);
  assert.deepEqual(step(s.row, { kind: 'state', item: 'e1' }, L).effects, [{ kind: 'drop', item: 'e1' }], 'still there: dropped again');
  assert.deepEqual(step(s.row, { kind: 'state', item: null }, L), { row: null, effects: [] }, 'gone: nothing more');
  assert.deepEqual(step(s.row, { kind: 'dropDone' }, L), { row: null, effects: [] });
  assert.deepEqual(step({ ...s.row!, dropping: true }, { kind: 'dropNotNeeded' }, L), { row: null, effects: [] }, 'the state says it sets something: kept');
});

test('review 3, S2: a refused start is said once, Try again starts it again, and a start whose answer was lost is never resent', () => {
  const s = run([{ kind: 'open' }, { kind: 'startRefused', text: 'Busy. Try again.' }]);
  assert.equal(s.row?.phase, 'refused');
  assert.equal(s.row?.error, 'Busy. Try again.');
  assert.deepEqual(step(s.row, { kind: 'retry' }, L).effects, [{ kind: 'start' }]);
  const lost = run([{ kind: 'open' }, { kind: 'startUnknown' }, { kind: 'retry' }, { kind: 'open' }]);
  assert.deepEqual(kinds(lost.effects), ['start', 'reconcile'], 'no second start until the state has said');
  assert.equal(step(lost.row, { kind: 'state', item: null }, L).row?.error, NOT_STARTED, 'then: did not start, and Try again is offered');
});

test('a row reopened on an edit it kept, or one made another way: adopted, no second start', () => {
  const s = run([{ kind: 'adopt', item: 'e1', kept: true }, { kind: 'close' }]);
  assert.deepEqual(s, { row: null, effects: [] }, 'kept: let go, it stays');
  const u = run([{ kind: 'adopt', item: 'e1', kept: false }, { kind: 'close' }]);
  assert.deepEqual(u.effects, [{ kind: 'drop', item: 'e1' }], 'untouched: dropped as it closes');
});

test('reopened while its drop is on its way: once dropped, it starts afresh', () => {
  const s = run([{ kind: 'open' }, { kind: 'state', item: 'e1' }, { kind: 'close' }, { kind: 'open' }, { kind: 'dropDone' }]);
  assert.deepEqual(kinds(s.effects), ['start', 'drop', 'start']);
  assert.equal(s.row?.phase, 'opening');
});
