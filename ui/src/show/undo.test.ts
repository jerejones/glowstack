// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { doneElsewhere, fitLabel, labelText, shares, splitWords, undoControl, UNDO_WORDS as W } from './undo.ts';

const offer = (o: Partial<Parameters<typeof undoControl>[1] & object> = {}) => ({ step: 'step-4', show: 'quarry', name: 'Quarry', text: 'comets moved', saved: false, refused: null, ...o });
const names = (id: string) => ({ quarry: 'Quarry', marigold: 'Marigold' })[id] ?? id;

test("the editor's Undo and Redo say which show a step changes, from the root's offer (FX4, T2, T34; FX4b, TB3)", () => {
  const none = (lead: string) => ({ lead, show: '', sep: '', thing: '', action: '', now: '', past: '' });
  const here = (lead: string, past = '') => ({ lead, show: '', sep: '', thing: 'comets', action: ' moved', now: '', past });
  const inShow = (lead: string, show: string) => ({ lead, show, sep: ': ', thing: 'comets', action: ' moved', now: '', past: '' });
  for (const [name, kind, o, inView, want] of [
    ['nothing in scope: disabled, of the opened show', 'undo', null, 'quarry', { words: 'Nothing to undo', label: none('Nothing to undo'), spoken: W.nothing('undo', 'Quarry'), why: W.nothing('undo', 'Quarry'), step: null, open: null }],
    ['a step of the show in view', 'undo', offer(), 'quarry', { words: 'Undo: comets moved', label: here('Undo: '), spoken: 'Undo: comets moved', why: null, step: 'step-4', open: null }],
    ['a step of another show: its verb, then its name; spoken in full', 'undo', offer({ show: 'marigold', name: 'Marigold' }), 'quarry', { words: 'Undo in Marigold: comets moved', label: inShow('Undo in ', 'Marigold'), spoken: W.spokenIn('undo', 'Marigold', 'comets moved'), why: null, step: 'step-4', open: null }],
    ['from before its last save: a short mark seen, the whole said', 'undo', offer({ saved: true }), 'quarry', { words: 'Undo: comets moved · before save', label: here('Undo: ', W.pastShort), spoken: W.pastSave('Undo: comets moved'), why: null, step: 'step-4', open: null }],
    ['refused, a loop: disabled with the server\'s words, and the show to open', 'undo', offer({ refused: { code: 'contains', text: 'It would put Marigold inside itself.', fix: 'Open Quarry first.', show: 'quarry' } }), 'marigold', { words: 'Undo in Quarry: comets moved', label: inShow('Undo in ', 'Quarry'), spoken: W.spokenIn('undo', 'Quarry', 'comets moved'), why: 'It would put Marigold inside itself. Open Quarry first.', step: null, open: { show: 'quarry', words: 'Open Quarry' } }],
    ['refused, the cap: its words, nothing to open', 'undo', offer({ refused: { code: 'too_many', text: 'Too many shows have changes.', show: '' } }), 'quarry', { words: 'Undo: comets moved', label: here('Undo: '), spoken: 'Undo: comets moved', why: 'Too many shows have changes.', step: null, open: null }],
    ['a redo of the show in view', 'redo', offer(), 'quarry', { words: 'Redo: comets moved', label: here('Redo: '), spoken: 'Redo: comets moved', why: null, step: 'step-4', open: null }],
    ['nothing to redo', 'redo', undefined, 'quarry', { words: 'Nothing to redo', label: none('Nothing to redo'), spoken: W.nothing('redo', 'Quarry'), why: W.nothing('redo', 'Quarry'), step: null, open: null }],
  ] as const) {
    const got = undoControl(kind, o as never, inView, 'Quarry', names);
    assert.deepEqual(got, want, name);
    assert.equal(labelText(got.label), got.words, `${name}: the parts make the words`);
  }
});

