// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's Undo and Redo at a desk (undoing.ts, FX11): what a key sends or
// says, what each answer says on the top bar's line, and how long it stands.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Outcome } from '../api/commands.ts';
import type { UndoState } from '../api/client.ts';
import { answered, doneWords, fitLabel, keyPress, lineStands, offerOf, offerOfReply, REDO_WORDS, UNDO_WORDS, undoCommand } from './undoing.ts';
import { WORDS } from './tryWords.ts';

const none: UndoState = { text: null, step: null, restarted: false, label: null, full: null, redo: null };
const one: UndoState = { text: 'Take Ember glow off Porch', step: 's7', restarted: false, label: 'Ember glow put on', full: 'Ember glow put on Porch', redo: null };
const live = { live: true, reason: null };

test('a key names the step offered, or says why it can do nothing; nothing while one is on its way (FX11)', () => {
  assert.deepEqual(keyPress(UNDO_WORDS, one, live, false), { send: 's7', full: 'Ember glow put on Porch' });
  assert.deepEqual(keyPress(UNDO_WORDS, { ...one, full: null }, live, false), { send: 's7', full: 'Ember glow put on' }, 'no full form: the label');
  assert.deepEqual(keyPress(UNDO_WORDS, none, live, false), { say: WORDS.nothingToUndo });
  assert.deepEqual(keyPress(UNDO_WORDS, { ...none, restarted: true }, live, false), { say: WORDS.restartedUndo }, 'a restart took them: said, not "Nothing to undo"');
  assert.deepEqual(keyPress(REDO_WORDS, none, live, false), { say: WORDS.nothingToRedo });
  assert.deepEqual(keyPress(REDO_WORDS, { ...none, restarted: true }, live, false), { say: WORDS.nothingToRedo });
  assert.deepEqual(keyPress(REDO_WORDS, { ...one, redo: { label: 'Porch set to 70%', full: 'Set Porch to 70%', step: 'r2' } }, live, false), { send: 'r2', full: 'Set Porch to 70%' });
  assert.deepEqual(keyPress(UNDO_WORDS, one, { live: false, reason: 'Reconnecting…' }, false), { say: 'Reconnecting…' }, 'the link down: its reason');
  assert.equal(keyPress(UNDO_WORDS, one, live, true), null, 'an answer or a question still open: nothing, said when it comes');
});

test('a key sends the step offered at the key, confirmed only when told to, and nothing with no step', () => {
  assert.deepEqual(undoCommand('s7', false), { args: { step: 's7' }, opts: {} });
  assert.deepEqual(undoCommand('s7', true), { args: { step: 's7' }, opts: { confirm: true } });
  assert.equal(undoCommand(null, false), null);
  assert.equal(undoCommand('', true), null);
});

test("each answer, as the line says it: done in the step's words; refused, why; asked, the question names the step", () => {
  const refused = (code: string, fix?: string): Outcome => ({ kind: 'refused', code, text: 'No.', ...(fix ? { fix } : {}) }) as Outcome;
  const done = (reply: Record<string, unknown> = {}) => ({ kind: 'done', reply: { v: 1, ...reply } }) as Outcome;
  assert.deepEqual(answered('s1', done(), 'Ember glow put on Porch'), { say: 'Undone: Ember glow put on Porch' });
  assert.deepEqual(answered('r1', done({ undo_full: 'Set Porch to 70%' }), 'x', REDO_WORDS), { say: 'Redone: Set Porch to 70%' });
  assert.deepEqual(answered('s1', refused('nothing_to_undo'), 'x'), { say: WORDS.nothingToUndo });
  assert.deepEqual(answered('r1', refused('nothing_to_redo'), 'x', REDO_WORDS), { say: WORDS.nothingToRedo });
  assert.deepEqual(answered('s1', refused('stale', 'Try again.'), 'x'), { say: 'No. Try again.' });
  assert.deepEqual(answered('s1', refused('stale'), 'x'), { say: 'No.' });
  assert.deepEqual(answered('s1', refused('changed'), 'x'), { say: WORDS.undoChanged });
  assert.deepEqual(answered('r1', refused('changed'), 'x', REDO_WORDS), { say: WORDS.redoChanged });
  assert.deepEqual(answered('s1', { kind: 'unconfirmed' }, 'x'), { say: WORDS.undoUnconfirmed });
  assert.deepEqual(answered('r1', { kind: 'unconfirmed' }, 'x', REDO_WORDS), { say: WORDS.redoUnconfirmed });
  assert.deepEqual(answered('s1', { kind: 'restarted' }, 'x'), { say: WORDS.restartedUndo });
  assert.deepEqual(answered('s2', refused('needs_confirm', 'Undo it anyway'), 'x'), { ask: { text: 'No.', fix: 'Undo it anyway', step: 's2' } });
  assert.deepEqual(answered('s2', refused('needs_confirm'), 'x'), { ask: { text: 'No.', fix: WORDS.undoAnyway, step: 's2' } });
  assert.deepEqual(answered('r2', refused('needs_confirm'), 'x', REDO_WORDS), { ask: { text: 'No.', fix: WORDS.redoAnyway, step: 'r2' } });
});

