// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The touch paths as Chrome orders their events (touchTraces.json, recorded
// from Chrome by kit.test.mjs): a vertical swipe and a slow start then up
// are the page's scroll, and report nothing; a sideways swipe and a slow
// start then sideways are the slider's drag, and report each value and
// the last at the lift. On a slow start, several pointermoves reach the
// grip before the first touchmove: only the browser's decision, read from
// that touchmove and what follows it, makes a drag. That the recording is
// still Chrome's order is the kit's browser case's (the trace's shape).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IDLE, rangeStep, type RangeEffect, type RangeEvent } from './rangeGesture.ts';

type Recorded = [string] | [string, string, number, number, number];
const fixture = JSON.parse(readFileSync(join(import.meta.dirname, 'touchTraces.json'), 'utf8')) as {
  chrome: string;
  traces: Record<string, { want: 'scroll' | 'drag'; events: Recorded[] }>;
};

/** asEvent is a recorded event as the grip hands it to the rule (touchend is not the rule's). */
function asEvent(r: Recorded): RangeEvent | null {
  if (r.length === 1) return r[0] === 'touchmove' ? { type: 'touchmove' } : null;
  const [type, pointer, id, button, x] = r;
  if (type === 'pointerdown') return { type: 'down', id, pointer, button, x, disabled: false };
  if (type === 'pointermove') return { type: 'move', id, pointer, x };
  if (type === 'pointerup') return { type: 'up', id, pointer, x };
  if (type === 'pointercancel') return { type: 'cancel', id, pointer };
  throw new Error(`a recorded ${type}`);
}

/** The slider under the finger: 50 where it landed, a value for every 2 px. */
const at = (x: number) => Math.max(0, Math.min(100, Math.round(50 + x / 2)));

test('the recording has every path, from one Chrome', () => {
  assert.match(fixture.chrome, /^\d+\./);
  assert.deepEqual(Object.keys(fixture.traces).sort(), ['horizontal', 'slow start, then sideways', 'slow start, then up', 'vertical']);
});

for (const [name, { want, events }] of Object.entries(fixture.traces)) {
  test(`${name}, as Chrome sends it: the ${want === 'scroll' ? 'page\'s scroll, and nothing reported' : 'slider\'s drag, each value reported and the last at the lift'}`, () => {
    let s = IDLE;
    const out: RangeEffect[] = [];
    for (const r of events) {
      const e = asEvent(r);
      if (!e) continue;
      const [next, effects] = rangeStep(s, e, at);
      s = next;
      out.push(...effects);
    }
    const changes = out.flatMap((f) => (f.do === 'change' ? [f.value] : []));
    const ends = out.flatMap((f) => (f.do === 'end' ? [f.value] : []));
    if (want === 'scroll') {
      assert.deepEqual(out, [], 'nothing at all: no focus, no capture, no report');
    } else {
      assert.ok(changes.length >= 2, `it dragged: ${changes}`);
      assert.deepEqual(ends, [changes.at(-1)], 'one end, the last value');
      assert.ok(out.some((f) => f.do === 'capture'), 'captured');
    }
    assert.deepEqual({ ...s, owner: null }, IDLE, 'nothing pending: no touch, no value, not dragging');
  });
}
