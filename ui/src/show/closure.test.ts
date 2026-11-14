// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { changedIn, closure, joinNames, openedOf, putOnGate, saveExpect, saveHeld, type ClosureView } from './closure.ts';

const view = (show: string, o: Partial<ClosureView> = {}): ClosureView => ({
  show, name: show[0]?.toUpperCase() + show.slice(1), version: `r-${show}`, draft: false, changed: false, unsaved: false,
  saved: { version: `v-${show}`, revision: `r-${show}`, name: show }, drawn: `v-${show}`, problem: null, contains: [], source: 'saved', ...o,
});

test('the closure: the root and every show inside it; Save names each changed one as shown', () => {
  const root = view('outer', { contains: ['middle', 'inner', 'clean'], draft: true, changed: true, version: 's7', unsaved: true });
  const views: Record<string, ClosureView> = {
    outer: root,
    middle: view('middle'),
    inner: view('inner', { draft: true, changed: true, version: 's9', unsaved: true }),
    clean: view('clean', { draft: true, version: 's3' }), // a copy with nothing changed: not named
    other: view('other', { draft: true, changed: true }),
  };
  const of = (s: string) => views[s] ?? null;
  assert.deepEqual(closure(root), ['outer', 'middle', 'inner', 'clean']);
  assert.deepEqual(changedIn(root, of).map((v) => v.show), ['outer', 'inner'], 'a changed show outside the closure, and a clean copy inside it, are not saved with it');
  assert.deepEqual(saveExpect(changedIn(root, of)), [
    { show: 'outer', version: 's7', saved: 'r-outer' },
    { show: 'inner', version: 's9', saved: 'r-inner' },
  ]);
  // A new show: no saved revision.
  assert.deepEqual(saveExpect([view(':new', { saved: null, draft: true, changed: true, version: 's1', source: 'new' })]), [{ show: ':new', version: 's1', saved: '' }]);
  assert.equal(joinNames(['A']), 'A');
  assert.equal(joinNames(['A', 'B']), 'A and B');
  assert.equal(joinNames(['A', 'B', 'C']), 'A, B and C');
});

test('Put on: only by the engine\'s condition on the root, naming its saved version, never an inner show\'s', () => {
  const inner = view('inner', { draft: true, changed: true, version: 's9', unsaved: true });
  for (const [name, root, want] of [
    ['saved and drawn as saved', view('outer', { contains: ['inner'] }), { ok: true, show: 'outer', expect: 'v-outer' }],
    ['a new show', view(':new', { saved: null, source: 'new', drawn: '' }), { ok: false, why: { kind: 'new' } }],
    ['changes inside it, act-only ones included (unsaved)', view('outer', { contains: ['inner'], unsaved: true }), { ok: false, why: { kind: 'unsaved', names: ['Inner'] } }],
    ['changes not kept, none of this screen\'s known', view('outer', { unsaved: true }), { ok: false, why: { kind: 'unsaved-unknown' } }],
    ['saved elsewhere since what is drawn (review 1, M2)', view('outer', { drawn: 'v-old' }), { ok: false, why: { kind: 'moved' } }],
    ['it can\'t be drawn', view('outer', { problem: { text: 'It has no cues yet.' } }), { ok: false, why: { kind: 'problem', text: 'It has no cues yet.' } }],
  ] as const) {
    assert.deepEqual(putOnGate(root, (s) => (s === 'inner' ? inner : null)), want, name);
  }
});

test('Save waits for this screen\'s own work (review 2, M1): an edit unanswered, a released value in a sender, a drag still held; the lock says its own why', () => {
  const W = 'wait';
  for (const [name, at, want] of [
    ['settled', { lock: null, unsettled: false, pressing: false }, null],
    ['an edit sent and unanswered, or a released value waiting in its sender', { lock: null, unsettled: true, pressing: false }, W],
    ['a cue\'s drag not yet released (nothing sent yet)', { lock: null, unsettled: false, pressing: true }, W],
    ['both', { lock: null, unsettled: true, pressing: true }, W],
    ['locked: the lock\'s reason, first', { lock: 'Throwing away…', unsettled: true, pressing: true }, 'Throwing away…'],
  ] as const) {
    assert.equal(saveHeld(at, W), want, name);
  }
});

test('the opened show, or that it is gone; never the show in view in its place (review 2, S4)', () => {
  const inner: ClosureView = { show: 'inner', name: 'Inner', version: 'v1', draft: false, changed: false, unsaved: false, source: 'saved', saved: { version: 's1', revision: 1 }, drawn: 's1', problem: null, contains: [], cues: [] } as unknown as ClosureView;
  const outer = { ...inner, show: 'outer', name: 'Outer' } as ClosureView;
  const views = (...vs: ClosureView[]) => (id: string) => vs.find((v) => v.show === id) ?? null;
  assert.deepEqual(openedOf('outer', inner, views(inner, outer)), { gone: false, view: outer }, 'the root\'s own view');
  assert.deepEqual(openedOf('outer', inner, views(inner)), { gone: true, show: 'outer' }, 'a root with no view is gone, not the show in view');
  assert.deepEqual(openedOf('inner', inner, views()), { gone: false, view: inner }, 'opened at the top: the show in view');
});
