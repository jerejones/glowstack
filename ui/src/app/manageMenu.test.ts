// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manageActions } from './manageMenu.ts';

const look = (o: Partial<{ source: string; shadows: boolean; favorite: boolean }>) => ({ source: 'saved', shadows: false, show: false, original_changed: false, favorite: false, ...o }) as Parameters<typeof manageActions>[0];

test('the manage menu: the phone\'s actions by the look\'s kind, with why a config look cannot be deleted', () => {
  const ids = (a: ReturnType<typeof manageActions>) => a.map((x) => `${x.id}${x.disabled ? '(off)' : ''}`);
  assert.deepEqual(ids(manageActions(look({}), [])), ['rename', 'duplicate', 'favorite', 'delete']);
  assert.deepEqual(ids(manageActions(look({ source: 'config' }), [])), ['rename', 'duplicate', 'favorite', 'delete(off)']);
  assert.match(manageActions(look({ source: 'config' }), [])[3]?.disabled ?? '', /built-in look/); // the shared line's words (app/manage.ts; FX1, D15)
  assert.deepEqual(ids(manageActions(look({ source: 'config', shadows: true }), [])), ['rename', 'duplicate', 'favorite', 'restore']);
  assert.equal(manageActions(look({ favorite: true }), [])[2]?.label, 'No longer a favorite');
  assert.match(manageActions(look({}), ['Porch'])[3]?.says ?? '', /It is on Porch now/);
});

// S58 (FX2): Rename has a pencil and Delete a bin, never the sliders of settings or the X of Close.
test('Rename and Delete carry their own icons (S58)', async () => {
  const { manageActions } = await import('./manageMenu.ts');
  const acts = manageActions({ source: 'saved', shadows: false, show: false, original_changed: false, favorite: false } as never, []);
  assert.equal(acts.find((a) => a.id === 'rename')?.icon, 'pencil');
  assert.equal(acts.find((a) => a.id === 'delete')?.icon, 'bin');
});