// E-words and decision 33: once done, an undo says the step it took back in full; a redo what the server says it
// did (the reply's undo_full: the redo, put back on the undo list, said as what it did), so an inexact redo says the
// values it applied.
test('Undone says the step offered; Redone says what the reply says the redo did', () => {
  const done = (reply: Record<string, unknown>) => ({ kind: 'done', reply: { v: 1, ...reply } }) as Outcome;
  assert.equal(doneWords(UNDO_WORDS, done({ undo_full: 'Older step put on Porch' }), 'Warm white put on Porch'), 'Warm white put on Porch', 'the undo: the step it took back, not the next older');
  assert.equal(doneWords(REDO_WORDS, done({ undo_full: 'Porch set to 70%' }), 'Porch set to 30%'), 'Porch set to 70%', 'the redo: what it applied');
  assert.equal(doneWords(REDO_WORDS, done({}), 'Porch set to 30%'), 'Porch set to 30%', 'no words in the reply: what was offered');
});

test("the line stands until this screen's undo list changes: a new step, a joined step's words, a redo entry, a restart", () => {
  const at = offerOf(one);
  assert.equal(lineStands(at, offerOf({ ...one })), true, 'the same list: it stands (another screen changed something)');
  assert.equal(lineStands(at, offerOf({ ...one, step: 's8' })), false, 'a new step of this screen');
  assert.equal(lineStands(at, offerOf({ ...one, full: 'Ember glow put on Porch changed: Brightness 40%' })), false, 'the newest step joined, its words changed');
  assert.equal(lineStands(offerOf({ ...one, redo: { label: 'a', full: 'b', step: 'r1' } }), at), false, 'its redo list emptied');
  assert.equal(lineStands(offerOf(none), offerOf({ ...none, restarted: true })), false, 'a restart');
  assert.equal(lineStands(offerOf(none), offerOf(none)), true, '"Nothing to undo" stands while there is nothing');
});

// FX11 review 1, M1: a done answer's line stands with the list the action itself left (its reply's), never the list
// the screen holds when the answer lands: the same list, read from the reply and from the screen, is the same offer.
test("a done answer's list, from its reply, is the screen's offer for the same list; a later change of this screen's is another", () => {
  const reply = { undo: 'Set Porch back to 70%', undo_step: 's8', undo_label: 'Porch set to 30%', undo_full: 'Porch set to 30%', redo: 'Set Porch to 41%', redo_step: 'r3', redo_label: 'Porch set to 41%', redo_full: 'Porch set to 41%' };
  const screen: UndoState = { text: 'Set Porch back to 70%', step: 's8', restarted: false, label: 'Porch set to 30%', full: 'Porch set to 30%', redo: { label: 'Porch set to 41%', full: 'Porch set to 41%', step: 'r3' } };
  assert.equal(offerOfReply(reply), offerOf(screen));
  assert.equal(offerOfReply({ undo: null, undo_step: null }), offerOf(none), 'nothing left either way');
  const { undo_label: _l, undo_full: _f, redo_full: _r, ...older } = reply;
  assert.equal(offerOfReply(older), offerOf({ ...screen, label: 'Set Porch back to 70%', full: 'Set Porch back to 70%', redo: { label: 'Porch set to 41%', full: 'Porch set to 41%', step: 'r3' } }), "an older server's words: the same fallbacks");
  const later: UndoState = { text: 'Set Porch back to 41%', step: 's9', restarted: false, label: 'Porch set to 73%', full: 'Porch set to 73%', redo: null };
  assert.equal(lineStands(offerOfReply(reply), offerOf(later)), false, 'this screen changed again before the answer landed: the line is not shown');
});

test('a long line shortens its names in their middles, the longest first, never the words between them (FX1b, P4; E-words)', () => {
  const look = 'Slow amber lanterns drifting along each fence after the rain';
  const place = 'Lantern walk beside the old cedar hedges';
  const full = `Undone: ${look} on ${place} changed: Brightness 70%`;
  assert.equal(fitLabel(full, [look, place], 500), full, 'it fits: as it is');
  // A little over: only the look's name is cut, the place whole.
  const some = fitLabel(full, [look, place, 'Solid'], full.length - 15);
  assert.ok(some.length <= full.length - 15, some);
  assert.match(some, /^Undone: Slow amber.*….*the rain on Lantern walk beside the old cedar hedges changed: Brightness 70%$/, some);
  // Far over: both cut, each kept to about the same length, the words between them whole.
  const both = fitLabel(full, [look, place], 80);
  assert.ok(both.length <= 80, both);
  assert.match(both, /^Undone: Slow.*….*rain on Lant.*….*hedges changed: Brightness 70%$/, both);
  // As far as the names go (8 characters each) and no further: the box's own ellipsis does the rest.
  assert.equal(fitLabel(full, [look, place], 10), 'Undone: Slow…rain on Lant…dges changed: Brightness 70%');
  // A rename holds two places' names: each shortens.
  const old = 'Far west fence sections past the cart gate';
  const renamed = fitLabel(`Undone: ${old} renamed ${place}`, [old, place], 60);
  assert.ok(renamed.length <= 60 && / renamed /.test(renamed) && (renamed.match(/…/g) ?? []).length === 2, renamed);
  // No name it knows: whole.
  const plain = 'Undone: The whole house set to 100%';
  assert.equal(fitLabel(plain, ['Solid'], 10), plain, 'no long name to shorten: whole');
});
