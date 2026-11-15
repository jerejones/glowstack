// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { footOf, footWords, ON_HOUSE_WORDS as W } from './onhouse.ts';

const at = { name: 'Everything' };
const look = (id: string, pattern: string, show_version?: string) => ({ id, pattern, show_version, place: at });
const base = { show: 'lamp-parade', name: 'Lamp parade', saved: 'v2', gate: null as string | null, looks: [] as ReturnType<typeof look>[], pending: false };

test('the foot says what the house has of the show the editor was opened for (FX4, T1)', () => {
  for (const [name, input, want] of [
    ['not on the house: Put on as the gate says', base, { why: null, busy: false, line: null, takeOff: null }],
    ['not on, the gate holding it', { ...base, gate: 'Save it first' }, { why: 'Save it first', busy: false, line: null, takeOff: null }],
    ['on the house as saved: no second copy, the line, Take it off', { ...base, looks: [look('l1', 'lamp-parade', 'v2')] }, { why: W.already('Lamp parade'), busy: false, line: W.on('Lamp parade', 'Everything'), takeOff: 'l1' }],
    ['on in another saved version: Put on returns, the line says "different", never which is older', { ...base, looks: [look('l1', 'lamp-parade', 'v1')] }, { why: null, busy: false, line: W.different('Lamp parade', 'Everything'), takeOff: 'l1' }],
    // Review 1, M3: saved v1 and put it on; changed and saved v2; a second screen put v2 on in v1's place; the library's
    // Undo took this screen's save back to v1, this screen keeping v2's changes unsaved. The house has the newer one.
    ['the house newer than the library, this screen\'s changes not saved', { ...base, saved: 'v1', unsaved: true, looks: [look('l1', 'lamp-parade', 'v2')] }, { why: null, busy: false, line: W.different('Lamp parade', 'Everything', true), takeOff: 'l1' }],
    ['the same, its changes thrown away: the pictures the version saved now', { ...base, saved: 'v1', unsaved: false, looks: [look('l1', 'lamp-parade', 'v2')] }, { why: null, busy: false, line: W.different('Lamp parade', 'Everything', false), takeOff: 'l1' }],
    ['on as saved, with changes here not saved: the pictures are those changes', { ...base, unsaved: true, looks: [look('l1', 'lamp-parade', 'v2')] }, { why: W.already('Lamp parade'), busy: false, line: W.on('Lamp parade', 'Everything', true), takeOff: 'l1' }],
    ['another show on the house, or a look of the same name that plays no show: nothing', { ...base, looks: [look('l1', 'kite-fair', 'v2'), look('l2', 'lamp-parade')] }, { why: null, busy: false, line: null, takeOff: null }],
    ['unanswered: busy, never pressed again', { ...base, pending: true }, { why: null, busy: true, line: null, takeOff: null }],
    ['a new show (never saved), something on the house of that id in some version', { ...base, saved: null, looks: [look('l1', 'lamp-parade', 'v1')], gate: 'Save it first' }, { why: 'Save it first', busy: false, line: W.different('Lamp parade', 'Everything'), takeOff: 'l1' }],
  ] as const) {
    assert.deepEqual(footWords(input as Parameters<typeof footWords>[0]), want, name);
  }
});

test('no line says which saved version is older: only "different" (review 1, M3)', () => {
  for (const unsaved of [false, true]) assert.ok(!/before|earlier|older|newer|new one/.test(W.different('Lamp parade', 'Everything', unsaved)));
});

