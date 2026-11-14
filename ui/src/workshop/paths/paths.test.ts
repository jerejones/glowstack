// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { House, Library, Site, Travel } from '../../api/types.gen.ts';
import { changedOnAnother, checkName, chosenOf, deleteQuestion, listed, moves, nextName, orphans, reach, reachOfView, restoreQuestion, rowLines, saveQuestion, source, usesOf } from './paths.ts';

const HOUSE = { looks: [
  { id: '7', name: 'Hearth glow', look: 'hearth', pattern: 'drift', travels: ['sweep'] },
  { id: '8', name: 'Evening', look: '', pattern: 'evening-show', travels: ['sweep', 'ring'] },
  { id: '9', name: 'Solid', look: '', pattern: 'solid', travels: [] },
] } as unknown as House;
const LIBRARY = { looks: [
  { id: 'hearth', name: 'Hearth glow', show: false, travels: ['sweep'] },
  { id: 'comet', name: 'Ember trail', show: false, travels: ['sweep'] },
  { id: 'nights', name: 'Nights', show: true, travels: ['ring'] },
] } as unknown as Library;
const SHOWS = new Set(['evening-show']);

test('Used by: the looks on the house first ("on the house now"), then the library\'s, each once; a show said as one', () => {
  assert.deepEqual(usesOf('sweep', HOUSE, LIBRARY, SHOWS).map((u) => [u.name, u.show, u.on]), [['Hearth glow', false, true], ['Evening', true, true], ['Ember trail', false, false]]);
  assert.deepEqual(usesOf('ring', HOUSE, LIBRARY, SHOWS).map((u) => u.name), ['Evening', 'Nights']);
  assert.deepEqual(usesOf('none', HOUSE, LIBRARY, SHOWS), []);
});

test('Save asks first when a look uses the path, names every look, and is warm only when one is on the house (W6b)', () => {
  assert.equal(saveQuestion('radial', []), null, 'no look uses it: Save saves');
  const gray = saveQuestion('radial', [{ id: 'l:x', name: 'Night sky', show: true, on: false }])!;
  assert.deepEqual([gray.title, gray.warm, gray.yes], ['Save the new middle?', false, 'Save, and change Night sky']);
  assert.equal(gray.text, 'Night sky (a show) travels along this path, and will use the new middle from then on. It is not on the house now, so no light changes.');
  const warm = saveQuestion('flow', usesOf('sweep', HOUSE, LIBRARY, SHOWS))!;
  assert.deepEqual([warm.title, warm.warm, warm.yes], ['Save the new start?', true, 'Save, and change the house']);
  assert.equal(warm.text, 'Hearth glow, Evening (a show) and Ember trail travel along this path, and will use the new start from then on. Hearth glow and Evening are on the house now, and will change at once.');
  const all = saveQuestion('flow', usesOf('sweep', HOUSE, { looks: [] } as unknown as Library, SHOWS))!;
  assert.match(all.text, /All of them are on the house now, and will change at once\.$/, 'every look on the house: said once, not named twice');
  const three = saveQuestion('axis', [1, 2, 3].map((i) => ({ id: `l:${i}`, name: `L${i}`, show: false, on: false })))!;
  assert.equal(three.yes, 'Save, and change these 3 looks');
});

test('Delete and Restore original ask the same way; Delete says the looks then travel each strip by itself', () => {
  const uses = usesOf('sweep', HOUSE, LIBRARY, SHOWS);
  const d = deleteQuestion(uses)!;
  assert.match(d.text, /They will travel each strip by itself\./);
  assert.deepEqual([d.warm, d.yes], [true, 'Delete, and change the house']);
  assert.equal(deleteQuestion([]), null);
  assert.equal(restoreQuestion(uses)!.yes, 'Restore, and change the house');
});

