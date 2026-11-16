// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countLine, deleteLine, facts, order, reasonLine, restoreLine, starLabel, wherePlaces } from './manage.ts';

const lib = (id: string, name: string, tags: string[] = []) => ({ id, name, tags });
const on = (look: string, place: string) => ({ look, place: { name: place } as never });

test('the looks on the house come first, top first, then the rest from A to Z', () => {
  const library = [lib('b', 'beacon'), lib('a', 'Amber'), lib('z', 'Zephyr'), lib('c', 'cinder'), lib('t', 'Tide')];
  const house = [on('t', 'Porch'), on('', 'Shed'), on('z', 'Fence'), on('t', 'Shed')];
  assert.deepEqual(order(library, house).map((l) => l.id), ['t', 'z', 'a', 'b', 'c']);
  assert.deepEqual(order(library, []).map((l) => l.id), ['a', 'b', 'c', 't', 'z']);
  assert.deepEqual(order(library, house, 'CIN').map((l) => l.id), ['c']);
});

test('where a look is on, each place once', () => {
  assert.deepEqual(wherePlaces('t', [on('t', 'Porch'), on('z', 'Fence'), on('t', 'Porch'), on('t', 'Shed')]), ['Porch', 'Shed']);
  assert.deepEqual(wherePlaces('q', [on('t', 'Porch')]), []);
});

test('a saved look can be deleted; a config look cannot; changed here, it can be restored', () => {
  assert.deepEqual(facts({ source: 'saved' }), { config: false, changed: false, fourth: 'delete' });
  assert.deepEqual(facts({ source: 'config' }), { config: true, changed: false, fourth: 'none' });
  assert.deepEqual(facts({ source: 'saved', shadows: true }), { config: true, changed: true, fourth: 'restore' });
});

test('an open row says why', () => {
  assert.equal(reasonLine({ source: 'saved' }, []), null);
  assert.equal(reasonLine({ source: 'saved' }, ['Porch', 'Shed']), 'It is on Porch and Shed now. Deleting it here leaves it on the house until you take it off.');
  assert.equal(reasonLine({ source: 'config' }, []), "It's a built-in look, so it can't be deleted here.");
  assert.equal(
    reasonLine({ source: 'saved', shadows: true }, ['Everything']),
    "It's a built-in look, so it can't be deleted here. Restore original brings back the built-in version. It is on Everything now. The house keeps what it is wearing.",
  );
  assert.match(reasonLine({ source: 'saved', shadows: true, original_changed: true }, []) ?? '', /built-in version has changed since/);
  assert.equal(reasonLine({ source: 'config', show: true }, []), "It's a built-in look, so it can't be deleted here. Its cues are edited at a desk.");
});

test('the dialogs and the counts', () => {
  assert.equal(deleteLine('Tide', [], true), 'It goes from Looks; Ctrl Z brings it back.');
  assert.equal(deleteLine('Tide', [], false), 'It goes from Looks.', 'a phone has no Undo (FX11): nothing says it does');
  assert.match(deleteLine('Tide', ['Porch'], true), /^Tide is on Porch now\. Deleting it here leaves it on the house/);
  assert.match(restoreLine(['Porch'], true), /keeps what it is wearing on Porch\. Ctrl Z brings the change back\.$/);
  assert.ok(!/Undo|Ctrl Z/.test(restoreLine(['Porch'], false)), 'a phone: nothing says it can be undone');
  assert.equal(countLine(31, 2), '31 looks · 2 on the house');
  assert.equal(countLine(1, 0), '1 look');
  assert.equal(starLabel('Tide', true), 'Favorite, on: Tide');
});

test('the rows are one Tab stop: the arrow keys, Home and End move it, and it stays at the ends', async () => {
  const { rove } = await import('./manage.ts');
  const ids = ['a', 'b', 'c'];
  assert.equal(rove(ids, 'a', 'ArrowDown'), 'b');
  assert.equal(rove(ids, 'c', 'ArrowDown'), 'c');
  assert.equal(rove(ids, 'b', 'ArrowUp'), 'a');
  assert.equal(rove(ids, 'a', 'ArrowUp'), 'a');
  assert.equal(rove(ids, 'b', 'End'), 'c');
  assert.equal(rove(ids, 'c', 'Home'), 'a');
  assert.equal(rove(ids, 'b', 'x'), 'b');
  assert.equal(rove(ids, 'gone', 'ArrowDown'), 'b', 'a row no longer listed counts as the first');
  assert.equal(rove(ids, null, 'ArrowDown'), 'b');
  assert.equal(rove([], 'a', 'ArrowDown'), null);
});
