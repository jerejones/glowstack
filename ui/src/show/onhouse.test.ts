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
test('the foot holds each thing once, in every state (FX4b, TB8)', () => {
  const f = { ...base, gate: null, live: null, save: null, saveSaid: null, putSaid: null, inside: false };
  const unsaved = { kind: 'unsaved' as const, text: 'Save Lamp parade first: the house plays the show as saved.' };
  const fresh = { kind: 'new' as const, text: 'Save it first: the house plays only a saved show.' };
  const moved = { kind: 'moved' as const, text: 'It was saved elsewhere since these pictures drew it.' };
  const on = [look('l1', 'lamp-parade', 'v2')];
  const older = [look('l1', 'lamp-parade', 'v1')];
  const button = { kind: 'button', busy: false };
  const why = (text: string) => ({ kind: 'why', text });
  const stated = (text: string) => ({ text, takeOff: 'l1' });
  const none = { save: null, saveSaid: null, statement: null, put: button, putSaid: null, putsOnRoot: false, putCovers: null };
  for (const [name, input, want] of [
    ['never saved: Save, and Put on waits in one quiet line', { ...f, saved: null, gate: fresh, save: 'Save Lamp parade' }, { ...none, save: 'Save Lamp parade', put: why(W.putAfterSave) }],
    ['saved, nothing changed, not on the house: Put on', f, none],
    ['changes not saved, not on the house: Save, and the quiet line', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade' }, { ...none, save: 'Save Lamp parade', put: why(W.putAfterSave) }],
    ['on the house as saved: the statement once, with Take it off, and no Put on', { ...f, looks: on }, { ...none, statement: stated(W.on('Lamp parade', 'Everything')), put: null }],
    ['on in a different saved version: the statement, and Put on', { ...f, looks: older }, { ...none, statement: stated(W.different('Lamp parade', 'Everything')) }],
    ['on as saved with changes waiting: Save, and the statement says Put on waits for it', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade', looks: on }, { ...none, save: 'Save Lamp parade', statement: stated(W.onWaiting('Lamp parade', 'Everything')), put: null }],
    ['in a different version with changes waiting: Save, the short statement, the quiet line', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade', looks: older }, { ...none, save: 'Save Lamp parade', statement: stated(W.differentShort('Lamp parade', 'Everything')), put: why(W.putAfterSave) }],
    ['a save unanswered: as its state', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade' }, { ...none, save: 'Save Lamp parade', put: why(W.putAfterSave) }],
    ['a save refused: its words under Save', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade', saveSaid: 'Refused.' }, { ...none, save: 'Save Lamp parade', saveSaid: 'Refused.', put: why(W.putAfterSave) }],
    ['a save refused while on the house: the statement short', { ...f, unsaved: true, gate: unsaved, save: 'Save Lamp parade', saveSaid: 'Refused.', looks: on }, { ...none, save: 'Save Lamp parade', saveSaid: 'Refused.', statement: stated(W.onWaiting('Lamp parade', 'Everything')), put: null }],
    ['a Put on unanswered: busy', { ...f, pending: true }, { ...none, put: { kind: 'button', busy: true } }],
    ['a Put on refused: its words under it', { ...f, putSaid: 'Refused.' }, { ...none, putSaid: 'Refused.' }],
    ['a Put on refused, a different version on: the statement short', { ...f, putSaid: 'Refused.', looks: older }, { ...none, putSaid: 'Refused.', statement: stated(W.differentShort('Lamp parade', 'Everything')) }],
    ['inside a show inside a show: the root named beside Put on', { ...f, inside: true }, { ...none, putsOnRoot: true }],
    ['inside, Put on waiting: the quiet line names what to save, no second line', { ...f, inside: true, gate: unsaved }, { ...none, put: why(unsaved.text) }],
    ['saved elsewhere since: the gate\'s own words', { ...f, gate: moved }, { ...none, put: why(moved.text) }],
    ['the link lost: its reason in Put on\'s place', { ...f, live: 'Not connected.' }, { ...none, put: why('Not connected.') }],
    ['no longer in Looks (its root gone)', { ...f, saved: null, gate: { kind: 'gone' as const, text: 'Lamp parade is not in the library any more.' } }, { ...none, put: why('Lamp parade is not in the library any more.') }],
  ] as const) {
    assert.deepEqual(footOf(input as Parameters<typeof footOf>[0]), want, name);
  }
});

test('the statement says what the show covers on the house, from the house as published (FX4b, TB14)', () => {
  const f = { ...base, gate: null, live: null, save: null, saveSaid: null, putSaid: null, inside: false };
  const ours = look('l1', 'lamp-parade', 'v2');
  const under = (id: string, name: string) => ({ ...look(id, 'warm-white'), name, hidden_by: [{ id: 'l1', name: 'Lamp parade' }] });
  const other = { ...look('l9', 'kite-fair'), name: 'Kite fair', hidden_by: null };
  for (const [name, looks, crowded, want] of [
    ['one look under it', [ours, under('l2', 'Warm white')], false, W.on('Lamp parade', 'Everything') + W.covers('Warm white')],
    ['two under it', [ours, under('l2', 'Warm white'), under('l3', 'Sparks')], false, W.on('Lamp parade', 'Everything') + W.covers('Warm white and Sparks')],
    ['four under it: two named, then how many more', [ours, under('l2', 'Warm white'), under('l3', 'Sparks'), under('l4', 'Frost'), under('l5', 'Glow')], false, W.on('Lamp parade', 'Everything') + W.covers('Warm white, Sparks and 2 more looks')],
    ['nothing under it, another look beside it: nothing said of it', [ours, other], false, W.on('Lamp parade', 'Everything')],
    ['sharing the foot: the short statement, no more', [ours, under('l2', 'Warm white')], true, W.onShort('Lamp parade', 'Everything')],
  ] as const) {
    const got = footOf({ ...f, looks, putSaid: crowded ? 'Refused.' : null } as Parameters<typeof footOf>[0]);
    assert.equal(got.statement?.text, want, name);
  }
});

test('before the press, Put on says what it will go over, from the house as published (FX4b, TB14)', () => {
  const f = { ...base, gate: null, live: null, save: null, saveSaid: null, putSaid: null, inside: false };
  const ww = { id: 'l2', name: 'Warm white' };
  const em = { id: 'l3', name: 'Sparks' };
  for (const [name, input, want] of [
    ['nothing on the house: nothing said', { ...f, under: [] }, null],
    ['one look under: named', { ...f, under: [ww] }, W.willCover('Warm white', 0)],
    ['two: the top one named, then one more', { ...f, under: [ww, em] }, W.willCover('Warm white', 1)],
    ['four: the top one named, then how many more', { ...f, under: [ww, em, { id: 'l4', name: 'Frost' }, { id: 'l5', name: 'Glow' }] }, W.willCover('Warm white', 3)],
    ['its own older version under it: left out', { ...f, looks: [look('l1', 'lamp-parade', 'v1')], under: [{ id: 'l1', name: 'Lamp parade' }, ww] }, W.willCover('Warm white', 0)],
    ['Put on waiting: nothing', { ...f, gate: { kind: 'unsaved' as const, text: 'Save first.' }, under: [ww] }, null],
    ['Put on refused: its refusal, not this', { ...f, putSaid: 'Refused.', under: [ww] }, null],
    ['Put on on its way: nothing', { ...f, pending: true, under: [ww] }, null],
  ] as const) assert.equal(footOf(input as Parameters<typeof footOf>[0]).putCovers, want, name);
});
