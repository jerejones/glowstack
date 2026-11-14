// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Setting, Travel } from '../api/types.gen.ts';
import { sections } from '../kit/settings.ts';
import { mainSettings, moreWords, settleCommand, shownOnAdjust, stayWords, travelTiles } from './adjust.ts';

const s = (name: string, type: string): Setting => ({ name, type }) as Setting;
const COMMON = ['mapping', 'reverse', 'offset', 'brightness', 'opacity', 'blend', 'white', 'smooth', 'fade_in', 'fade_out'].map((n) =>
  s(n, n === 'mapping' ? 'mapping' : n === 'reverse' || n === 'smooth' ? 'bool' : n === 'white' ? 'enum' : n === 'offset' ? 'length' : n.startsWith('fade') ? 'duration' : 'fraction'),
);
const CHASE = [s('speed', 'speed'), s('colors', 'colors'), s('spacing', 'length'), s('tail', 'length'), s('overlay', 'bool')];

test('Adjust shows at most three main settings, never one it has its own control for', () => {
  assert.deepEqual(mainSettings(['speed', 'colors', 'spacing'], [...CHASE, ...COMMON]), ['speed', 'colors', 'spacing']);
  assert.deepEqual(mainSettings(['brightness', 'speed', 'nothing', 'speed', 'colors', 'spacing', 'tail'], [...CHASE, ...COMMON]), ['speed', 'colors', 'spacing']);
  assert.deepEqual(mainSettings(null, CHASE), []);
});

test('More settings leaves out what Adjust shows, and is named by what it holds', () => {
  const schema = [...CHASE, ...COMMON];
  const ex = shownOnAdjust(['speed', 'colors'], schema);
  const secs = sections('Lighthouse sweep', CHASE, COMMON, ex);
  const keys = secs.flatMap((x) => x.rows.flatMap((r) => r.covers));
  for (const k of ['speed', 'colors', 'brightness', 'mapping', 'blend', 'opacity']) assert.ok(!keys.includes(k), k);
  for (const k of ['spacing', 'tail', 'overlay', 'reverse', 'fade_in']) assert.ok(keys.includes(k), k);
  // Every setting has exactly one control between the two screens.
  const all = [...keys, ...ex].filter((k) => schema.some((x) => x.name === k)).sort();
  assert.deepEqual(all, schema.map((x) => x.name).sort());
  const labels = secs.flatMap((x) => x.rows.map((r) => r.label));
  assert.equal(moreWords(secs), `${labels[0]}, ${labels[1]?.toLowerCase()}, ${labels[2]?.toLowerCase()}`);
  assert.equal(moreWords([]), null);
});

// Only what travelTiles reads; the travels engine's other fields do not decide a tile.
const T = (id: string, kind: Travel['kind']): Travel => ({ id, name: id, kind }) as Travel;

test('the six travels: the look\'s own, else the house\'s default, else the first of the kind; none when the house has none', () => {
  const travels = [T('yard-sweep', 'flow'), T('fence-run', 'flow'), T('each-strip', 'local'), T('west-to-east', 'axis'), T('flat-plan', 'plan'), T('from-the-tower', 'radial')];
  const tiles = travelTiles(travels, 'fence-run', 'yard-sweep');
  assert.deepEqual(tiles.map((t) => [t.word, t.travel?.id ?? null]), [
    ['Roofline', 'fence-run'],
    ['Sweep', 'west-to-east'],
    ['Ripple', 'from-the-tower'],
    ['Around', null],
    ['Route', null],
    ['Each strip', 'each-strip'],
  ]);
  assert.equal(travelTiles(travels, 'each-strip', 'yard-sweep')[0]?.travel?.id, 'yard-sweep');
});

test('Stays on says how long is left, or until taken off', () => {
  const clock = () => '11:30 pm';
  assert.equal(stayWords(null, 0, clock), 'Until I take it off');
  assert.equal(stayWords(new Date(9 * 60000).toISOString(), 0, clock), '9 min left');
  assert.equal(stayWords(new Date(20 * 3600000).toISOString(), 0, clock), 'Ends at 11:30 pm');
});

test('Put mine back and Keep theirs name the conflict shown at the press (decision 19; review 1, R2)', () => {
  assert.deepEqual(settleCommand('7', 'mine', { version: 's3.abc' }), { look: '7', keep: 'mine', expect: 's3.abc' });
  assert.deepEqual(settleCommand('7', 'theirs', { version: 's4.def' }), { look: '7', keep: 'theirs', expect: 's4.def' });
});
