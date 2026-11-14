// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// FX2 review 2, B1: the facts a completed value is shown by (useSetting.ts's answersOf): it is ended by another
// hand's write of what it is, and by nothing else; a value that is this screen's own by no one's write, nor a gap.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Touch } from '../api/types.gen.ts';
import { answersOf } from './useSetting.ts';

test("a completed value is ended by another hand's write of what it is, and nothing else (B1)", () => {
  const listeners = new Set<(t: readonly Touch[], gap: boolean) => void>();
  const a = answersOf({ onTouched: (fn) => (listeners.add(fn), () => listeners.delete(fn)), me: () => 's1' });
  const say = (gap: boolean, ...t: Touch[]) => [...listeners].forEach((fn) => fn(t, gap));
  const wrote = (screen: string | undefined, ...things: string[]): Touch => ({ v: 1, by: { kind: screen ? 'screen' : 'api', label: 'x', ...(screen ? { screen } : {}) }, things });
  const ended: string[] = [];
  const offCue = a.onForeign([], () => ended.push('cue'));
  const offLook = a.onForeign(['look:busy-04/settings/brightness'], () => ended.push('look'));
  say(false, wrote(undefined, 'dimmer:shed'));
  assert.deepEqual(ended, [], "an unrelated dimmer's write ends neither (the review's cue schedule)");
  say(false, wrote('s1', 'look:busy-04/settings/brightness'));
  assert.deepEqual(ended, [], "this screen's own write ends nothing");
  say(false, wrote(undefined, 'look:busy-04/settings/brightness'));
  assert.deepEqual(ended, ['look'], "another hand's write of the look's brightness ends the look's, not the cue's");
  say(true);
  assert.deepEqual(ended, ['look', 'look'], "a gap ends a shared value's, never a private one's");
  offCue();
  offLook();
  assert.equal(listeners.size, 0);
});
