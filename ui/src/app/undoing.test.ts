// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tonight's Undo (undoing.ts): what a press sends and what each answer
// says, which a browser case of review 3, R3 once read from a page.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Outcome } from '../api/commands.ts';
import { answered, fitLabel, UNDONE_MS, undoneText, IDLE, undoCommand, undoLine } from './undoing.ts';
import { WORDS } from './tryWords.ts';

test('a press names the step its words describe, asks to confirm only when told to, and sends nothing with no step', () => {
  assert.deepEqual(undoCommand('s7', false), { args: { step: 's7' }, opts: {} });
  assert.deepEqual(undoCommand('s7', true), { args: { step: 's7' }, opts: { confirm: true } });
  assert.equal(undoCommand(null, false), null, 'after a restart there is no step to name');
  assert.equal(undoCommand('', true), null);
});

test('each answer: done or nothing left to undo says nothing; refused says why; unconfirmed says so; asked, the question names the step pressed', () => {
  const refused = (code: string, fix?: string): Outcome => ({ kind: 'refused', code, text: 'No.', ...(fix ? { fix } : {}) }) as Outcome;
  assert.deepEqual(answered('s1', { kind: 'done', reply: { v: 3 } } as Outcome), IDLE);
  assert.deepEqual(answered('s1', { kind: 'restarted' }), IDLE, 'a restart says its own line (the button is off)');
  assert.deepEqual(answered('s1', refused('nothing_to_undo')), IDLE);
  assert.deepEqual(answered('s1', refused('stale', 'Try again.')), { ...IDLE, error: 'No. Try again.' });
  assert.deepEqual(answered('s1', refused('stale')), { ...IDLE, error: 'No.' });
  assert.deepEqual(answered('s1', { kind: 'unconfirmed' }), { ...IDLE, error: WORDS.undoUnconfirmed });
  assert.deepEqual(answered('s1', refused('changed')), { ...IDLE, changed: 's1' });
  assert.deepEqual(answered('s2', refused('needs_confirm', 'Undo it anyway')), { ...IDLE, ask: { text: 'No.', fix: 'Undo it anyway', step: 's2' } });
  assert.deepEqual(answered('s2', refused('needs_confirm')).ask, { text: 'No.', fix: WORDS.undoAnyway, step: 's2' });
});

test('"changed": "That changed." while the screen still shows the step pressed; "Here is what it is now" once it shows another', () => {
  const u = answered('s1', { kind: 'refused', code: 'changed', text: 'changed' });
  assert.equal(undoLine(u, 's1'), WORDS.changed, 'the label is stale: never over the step pressed');
  assert.equal(undoLine(u, 's2'), WORDS.changedNow);
  assert.equal(undoLine(u, null), WORDS.changedNow, 'no step now is another');
  assert.equal(undoLine(answered('s1', { kind: 'unconfirmed' }), 's1'), WORDS.undoUnconfirmed);
  assert.equal(undoLine(IDLE, 's1'), null);
});

test('a done undo says what it took back, long enough to read, before the next is offered; a press meanwhile does nothing (FX1, D14)', () => {
  const u = answered('s1', { kind: 'done', reply: {} } as Outcome, 'Put Ember glow back on Porch', 1000);
  assert.equal(undoneText(u, 1000), 'Undone: Put Ember glow back on Porch');
  assert.equal(undoneText(u, 1000 + UNDONE_MS - 1), 'Undone: Put Ember glow back on Porch', 'still said just before it ends');
  assert.equal(undoneText(u, 1000 + UNDONE_MS), null, 'then the next older step is offered');
  assert.equal(undoneText(answered('s1', { kind: 'refused', code: 'changed', text: 'No.' } as Outcome, 'x', 1000), 1000), null, 'only a done undo is said done');
});

test('a long Undo label shortens the look name in its middle, never the place or the action (FX1b, P4)', () => {
  const name = 'Slow amber lanterns drifting along each fence after the rain';
  const text = `Put ${name} on Far west fence back as it was`;
  assert.equal(fitLabel(text, [name], 200), text, 'it fits: as it is');
  const fit = fitLabel(text, [name, 'Solid'], 60);
  assert.ok(fit.length <= 60, fit);
  assert.match(fit, /^Put Slow amber.*….*rain on Far west fence back as it was$/, fit);
  assert.equal(fitLabel('Put Solid on Far west fence sections past the cart gate back as it was', ['Solid'], 30), 'Put Solid on Far west fence sections past the cart gate back as it was', 'no long name to shorten: whole, to wrap');
  assert.ok(fitLabel(text, [name], 10).includes('Far west fence back as it was'), 'the place is never cut');
});
