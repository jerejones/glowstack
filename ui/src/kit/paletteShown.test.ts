// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { paletteShown } from './palettes.ts';
import type { RGB } from './ledColor.ts';

// S42, S68: WLED's palettes made of the look's colors are named in words, with no "* ", and drawn from the look's
// own colors, each its own; a named palette is its name and its stops.
test('a palette is named and drawn as a person reads it (S42, S68)', () => {
  const party = [{ at: 0, color: '#9b00d5' }, { at: 1, color: '#f3005c' }];
  const look: RGB[] = [[255, 160, 0], [0, 0, 255], [255, 255, 255]];
  const rows: [string, Parameters<typeof paletteShown>[0], { name: string; colors: RGB[] }][] = [
    ['first color', { name: '* Color 1', wled: 2, stops: party }, { name: 'Its first color', colors: [[255, 160, 0]] }],
    ['first two', { name: '* Colors 1&2', wled: 3, stops: party }, { name: 'Its first two colors', colors: [[255, 160, 0], [0, 0, 255]] }],
    ['a blend, third to first', { name: '* Color Gradient', wled: 4, stops: party }, { name: 'A blend of its colors', colors: [[255, 255, 255], [0, 0, 255], [255, 160, 0]] }],
    ['a named palette', { name: 'Cloud', wled: 10, stops: [{ at: 0, color: '#0000ff' }] }, { name: 'Cloud', colors: [[0, 0, 255]] }],
  ];
  for (const [what, p, want] of rows) assert.deepEqual(paletteShown(p, look), want, what);
  assert.equal(paletteShown({ name: '* Random Cycle', wled: 1, stops: party }).name, 'Random colors, changing');
  assert.ok(JSON.stringify(paletteShown({ name: '* Random Cycle', wled: 1, stops: party }).colors) !== JSON.stringify(paletteShown({ name: 'Default', wled: 0, stops: party }).colors), 'not one stand-in strip for all');
  assert.equal(paletteShown({ name: '* Colors Only', wled: 5, stops: party }).name, 'Its colors, in blocks');
  // S-F5: Default is each pattern's own palette, which the screen is not told: said so, and never drawn as Party.
  const def = paletteShown({ name: 'Default', wled: 0, stops: party }, look);
  assert.equal(def.name, "Its pattern's own (not drawn here)");
  assert.ok(!def.colors.some((c) => JSON.stringify(c) === JSON.stringify([155, 0, 213])), `not another palette's stops: ${JSON.stringify(def.colors)}`);
});