test('the engine\'s words of a step, as the thing and what was done to it (FX4b, TB3; uiapi editWords)', () => {
  for (const [text, thing, action, now] of [
    ['Owl flock moved', 'Owl flock', ' moved', ''],
    ['act-01-ground changed', 'act-01-ground', ' changed', ''],
    ['Owl flock changed: Brightness 80%', 'Owl flock', ' changed: Brightness 80%', ''],
    ['Lamp parade renamed Lantern trial', 'Lamp parade', ' renamed ', 'Lantern trial'],
    ['Act Opening taken out', 'Act Opening', ' taken out', ''],
    ['Moths added', 'Moths', ' added', ''],
    ['Length and speed changed', 'Length and speed', ' changed', ''],
    ['Changes thrown away', '', 'Changes thrown away', ''],
  ] as const) assert.deepEqual(splitWords(text), { thing, action, now }, text);
});

// One unit per character, so a room is a count of characters.
const chars = (s: string) => s.length;
test('a label fitted to its room cuts a name in its middle, never the verb, what was done or the mark (FX4b, TB3)', () => {
  const long = 'The lanterns along the far orchard fence'; // forty characters, the design's worst case
  const l = (o: object) => ({ lead: 'Undo: ', show: '', sep: '', thing: 'Owl flock', action: ' moved', now: '', past: '', ...o });
  for (const [name, label, room, want] of [
    ['it fits: whole', l({}), 40, 'Undo: Owl flock moved'],
    ['the thing cut in its middle', l({ thing: long }), 30, 'Undo: The lante…rd fence moved'],
    ['another show\'s name cut first', l({ lead: 'Undo in ', show: long, sep: ': ' }), 40, 'Undo in The lan…d fence: Owl flock moved'],
    ['then the thing\'s, each name first to six characters', l({ lead: 'Undo in ', show: long, sep: ': ', thing: long }), 40, 'Undo in The…nce: The lant…rd fence moved'],
    ['the mark survives the cut', l({ thing: long, past: ' · before save' }), 36, 'Undo: The l…ence moved · before save'],
    ['no room: names at their least, the rest whole', l({ lead: 'Undo in ', show: long, sep: ': ', thing: long }), 10, 'Undo in T…e: T…e moved'],
    ['nothing to undo: never cut', { lead: 'Nothing to undo', show: '', sep: '', thing: '', action: '', now: '', past: '' }, 5, 'Nothing to undo'],
    ['a rename: the old name cut first, the new one after it', l({ thing: long, action: ' renamed ', now: 'Kites' }), 34, 'Undo: The lan… fence renamed Kites'],
    ['a rename of forty to forty: both cut, the verb whole', l({ thing: long, action: ' renamed ', now: long }), 34, 'Undo: The…nce renamed The la…fence'],
  ] as const) {
    const got = fitLabel(label, room, chars);
    assert.equal(got, want, name);
    assert.ok(got.startsWith(label.lead) && got.includes(label.action) && got.endsWith(label.past), `${name}: its verb and what was done`);
    if (name !== 'no room: names at their least, the rest whole' && !name.startsWith('nothing')) assert.ok(got.length <= room, `${name}: in its room`);
  }
});

test('the pair shares its room by need before a name is cut (FX4b, TB3)', () => {
  for (const [name, needs, room, want] of [
    ['both fit: each its need', [100, 80], 200, [100, 80]],
    ['one short: it has its need, the other the rest', [300, 80], 200, [120, 80]],
    ['both long: halves', [300, 300], 200, [100, 100]],
    ['Undo alone: the whole room', [300], 200, [200]],
  ] as const) assert.deepEqual(shares(needs, room), want, name);
});

test('the line said once a step changed a show not in view names that show (FX4, T2)', () => {
  assert.equal(doneElsewhere('undo', 'Undone: act-1 changed', 'Night market'), 'Undone in Night market: act-1 changed', 'the opened show, not in view: named');
  assert.equal(doneElsewhere('undo', 'Undone in Marigold: comets moved', 'Marigold'), 'Undone in Marigold: comets moved', 'already named by the server');
  assert.equal(doneElsewhere('redo', 'Redone: comets moved', 'Quarry'), 'Redone in Quarry: comets moved');
});
