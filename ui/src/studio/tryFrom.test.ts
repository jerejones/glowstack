// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backTo, kept, NO_ORIGIN, restored, seen, settled, sightOf, type Mark, type Origin } from './tryFrom.ts';

const look = (item: string, more: { gone?: boolean; edit?: string; bar?: boolean } = {}) => ({ item, ...more });
const sight = (...looks: ReturnType<typeof look>[]) => sightOf(looks, true);
const shows: Mark = { from: 'shows' };
const all: Mark = { from: null };

test('FX2c reviews 1 and 2: a group takes its origin from the start that made it, keeps it while it is that group, and loses it as it goes', () => {
  const begun = seen({ ...NO_ORIGIN, mark: shows }, sight(look('t1')));
  assert.deepEqual(begun, { from: 'shows', items: ['t1'], mark: undefined });
  // A look added, an edit made: the same group while any item it was seen with is still there.
  const added = seen(begun, sight(look('t1'), look('t2')));
  assert.equal(added.from, 'shows');
  assert.equal(seen(added, sight(look('t2'), look('t3', { edit: 'warm' }))).from, 'shows');
  // Not yet known (a link lost and coming back) changes nothing.
  assert.equal(seen(begun, undefined), begun);
  // Put on or discarded: it goes with it.
  const gone = seen(begun, sight());
  assert.deepEqual(gone, NO_ORIGIN);
  // The next one, begun from All: none, though the last was the shows (All after Shows).
  assert.equal(seen({ ...gone, mark: all }, sight(look('t4'))).from, null);
  // One begun with no start's mark (another tab's, a first change on the house): none.
  assert.equal(seen(gone, sight(look('t5'))).from, null);
});

test('FX2c review 2, R2-M2: a group this screen did not see begin is not its origin\'s, however it comes to be seen', () => {
  const begun = seen({ ...NO_ORIGIN, mark: shows }, sight(look('t3')));
  // Replaced elsewhere while this screen was away: the state it returns to has another group, never the empty one between.
  assert.deepEqual(seen(begun, sight(look('t4'))), { from: null, items: ['t4'], mark: undefined });
  // The tab's kept origin, read back: kept for its own group, dropped for another.
  const back = restored(kept(begun));
  assert.equal(seen(back, sight(look('t3'))).from, 'shows', 'a reload of the same group');
  assert.equal(seen(back, sight(look('t4'))).from, null, 'a reload that finds another group');
  assert.deepEqual(seen(back, sight()), NO_ORIGIN, 'a reload that finds none');
  // What the tab keeps is only what this screen wrote.
  assert.equal(kept(gone()), null);
  assert.deepEqual(restored('shows'), NO_ORIGIN);
  assert.deepEqual(restored('{"from":"shows","items":[]}'), NO_ORIGIN);
  assert.deepEqual(restored(null), NO_ORIGIN);
  function gone(): Origin {
    return seen(begun, sight());
  }
});

test('FX2c review 2, R2-M1: a mark is its request\'s; only its own refusal drops it, and a group it did not make retires it', () => {
  const marked: Origin = { ...NO_ORIGIN, mark: shows };
  assert.equal(settled(marked, { from: 'shows' }, 'refused'), marked, 'another request\'s refusal');
  assert.equal(settled(marked, shows, 'unconfirmed'), marked, 'an answer that says nothing for sure');
  assert.equal(settled(marked, shows, 'done'), marked);
  assert.equal(settled(marked, shows, 'refused').mark, undefined);
  assert.equal(settled(marked, shows, 'restarted').mark, undefined);
  // Nothing waiting yet keeps the mark: its group may still come.
  assert.equal(seen(marked, sight()).mark, shows);
  // A group of the command bar's, or of an edit of a look on the house: not this start's. From nowhere, and the mark
  // retired, so it labels no later group either.
  for (const other of [look('b', { bar: true }), look('t9', { edit: 'warm' })]) {
    const o = seen(marked, sight(other));
    assert.deepEqual([o.from, o.mark], [null, undefined]);
    assert.equal(seen(seen(o, sight()), sight(look('t10'))).from, null);
  }
});

test('FX2c, TB10: Discard and Escape go back to Looks on the shows, keeping a chosen place; otherwise as before', () => {
  assert.equal(backTo('shows', ['try'], null), 'looks?only=shows');
  assert.equal(backTo('shows', ['try', 'time'], null), 'looks?only=shows');
  assert.equal(backTo('shows', ['looks'], 'porch'), 'looks?for=porch&only=shows');
  assert.equal(backTo(null, ['try'], null), '');
  assert.equal(backTo(null, ['try', 'time'], null), null);
  assert.equal(backTo(null, ['looks'], 'porch'), null);
});
