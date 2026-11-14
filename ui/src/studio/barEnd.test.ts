// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endAdapter, type EndCtx } from './barEnd.ts';
import { createHands } from '../kit/members.ts';
import { abandonWithin, createPresses, pressesWithin } from '../kit/press.ts';
import { handsOf, type PlaceSet } from './placeSet.ts';

// Four columns 60 px wide; the right handle of a bar on columns 0 and 2 (a gap at 1) rests at 2.
const ctx: EndCtx = {
  end: 'right',
  start: 2,
  stops: [0, 2, 3],
  colAt: (x) => (x < 0 || x >= 240 ? null : Math.floor(x / 60)),
  setAt: (at) => (at === 3 ? { targets: ['a', 'b'], except: [] } : at === 0 ? { targets: ['a'], except: [] } : null),
};
const down = { x: 150, y: 0, kind: 'mouse' as const, button: 0 };

test('down: a mouse main button, a touch or a pen is the handle\'s; another mouse button is not', () => {
  assert.equal(endAdapter.down({ ...down, button: 2 }, ctx), null);
  const [s, fx] = endAdapter.down(down, ctx)!;
  assert.deepEqual(s, { at: 2 });
  assert.deepEqual(fx.map((f) => f.do), ['capture', 'prevent', 'focus', 'view']);
  assert.ok(endAdapter.down({ ...down, kind: 'touch' }, ctx));
});

test('a drag out gives a step at each new rest and its end on release', () => {
  let [s] = endAdapter.down(down, ctx)!;
  let fx;
  [s, fx] = endAdapter.on(s, { type: 'move', x: 200, y: 0 }, ctx);
  assert.deepEqual(s, { at: 3 });
  assert.deepEqual(fx, [{ do: 'view', view: { at: 3, dragging: true } }, { do: 'give', value: { targets: ['a', 'b'], except: [] }, end: false }]);
  [s, fx] = endAdapter.on(s, { type: 'move', x: 230, y: 0 }, ctx);
  assert.deepEqual(fx, [], 'the same column: nothing');
  [, fx] = endAdapter.on(s, { type: 'up', x: 230, y: 0, inside: true }, ctx);
  assert.deepEqual(fx, [{ do: 'view', view: { at: 3, dragging: false } }, { do: 'give', value: { targets: ['a', 'b'], except: [] }, end: true }]);
});

test('pushed in onto the gap it goes on to the next place; out and back where it began gives no end', () => {
  let [s] = endAdapter.down(down, ctx)!;
  let fx;
  [s, fx] = endAdapter.on(s, { type: 'move', x: 90, y: 0 }, ctx); // over the gap: on to column 0
  assert.deepEqual(s, { at: 0 });
  [s] = endAdapter.on(s, { type: 'move', x: 150, y: 0 }, ctx); // back to where it began
  assert.deepEqual(s, { at: 2 });
  [, fx] = endAdapter.on(s, { type: 'up', x: 150, y: 0, inside: true }, ctx);
  assert.deepEqual(fx, [{ do: 'view', view: { at: 2, dragging: false } }], 'nothing given: nothing is sent');
});

test('off the columns, or a rest the set cannot say, is not taken', () => {
  const [s] = endAdapter.down(down, ctx)!;
  assert.deepEqual(endAdapter.on(s, { type: 'move', x: 900, y: 0 }, ctx), [s, []]);
  const cannot = { ...ctx, setAt: () => null };
  assert.deepEqual(endAdapter.on(s, { type: 'move', x: 200, y: 0 }, cannot), [s, []]);
});

// Another hand's place mid-drag (WP9 review 1, M1; decision 31's addendum for a list written whole, kit/members.ts):
// a handle's setting is the whole place made from the place it began on, so a place from the server these handles did
// not send ends the press at its source, and nothing of it is given after; the handles' own echo goes on.
test("another screen's place mid-drag ends the drag and gives nothing; the handles' own echo does not", () => {
  const doc = new EventTarget();
  const win = new EventTarget();
  const presses = createPresses({ doc, win });
  const handle = { id: 'handle' };
  const handles = { contains: (n: unknown) => n === handle };
  const fire = (type: string, x: number) => doc.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: 0 }));
  const drive = (place: PlaceSet, mine: PlaceSet | null, next: PlaceSet) => {
    const hands = createHands(handsOf(place));
    const views: unknown[] = [];
    const ends: string[] = [];
    fire('pointerdown', 150);
    assert.ok(presses.claim(1, {}, () => true, { adapter: endAdapter, ctx, el: handle as unknown as Element, view: (v) => views.push(v), ended: (how) => ends.push(how) }));
    fire('pointermove', 200); // out onto column 3
    if (mine) {
      // What this interaction sent (a key's step on the same handles): proposed, and a command carrying it left
      // (K2c, M3: only what left is its own; onFired tells useWholeList as it does).
      hands.sent(handsOf(mine));
      hands.fired(handsOf(mine), new Promise(() => {}));
    }
    // The row's place from the server: another hand's, while the drag is live, ends every interaction on the handles
    // (useWholeList's rule).
    const live = pressesWithin(handles);
    if (hands.arrive(handsOf(next), live) === 'other' && live) abandonWithin(handles);
    fire('pointerup', 200);
    return { views, ends };
  };
  const was: PlaceSet = { targets: ['a'], except: [] };
  const other = drive(was, null, { targets: ['a', 'c'], except: [] });
  assert.deepEqual(other.ends, ['abandon'], 'ended at its source: never released, so its end is never given');
  assert.deepEqual(other.views, [{ at: 2, dragging: true }, { at: 3, dragging: true }], 'drawn to where it went, and no further');
  // The handles' own place, echoed in the server's order: theirs, and the drag goes on to its release.
  const own = drive(was, { targets: ['a', 'b'], except: [] }, { targets: ['b', 'a'], except: [] });
  assert.deepEqual(own.ends, ['release']);
  assert.deepEqual(own.views.at(-1), { at: 3, dragging: false });
  presses.stop();
});
