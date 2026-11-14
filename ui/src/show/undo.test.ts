// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { doneElsewhere, undoControl, UNDO_WORDS as W } from './undo.ts';

const offer = (o: Partial<Parameters<typeof undoControl>[1] & object> = {}) => ({ step: 'step-4', show: 'quarry', name: 'Quarry', text: 'comets moved', saved: false, refused: null, ...o });
const names = (id: string) => ({ quarry: 'Quarry', marigold: 'Marigold' })[id] ?? id;

test("the editor's Undo and Redo say which show a step changes, from the root's offer (FX4, T2, T34)", () => {
  for (const [name, kind, o, inView, want] of [
    ['nothing in scope: disabled, of the opened show', 'undo', null, 'quarry', { words: W.nothing('undo', 'Quarry'), parts: { lead: 'Nothing to undo in ', name: 'Quarry', tail: '' }, spoken: W.nothing('undo', 'Quarry'), why: W.nothing('undo', 'Quarry'), step: null, open: null }],
    ['a step of the show in view', 'undo', offer(), 'quarry', { words: 'Undo: comets moved', parts: { lead: 'Undo: ', name: '', tail: 'comets moved' }, spoken: 'Undo: comets moved', why: null, step: 'step-4', open: null }],
    ['a step of another show: led by its name, spoken in full', 'undo', offer({ show: 'marigold', name: 'Marigold' }), 'quarry', { words: 'In Marigold: comets moved', parts: { lead: 'In ', name: 'Marigold', tail: ': comets moved' }, spoken: W.spokenIn('undo', 'Marigold', 'comets moved'), why: null, step: 'step-4', open: null }],
    ['from before its last save', 'undo', offer({ saved: true }), 'quarry', { words: W.pastSave('Undo: comets moved'), parts: { lead: 'Undo: ', name: '', tail: W.pastSave('comets moved') }, spoken: W.pastSave('Undo: comets moved'), why: null, step: 'step-4', open: null }],
    ['refused, a loop: disabled with the server\'s words, and the show to open', 'undo', offer({ refused: { code: 'contains', text: 'It would put Marigold inside itself.', fix: 'Open Quarry first.', show: 'quarry' } }), 'marigold', { words: 'In Quarry: comets moved', parts: { lead: 'In ', name: 'Quarry', tail: ': comets moved' }, spoken: W.spokenIn('undo', 'Quarry', 'comets moved'), why: 'It would put Marigold inside itself. Open Quarry first.', step: null, open: { show: 'quarry', words: 'Open Quarry' } }],
    ['refused, the cap: its words, nothing to open', 'undo', offer({ refused: { code: 'too_many', text: 'Too many shows have changes.', show: '' } }), 'quarry', { words: 'Undo: comets moved', parts: { lead: 'Undo: ', name: '', tail: 'comets moved' }, spoken: 'Undo: comets moved', why: 'Too many shows have changes.', step: null, open: null }],
    ['a redo of the show in view', 'redo', offer(), 'quarry', { words: 'Redo: comets moved', parts: { lead: 'Redo: ', name: '', tail: 'comets moved' }, spoken: 'Redo: comets moved', why: null, step: 'step-4', open: null }],
    ['nothing to redo', 'redo', undefined, 'quarry', { words: W.nothing('redo', 'Quarry'), parts: { lead: 'Nothing to redo in ', name: 'Quarry', tail: '' }, spoken: W.nothing('redo', 'Quarry'), why: W.nothing('redo', 'Quarry'), step: null, open: null }],
  ] as const) {
    const got = undoControl(kind, o as never, inView, 'Quarry', names);
    assert.deepEqual(got, want, name);
    assert.equal(got.parts.lead + got.parts.name + got.parts.tail, got.words, `${name}: the parts make the words`);
  }
});

test('the line said once a step changed a show not in view names that show (FX4, T2)', () => {
  assert.equal(doneElsewhere('undo', 'Undone: act-1 changed', 'Night market'), 'Undone in Night market: act-1 changed', 'the opened show, not in view: named');
  assert.equal(doneElsewhere('undo', 'Undone in Marigold: comets moved', 'Marigold'), 'Undone in Marigold: comets moved', 'already named by the server');
  assert.equal(doneElsewhere('redo', 'Redone: comets moved', 'Quarry'), 'Redone in Quarry: comets moved');
});
