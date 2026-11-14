// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { cueGaps, cueSeeThrough, type PatternGaps } from './cue.ts';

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
