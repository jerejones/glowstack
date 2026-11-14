// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { TryOnLook } from '../api/types.gen.ts';
import { sends } from './sends.ts';
import { WORDS } from './words.ts';

const look = (item: string, name: string, place: string, more: Partial<TryOnLook> = {}): TryOnLook =>
  ({ item, name, look: name, pattern: 'p', place: { name: place, targets: null, except: null, spans: null }, settings: null, values: null, pitch: 0.03, see_through: null, brightness: 1, lifetime: null, ends: null, sets: null, ...more }) as unknown as TryOnLook;
const place = (l: TryOnLook) => l.place.name;
const time = (l: TryOnLook) => (l.lifetime?.for === '10m' ? '10 minutes' : null);

// S5, S7: everything Put on sends, each look by name with its place, an edit said as a change; with more than one, the
// count; nothing that is gone (Put on leaves it); nothing when nothing waits. The bar's own look is marked as such.
test('Put on lists everything it sends, each by name with its place (S5, S7)', () => {
  const rows: [string, TryOnLook[] | null, ReturnType<typeof sends>][] = [
    ['nothing', null, null],
    ['only a gone look', [look('1', 'Ember', 'Shed', { gone: true })], null],
    ['one look', [look('1', 'Ember', 'Shed')], { head: 'Put on sends this:', rows: [{ item: '1', words: 'Ember on Shed', bar: false }] }],
    [
      'a look left waiting, an edit, and the bar’s look for ten minutes',
      [look('1', 'Ember', 'Shed'), look('e7', 'Tide breath', 'Fence', { edit: '7' }), look('b', 'Warm white', 'Porch rail', { bar: true, lifetime: { for: '10m' } }), look('2', 'Gone', 'Tower', { gone: true })],
      {
        head: 'Put on sends these 3:',
        rows: [
          { item: '1', words: 'Ember on Shed', bar: false },
          { item: 'e7', words: 'Change Tide breath on Fence', bar: false },
          { item: 'b', words: 'Warm white on Porch rail · 10 minutes', bar: true },
        ],
      },
    ],
    ['an edit of its time', [look('e7', 'Tide breath', 'Fence', { edit: '7', lifetime: { for: '10m' } })], { head: 'Put on sends this:', rows: [{ item: 'e7', words: 'Change Tide breath on Fence · 10 minutes', bar: false }] }],
  ];
  for (const [name, looks, want] of rows) assert.deepEqual(sends(looks, WORDS.sends, place, time), want, name);
});
