// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { linkMeets } from './seedRule.ts';
import { seedAskWords } from './tryWords.ts';

const on = (id: string) => ({ targets: [{ id, name: id, listed: true }], except: [], name: id, spans: [], lights: 0 });
const item = (look: string, place: string, more: object = {}) => ({ look, pattern: 'bands', place: on(place), settings: {}, lifetime: null, ...more }) as never;

test('a link to try a look with a try-on open: met, wins when nothing would be lost, else asks (FX1, D3)', () => {
  const rows: [string, unknown[], { look?: string; on?: string }, string][] = [
    ['the same look on the same place', [item('crawl', 'everything')], { look: 'crawl', on: 'everything' }, 'met'],
    ['no place asked: met where it is', [item('crawl', 'porch')], { look: 'crawl' }, 'met'],
    ['an untouched copy of the look, another place: the link wins', [item('crawl', 'everything')], { look: 'crawl', on: 'porch' }, 'wins'],
    ['a setting of its own is work waiting', [item('crawl', 'everything', { settings: { brightness: 0.5 } })], { look: 'crawl', on: 'porch' }, 'ask'],
    ['a time of its own is work waiting', [item('crawl', 'everything', { lifetime: { for: '10m' } })], { look: 'crawl', on: 'porch' }, 'ask'],
    ['another look tried on is never replaced', [item('dusk', 'everything')], { look: 'crawl', on: 'porch' }, 'ask'],
    ['two sentences are never replaced', [item('crawl', 'everything'), item('dusk', 'porch')], { look: 'crawl', on: 'porch' }, 'ask'],
    ['a change to a look on the house is never replaced', [item('crawl', 'everything', { edit: '4' })], { look: 'crawl', on: 'porch' }, 'ask'],
  ];
  for (const [name, items, link, want] of rows) assert.equal(linkMeets(items as never, link), want, name);
});

test('FX7 review 1, M3: a link to a set made at a desk is met by the same set, and is no single place', () => {
  const set = (t: string[], e: string[] = []) => ({ look: 'crawl', pattern: 'bands', place: { targets: t.map((id) => ({ id, name: id, listed: true })), except: e.map((id) => ({ id, name: id, listed: true })), name: '', spans: [], lights: 0 }, settings: {}, lifetime: null }) as never;
  assert.equal(linkMeets([set(['porch', 'shed-door'])], { look: 'crawl', on: 'shed-door,porch' }), 'met', 'the same places in another order');
  assert.equal(linkMeets([set(['porch'], ['run:step-2'])], { look: 'crawl', on: 'porch,!run:step-2' }), 'met', 'its exception too');
  assert.equal(linkMeets([set(['porch'])], { look: 'crawl', on: 'porch,!run:step-2' }), 'wins', 'the exception is part of the place: an untouched copy elsewhere');
  assert.equal(linkMeets([set(['porch', 'shed-door'])], { look: 'crawl', on: 'porch' }), 'wins');
});

test('what the screen says while the link waits names what it asks for and what is shown', () => {
  assert.deepEqual(seedAskWords('Meadow crawl', 'Porch', ['Tide breath']), {
    line: 'This link asks for Meadow crawl on Porch. You are trying on Tide breath, shown below.',
    add: 'Try Meadow crawl with it',
    keep: 'Keep it as it is',
  });
  assert.equal(seedAskWords('Meadow crawl', null, ['Tide breath', 'Ember']).keep, 'Keep them as they are');
});
