// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { CUE_OWN, cueGaps, cueSeeThrough, firstLength, lengthLine, LENGTH_WORDS as L, playsOf, type PatternGaps } from './cue.ts';

const solid: PatternGaps = { gaps: 'never' };
const sparkle: PatternGaps = { gaps: 'always' };
const chase: PatternGaps = { gaps: 'setting', gaps_when: 'overlay', settings: [{ name: 'overlay', default: false }] };
const many: PatternGaps = { gaps: 'depends' };

test('a cue’s pattern leaves gaps as the engine declares it', () => {
  for (const [name, p, settings, want] of [
    ['never', solid, {}, false],
    ['always', sparkle, {}, true],
    ['by a setting, on', chase, { overlay: true }, true],
    ['by a setting, off', chase, { overlay: false }, false],
    ['by a setting, its default', chase, {}, false],
    ['on several settings: not known for a cue', many, {}, null],
    ['no pattern known', undefined, {}, null],
  ] as const) {
    assert.equal(cueGaps(p, settings), want, name);
  }
});

test('See-through reads the list’s words from the blend, the strength and the gaps', () => {
  for (const [name, cue, p, want] of [
    ['over at full, a pattern that paints every light: Off', { blend: 'over', opacity: 1, settings: {} }, solid, 'off'],
    ['over at full, a pattern that leaves gaps: Mixes with it', { blend: 'over', opacity: 1, settings: {} }, sparkle, 'over'],
    ['over at full, gaps by its setting on: Mixes with it', { blend: 'over', opacity: 1, settings: { overlay: true } }, chase, 'over'],
    ['strength 0 is a strength, not full', { blend: 'over', opacity: 0, settings: {} }, solid, 'over'],
    ['no strength given: the engine’s 1', { blend: 'over', opacity: null, settings: {} }, solid, 'off'],
    ['replace at full: Off', { blend: 'replace', opacity: 1, settings: {} }, sparkle, 'off'],
    ['add', { blend: 'add', opacity: 1, settings: {} }, solid, 'add'],
    ['no blend: over', { blend: '', opacity: 0.5, settings: {} }, solid, 'over'],
  ] as const) {
    assert.equal(cueSeeThrough(cue, p), want, name);
  }
});

test('a show placed in a show says how much of it plays (FX4, T17)', () => {
  for (const [name, cue, len, want] of [
    ['shorter, by its length', { at: 10, for: 35, end: 45 }, 130, 'plays 0:35 of 2:10'],
    ['shorter, to its end', { at: 10, for: 0, end: 70 }, 130, 'plays 1:00 of 2:10'],
    ['tenths said', { at: 0, for: 12.5, end: 12.5 }, 60, 'plays 0:12.5 of 1:00'],
    ['all of it', { at: 0, for: 130, end: 130 }, 130, null],
    ['longer than it (it holds or loops)', { at: 0, for: 150, end: 150 }, 130, null],
    ['a show that never ends', { at: 0, for: 20, end: 20 }, 0, null],
    ['a show not known', { at: 0, for: 20, end: 20 }, null, null],
  ] as const) {
    assert.equal(playsOf(cue, len), want, name);
  }
  assert.equal(firstLength(130, 10), 130, 'placed, a show gets its own length');
  assert.equal(firstLength(0, 10), 10, 'one that never ends, the default');
  assert.equal(firstLength(null, 10), 10, 'a look, the default');
});

test("a cue's panel has one See-through, its own: its look's settings below have none (FX4, T29)", async () => {
  const { sections } = await import('../kit/settings.ts');
  const look = [
    { name: 'speed', type: 'number', default: 1 },
    { name: 'blend', type: 'enum', default: 'over', enum: ['over', 'add'] },
    { name: 'opacity', type: 'number', default: 1 },
    { name: 'brightness', type: 'number', default: 1 },
    { name: 'sparkle.blend', type: 'enum', default: 'add', enum: ['over', 'add'] },
    { name: 'sparkle.opacity', type: 'number', default: 1 },
  ];
  const rows = sections('Moth lantern', look, [], CUE_OWN).flatMap((s) => s.rows.map((r) => [s.prefix, r.label]));
  assert.deepEqual(rows.filter(([p, l]) => p === '' && l === 'See-through'), [], "no second See-through for the look's own");
  assert.ok(rows.some(([p, l]) => p === 'sparkle.' && l === 'See-through'), "a part's own, inside the look, stays");
  assert.ok(!rows.some(([, l]) => /brightness/i.test(String(l))), 'nor a second Brightness');
});

test('the show\'s panel says how long the show is and what decides it, in the engine\'s rule (FX4b, TB12)', () => {
  const cue = (name: string, at: number, len: number, is_show = false) => ({ name, at, for: len, end: at + len, is_show });
  const inner = (c: { name: string }) => (c.name === 'Moths' ? 'plays 0:20 of 1:30' : null);
  for (const [name, v, want] of [
    ['no cues', { length: 0, length_set: 0, cues: [] }, L.none],
    ['cues: the last one\'s end decides it', { length: 50, length_set: 0, cues: [cue('Lantern', 0, 30), cue('Owl flock', 20, 30), cue('Owls', 10, 5)] }, L.last('0:50', 'Owl flock')],
    ['its own length, set with it', { length: 90, length_set: 90, cues: [cue('Lantern', 0, 30)] }, L.set('1:30')],
    ['a show inside, last, that runs past its block: said cut', { length: 40, length_set: 0, cues: [cue('Lantern', 0, 10), cue('Moths', 20, 20, true)] }, L.last('0:40', 'Moths') + L.cut('Moths', 'plays 0:20 of 1:30')],
    ['a show inside, last, that plays whole: nothing more', { length: 40, length_set: 0, cues: [cue('Lantern', 0, 10), cue('Kites', 20, 20, true)] }, L.last('0:40', 'Kites')],
    ['only cues with no end of their own: it never ends', { length: 0, length_set: 0, cues: [cue('Glow', 0, 0)] }, L.never],
  ] as const) assert.equal(lengthLine(v, inner), want, name);
});
