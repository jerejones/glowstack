// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { doneElsewhere, undoControl, UNDO_WORDS as W } from './undo.ts';

const offer = (o: Partial<Parameters<typeof undoControl>[1] & object> = {}) => ({ step: 'step-4', show: 'quarry', name: 'Quarry', text: 'comets moved', saved: false, refused: null, ...o });

test("the editor's keys send the root's offer, or say why they cannot (FX4, T2, T34; FX11)", () => {
  for (const [name, kind, o, want] of [
    ['nothing in scope: said, of the opened show', 'undo', null, { why: W.nothing('undo', 'Quarry'), step: null }],
    ['a step of the show in view', 'undo', offer(), { why: null, step: 'step-4' }],
    ['a step of another show: sent the same', 'undo', offer({ show: 'marigold', name: 'Marigold' }), { why: null, step: 'step-4' }],
    ['refused, a loop: the server\'s words, nothing sent', 'undo', offer({ refused: { code: 'contains', text: 'It would put Marigold inside itself.', fix: 'Open Quarry first.', show: 'quarry' } }), { why: 'It would put Marigold inside itself. Open Quarry first.', step: null }],
    ['refused, the cap: its words', 'undo', offer({ refused: { code: 'too_many', text: 'Too many shows have changes.', show: '' } }), { why: 'Too many shows have changes.', step: null }],
    ['a redo of the show in view', 'redo', offer(), { why: null, step: 'step-4' }],
    ['nothing to redo', 'redo', undefined, { why: W.nothing('redo', 'Quarry'), step: null }],
  ] as const) assert.deepEqual(undoControl(kind, o as never, 'Quarry'), want, name);
});

test('the line said once a step changed a show not in view names that show (FX4, T2)', () => {
  assert.equal(doneElsewhere('undo', 'Undone: act-1 changed', 'Night market'), 'Undone in Night market: act-1 changed', 'the opened show, not in view: named');
  assert.equal(doneElsewhere('undo', 'Undone in Marigold: comets moved', 'Marigold'), 'Undone in Marigold: comets moved', 'already named by the server');
  assert.equal(doneElsewhere('redo', 'Redone: comets moved', 'Quarry'), 'Redone in Quarry: comets moved');
});
