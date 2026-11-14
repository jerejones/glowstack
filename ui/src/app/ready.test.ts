// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { whyNotReady, type HouseFacts } from './ready.ts';

/** A document with a drawn house on it, as far as whyNotReady reads one. */
const doc = {
  fonts: { status: 'loaded' },
  getElementById: () => ({ childElementCount: 1 }),
  querySelectorAll: () => [],
  querySelector: (sel: string) => (sel === '[data-house="drawn"]' ? {} : null),
} as unknown as Document;

const stats = (s: Partial<{ renders: number; framesApplied: number; framesSame: number; pending: boolean; lost: boolean }>) => () => ({ renders: 1, framesApplied: 0, framesSame: 0, pending: false, lost: false, ...s });

test('every view on screen must have drawn, and none be lost (review 1, S4)', () => {
  const front: HouseFacts = { state: 'drawn', view: true, stats: stats({}) };
  assert.equal(whyNotReady(doc, [front, { state: 'drawn', view: true, stats: stats({}) }]), null, 'both drawn');
  assert.equal(whyNotReady(doc, [front, { state: 'drawn', view: true, stats: stats({ renders: 0 }) }]), 'a view is not drawn yet', 'the second not yet');
  assert.equal(whyNotReady(doc, [{ state: 'drawn', view: true, stats: stats({ lost: true }) }, front]), 'a view is not drawn yet', 'a lost context is not on screen');
  assert.equal(whyNotReady(doc, [front, { state: 'drawn', view: true, stats: stats({ pending: true }) }]), 'a view is not drawn yet');
});

test('a live house needs a frame of the server\'s; no house registered while one is drawn is not ready', () => {
  assert.equal(whyNotReady(doc, [{ state: 'drawn', view: false, stats: stats({}) }]), 'the house has no frame of the server\'s on screen');
  assert.equal(whyNotReady(doc, [{ state: 'drawn', view: false, stats: stats({ framesApplied: 1 }) }]), null);
  assert.equal(whyNotReady(doc, []), 'the house has no frame of the server\'s on screen');
});
