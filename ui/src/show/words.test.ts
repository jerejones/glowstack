// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { SHOW_WORDS as W } from './words.ts';

test('the line over changes not saved says first that they are not saved, then what Throw away returns to (FX4b, TB13)', () => {
  for (const [name, said, starts, then] of [
    ['a saved show with changes here', W.savedAs('Lamp parade'), /^These changes are not saved\./, /Lamp parade back as it was saved\.$/],
    ['a long name', W.savedAs('The lanterns along the far orchard fence'), /^These changes are not saved\./, /The lanterns along the far orchard fence back as it was saved\.$/],
  ] as const) {
    assert.match(said, starts, `${name}: what is so, first`);
    assert.match(said, then, `${name}: then what Throw away returns to`);
    assert.ok(!/^Saved as/.test(said), `${name}: never led by "Saved as"`);
  }
});
