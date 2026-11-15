// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { changesOf, saidOf, SAID_WORDS as W } from './said.ts';

const spot = (key: string, name: string, at: number, row = 'Porch') => ({ key, name, at, row });
const a = spot('a', 'Owl flock', 65);
const b = spot('b', 'Moths', 10, 'Shed');

test('a change to the timeline made from the keyboard is said: the cue, its start, its row (FX4b, TB22)', () => {
  for (const [name, before, after, by, want] of [
    ['a cue moved by a key', [a, b], [{ ...a, at: 66 }, b], 'key', W.moved('Owl flock', '1:06', 'Porch')],
    ['moved to another row', [a, b], [{ ...a, row: 'Shed' }, b], 'key', W.moved('Owl flock', '1:05', 'Shed')],
    ['a tenth', [a], [{ ...a, at: 65.1 }], 'key', W.moved('Owl flock', '1:05.1', 'Porch')],
    ['a cue added', [a], [a, b], 'key', W.added('Moths', '0:10', 'Shed')],
    ['a cue taken out', [a, b], [a], 'key', W.removed('Moths', '0:10', 'Shed')],
    ['put back by Undo', [a], [a, b], 'undo', W.undone + W.added('Moths', '0:10', 'Shed')],
    ['moved back by Redo', [a], [{ ...a, at: 60 }], 'redo', W.redone + W.moved('Owl flock', '1:00', 'Porch')],
    ['two at once: the first, and how many more', [a, b], [], 'undo', W.undone + W.removed('Owl flock', '1:05', 'Porch') + W.more(1)],
    ['nothing changed: nothing said', [a, b], [a, b], 'key', ''],
  ] as const) assert.equal(saidOf(changesOf(before, after), by), want, name);
});

test('the words themselves: a cue taken out says where it was, its start and its row (FX4b review 1, S4)', () => {
  assert.equal(W.removed('Moths', '0:10', 'Shed'), 'Moths taken out, from 0:10 on Shed.');
});