test('names, the order and where a path comes from', () => {
  const travels = [{ id: 'a', name: 'Yard drift' }, { id: 'b', name: 'Yard drift 2' }] as Travel[];
  assert.equal(nextName('Yard drift', travels.map((t) => t.name)), 'Yard drift 3');
  assert.equal(nextName('Shed', []), 'Shed 2');
  assert.equal(checkName('yard DRIFT', 'b', travels), 'Another path is called Yard drift.');
  assert.equal(checkName('Yard Drift', 'a', travels), null, 'its own name in other capitals');
  assert.equal(checkName('  ', 'a', travels), 'A name needs at least one character.');
  assert.equal(checkName('x'.repeat(41), 'a', travels), 'A name is at most 40 characters.');
  assert.deepEqual(moves(['a', 'b', 'c'], 'a'), { up: null, down: 'c' });
  assert.deepEqual(moves(['a', 'b', 'c'], 'b'), { up: 'a', down: '' }, 'down from the next to last: last');
  assert.deepEqual(moves(['a', 'b', 'c'], 'c'), { up: 'b', down: null });
  assert.equal(source({ source: 'config', changed_here: true }), 'The config files, changed here');
  assert.equal(source({ source: 'saved' }), 'Made here');
  assert.ok(changedOnAnother({ base: 'v1' }, { version: 'v2' }) && !changedOnAnother({ base: 'v2' }, { version: 'v2' }) && !changedOnAnother(undefined, { version: 'v2' }));
});

test('the list: only paths, in the owner\'s order; a row says how it travels, its length or lap, and how many looks use it', () => {
  const site = { travels: [
    { id: 'each-strip', name: 'Each strip', kind: 'local', path: false, handle: { kind: 'none' } },
    { id: 'r', name: 'Ring', kind: 'route', path: true, handle: { kind: 'route', lap: 26, closed: true } },
    { id: 'w', name: 'Wiring order', kind: 'index', path: false, handle: { kind: 'none' } },
    { id: 'f', name: 'Fence', kind: 'flow', path: true, handle: { kind: 'path', far: { light: 3, distance: 52.3 } } },
  ] } as unknown as Site;
  assert.deepEqual(listed(site).map((t) => t.id), ['r', 'f']);
  assert.deepEqual(rowLines(listed(site)[0]!, 3), ['Along a drawn route', '85.3 ft lap · in 3 looks']);
  assert.deepEqual(rowLines(listed(site)[1]!, 1), ['Along the roofline', '171.6 ft · in 1 look']);
  assert.equal(reach({ kind: 'axis', handle: { near: { distance: 0.8 }, far: { distance: 7.7 } } } as unknown as Travel), '22.6 ft across');
});

test('the chosen path: the one the address names; the first only when it names none; one it names that is not saved is gone, not another (review 1, M4)', () => {
  const a = { id: 'a', name: 'Ash' } as Travel;
  const b = { id: 'b', name: 'Birch' } as Travel;
  assert.deepEqual(chosenOf([a, b], 'b'), { travel: b });
  assert.deepEqual(chosenOf([a, b], undefined), { travel: a });
  assert.deepEqual(chosenOf([a, b], ''), { travel: a });
  assert.deepEqual(chosenOf([], undefined), null);
  assert.deepEqual(chosenOf([b], 'a'), { gone: 'a' }, 'deleted on another screen: no other path stands in under its address');
  assert.deepEqual(chosenOf([], 'a'), { gone: 'a' });
  const site = { travels: [b] } as unknown as Site;
  assert.deepEqual(orphans([{ travel: 'a' }, { travel: 'b' }, { travel: 'c' }], site).map((d) => d.travel), ['a', 'c'], 'the moves of paths no longer saved, in the order moved');
});

test("a moved path's figures are read from its view, not its saved handle (review 1, S6)", () => {
  const far = { strip: 0, light: 0, distance: 7, at: { x: 0, y: 0, z: 0 } };
  assert.equal(reachOfView({ kind: 'radial', laps: false, lap: 0, near: null, far }), reach({ kind: 'radial', handle: { kind: 'pin', forward: '', backward: '', far } } as Pick<Travel, 'kind' | 'handle'>));
  assert.match(reachOfView({ kind: 'route', laps: true, lap: 11, near: null, far: null })!, / lap$/);
  assert.equal(reachOfView({ kind: 'axis', laps: false, lap: 0, near: null, far }), null, 'across needs both ends');
});
