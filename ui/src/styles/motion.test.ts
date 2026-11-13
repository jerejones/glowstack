// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// collapseMs reads --dur-collapse as the page computes it now: what a
// card's collapse takes, and nothing at all under reduced motion, where
// the token is 0s (tokens.test.ts). The computed style is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collapseMs } from './motion.ts';

function computed(value: string, run: () => void) {
  const g = globalThis as unknown as Record<string, unknown>;
  const was = { getComputedStyle: g['getComputedStyle'], document: g['document'] };
  const root = {};
  g['document'] = { documentElement: root };
  g['getComputedStyle'] = (el: unknown) => {
    assert.equal(el, root, 'the root\'s style, where the tokens are');
    return { getPropertyValue: (name: string) => (name === '--dur-collapse' ? value : '') };
  };
  try {
    run();
  } finally {
    Object.assign(g, was);
  }
}

test('collapseMs is --dur-collapse as computed, in ms or s, and 0 under reduced motion', () => {
  computed(' 200ms', () => assert.equal(collapseMs(), 200));
  computed('0.6s', () => assert.equal(collapseMs(), 600));
  computed('0s', () => assert.equal(collapseMs(), 0));
  computed('', () => assert.equal(collapseMs(), 0, 'no token: no wait'));
});