// FX4b, TB8: the foot's every state from the code, and what each holds. Each thing once: no Put on beside a statement
// that the show is on the house as saved; a Put on that waits is one quiet line; a statement sharing the foot is short.
// FX4b review 1, M1, M4: the foot's every state from the code, the house's coverage absent and arrived, full and
// compact. Each thing is said once: what is on, and the looks under it (what it covers, or what Put on will go over,
// its own different version said first), as a count with its names. A refusal takes the place of that sentence.
// Controls (Save, Put on, Take it off) are in every state they belong to.
test('the foot holds each thing once, in every state (FX4b, TB8; review 1, M1, M4)', () => {
  const f = { ...base, gate: null, live: null, save: null, saveSaid: null, putSaid: null, inside: false, under: [] as { id: string; name: string }[] };
  const unsaved = { kind: 'unsaved' as const, text: 'Save Lamp parade first: the house plays the show as saved.' };
  const fresh = { kind: 'new' as const, text: 'Save it first: the house plays only a saved show.' };
  const moved = { kind: 'moved' as const, text: 'It was saved elsewhere since these pictures drew it.' };
  const ours = look('l1', 'lamp-parade', 'v2');
  const older = look('l1', 'lamp-parade', 'v1');
  const ww = { id: 'l2', name: 'Warm white' };
  const sp = { id: 'l3', name: 'Sparks' };
  const hid = (o: { id: string; name: string }) => ({ ...look(o.id, 'x'), name: o.name, hidden_by: [{ id: 'l1', name: 'Lamp parade' }] });
  const button = { kind: 'button', busy: false };
  const why = (text: string) => ({ kind: 'why', text });
  const stated = (text: string) => ({ text, takeOff: 'l1' });
  const none = { save: null, saveSaid: null, statement: null, put: button, putSaid: null, putsOnRoot: false, over: null };
  const over = (text: string, names: string[]) => ({ text, names });
  for (const [name, input, want] of [
    // Off the house.
    ['never saved: Save, and Put on waits in one quiet line', { ...f, saved: null, gate: fresh, save: 'Save Lamp parade' }, { ...none, save: 'Save Lamp parade', put: why(W.putAfterSave) }],
    ['saved, nothing on the house: Put on', f, none],
    ['saved, looks on the house: Put on, and what it goes on top of', { ...f, under: [ww, sp] }, { ...none, over: over(W.willCover, ['Warm white', 'Sparks']) }],
    ['changes waiting: Save, the quiet line', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade', under: [ww] }, { ...none, save: 'Save Lamp parade', put: why(W.putAfterSave) }],
    ['a save refused: its words under Save, no other sentence', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade', saveSaid: 'Refused.', under: [ww] }, { ...none, save: 'Save Lamp parade', saveSaid: 'Refused.', put: why(W.putAfterSave) }],
    ['a Put on unanswered: busy, and still what it goes on top of (nothing in the foot moves under the press)', { ...f, pending: true, under: [ww] }, { ...none, put: { kind: 'button', busy: true }, over: over(W.willCover, ['Warm white']) }],
    ['a Put on refused, a retry offered: its words once, and what the retry goes on top of', { ...f, putSaid: 'Refused.', under: [ww] }, { ...none, putSaid: 'Refused.', over: over(W.willCover, ['Warm white']) }],
    // On the house as saved.
    ['on as saved, coverage not yet arrived: the statement, Take it off', { ...f, looks: [ours] }, { ...none, statement: stated(W.on('Lamp parade', 'Everything')), put: null }],
    ['on as saved, coverage arrived: and what it covers, once', { ...f, looks: [ours, hid(ww), hid(sp)], under: [{ id: 'l1', name: 'Lamp parade' }, ww, sp] }, { ...none, statement: stated(W.onShort('Lamp parade', 'Everything')), put: null, over: over(W.covers, ['Warm white', 'Sparks']) }],
    ['on as saved, compact: the short statement, and what it covers', { ...f, compact: true, looks: [ours, hid(ww)] }, { ...none, statement: stated(W.onCompact('Everything')), put: null, over: over(W.covers, ['Warm white']) }],
    ['on as saved, changes waiting: Save, the statement says Put on waits for it', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade', looks: [ours, hid(ww)] }, { ...none, save: 'Save Lamp parade', statement: stated(W.onWaiting('Lamp parade', 'Everything')), put: null }],
    ['on as saved, a save refused: its words, the short statement', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade', saveSaid: 'Refused.', looks: [ours, hid(ww)] }, { ...none, save: 'Save Lamp parade', saveSaid: 'Refused.', statement: stated(W.onShort('Lamp parade', 'Everything')), put: null }],
    // A different saved version on the house (M4: Put on goes on top of it; taken off, it shows again).
    ['a different version on, nothing else: Put on goes on top of it', { ...f, looks: [older], under: [{ id: 'l1', name: 'Lamp parade' }] }, { ...none, statement: stated(W.differentCompact('Everything')), over: over(W.overOwn, []) }],
    ['a different version on an unwired place, absent from under_put_on: still said first', { ...f, looks: [older], under: [ww] }, { ...none, statement: stated(W.differentCompact('Everything')), over: over(W.overOwnAnd, ['Warm white']) }],
    ['a different version on over other looks: it, and how many more', { ...f, looks: [older], under: [{ id: 'l1', name: 'Lamp parade' }, ww, sp] }, { ...none, statement: stated(W.differentCompact('Everything')), over: over(W.overOwnAnd, ['Warm white', 'Sparks']) }],
    ['a different version on, compact', { ...f, compact: true, looks: [older], under: [{ id: 'l1', name: 'Lamp parade' }, ww] }, { ...none, statement: stated(W.differentCompact('Everything')), over: over(W.overOwnAndCompact, ['Warm white']) }],
    ['a different version on, changes waiting: Save, the quiet line', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade', looks: [older], under: [{ id: 'l1', name: 'Lamp parade' }] }, { ...none, save: 'Save Lamp parade', statement: stated(W.differentCompact('Everything')), put: why(W.putAfterSave) }],
    ['a different version on, a save refused', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade', saveSaid: 'Refused.', looks: [older], under: [{ id: 'l1', name: 'Lamp parade' }] }, { ...none, save: 'Save Lamp parade', saveSaid: 'Refused.', statement: stated(W.differentCompact('Everything')), put: why(W.putAfterSave) }],
    ['a different version on, a Put on refused: the retry still says it goes on top of it (review 2, R2-M4)', { ...f, putSaid: 'Refused.', looks: [older], under: [{ id: 'l1', name: 'Lamp parade' }, ww] }, { ...none, putSaid: 'Refused.', statement: stated(W.differentCompact('Everything')), over: over(W.overOwnAnd, ['Warm white']) }],
    // The rest.
    ['inside a show inside a show: the root named beside Put on', { ...f, inside: true }, { ...none, putsOnRoot: true }],
    ['inside, Put on waiting: the quiet line names what to save', { ...f, inside: true, gate: unsaved }, { ...none, put: why(unsaved.text) }],
    ['saved elsewhere since: the gate\'s own words', { ...f, gate: moved }, { ...none, put: why(moved.text) }],
    ['the link lost: its reason in Put on\'s place', { ...f, live: 'Not connected.', under: [ww] }, { ...none, put: why('Not connected.') }],
    ['no longer in Looks (its root gone)', { ...f, saved: null, gate: { kind: 'gone' as const, text: 'Lamp parade is not in the library any more.' } }, { ...none, put: why('Lamp parade is not in the library any more.') }],
  ] as const) {
    assert.deepEqual(footOf(input as Parameters<typeof footOf>[0]), want, name);
  }
});

test('a show never goes under itself: only its own different version is under it, said as "it" (FX4b review 1, M4)', () => {
  const f = { ...base, gate: null, live: null, save: null, saveSaid: null, putSaid: null, inside: false };
  // Its own older layer is in what Put on goes over, said first, never left out of the count.
  const got = footOf({ ...f, looks: [look('l1', 'lamp-parade', 'v1')], under: [{ id: 'l1', name: 'Lamp parade' }, { id: 'l2', name: 'Warm white' }] } as Parameters<typeof footOf>[0]);
  assert.deepEqual(got.over, { text: W.overOwnAnd, names: ['Warm white'] });
  assert.match(W.overOwnAnd, /taking this one off shows it again/);
});
