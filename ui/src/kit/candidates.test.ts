// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The table of endings at the stage "down, nothing recognized yet"
// (decision 27's addendum; WP8 review 3, M1; WP7 review 4): a pointer is
// the guard's from its pointerdown, so whatever ends it before the adapter
// has recognized anything (a range's undecided touch, a drag in its slack
// or before the browser decided, a swipe not yet 12 px left) ends the
// candidate. Each adapter is run by its own rule (rangeEvent, dragEvent,
// createSwipeTouch) on the probe page the swipe's tests use
// (pointerProbe.ts), with its control's guard. Rows: the ending (blur, a
// system cancel, the control inert, the control gone), then the same
// pointer's move past any threshold and its lift report nothing; a fresh
// pointerdown afterwards works. Then the pointer's identity: a second
// pointer neither ends nor completes the first's gesture, and a second
// pointer's down while the first is held is no gesture.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probePage, type ProbeControl, type ProbePage } from './pointerProbe.ts';
import { IDLE, rangeEvent, type RangeEvent, type RangeState } from './rangeGesture.ts';
import { dragEvent, FREE, type Drag, type PointerEv } from './arbiter.ts';
import { createGesture } from './gesture.ts';
import { createSwipeTouch } from '../phone/swipe.ts';

/** An adapter on the probe page: what it reported through its guard (or, for an abandonment, at all). */
interface Adapter {
  got: string[];
  down(id: number, x: number): void;
  /** Moves pointer id to x, past every threshold (a touch's first touchmove included). */
  move(id: number, x: number): void;
  up(id: number, x: number): void;
  cancel(id: number): void;
  /** The control becomes inert (the link lost, disabled), and able again. */
  inert(): void;
  /** The control is gone; one in its place starts with nothing (its pointer's later events reach the new one). */
  unmount(): void;
}

type Make = (page: ProbePage) => Adapter;

/** The range (Slider, BrightnessStrip): touch. A tap and a declined drag each report a change and an end. */
const range: Make = (page) => {
  let c: ProbeControl = page.control();
  let s: RangeState = IDLE;
  const got: string[] = [];
  const feed = (e: RangeEvent) => {
    const [next, effects] = rangeEvent(s, e, c.holds, (x) => x);
    s = next;
    for (const f of effects) {
      if (f.do === 'change') c.report(() => got.push(`change ${f.value}`))();
      else if (f.do === 'end') c.report(() => got.push(`end ${f.value}`))();
      else if (f.do === 'cancel') got.push('cancel');
    }
  };
  return {
    got,
    down: (id, x) => page.down(c, id, () => feed({ type: 'down', id, pointer: 'touch', button: 0, x, disabled: false })),
    move: (id, x) =>
      page.move(id, () => {
        feed({ type: 'touchmove' });
        feed({ type: 'move', id, pointer: 'touch', x });
      }),
    up: (id, x) => page.up(c, id, () => feed({ type: 'up', id, pointer: 'touch', x })),
    cancel: (id) => page.cancel(c, id, () => feed({ type: 'cancel', id, pointer: 'touch' })),
    inert() {
      c.inert(true);
      c.inert(false);
    },
    unmount() {
      c = page.control();
      s = IDLE;
    },
  };
};

/** The pointer drag (Wheel, Dial, Bands): touch. A tap reports a tap; a drag its start, moves and end. */
const drag: Make = (page) => {
  let c: ProbeControl = page.control();
  let d: Drag = FREE;
  const got: string[] = [];
  const feed = (e: PointerEv) => {
    const [next, actions] = dragEvent(d, e, c.holds);
    d = next;
    for (const a of actions) {
      if (a === 'cancel') got.push('cancel');
      else c.report(() => got.push(a))();
    }
  };
  return {
    got,
    down: (id) => page.down(c, id, () => feed({ type: 'down', id, kind: 'touch', button: 0, disabled: false })),
    move: (id) =>
      page.move(id, () => {
        feed({ type: 'touchmove' });
        feed({ type: 'move', id, far: true });
      }),
    up: (id) => page.up(c, id, () => feed({ type: 'up', id })),
    cancel: (id) => page.cancel(c, id, () => feed({ type: 'cancel', id })),
    inert() {
      c.inert(true);
      c.inert(false);
    },
    unmount() {
      c = page.control();
      d = FREE;
    },
  };
};

/** The card's swipe (Tonight): a lift 40% of 360 px left of where it went down takes the look off ('away'). */
const swipe: Make = (page) => {
  let c: ProbeControl = page.control();
  const got: string[] = [];
  const make = () => {
    const owner = createGesture<boolean>(() => ({
      release: true,
      send: (v, p) => {
        if (p === 'cancel') {
          got.push('cancel');
          t.drop();
        } else if (p && v) c.report(() => got.push('away'))();
      },
    }));
    page.doc.addEventListener('pointerdown', (e) => owner.down((e as Event & { pointerId: number }).pointerId), true);
    const t = createSwipeTouch(owner, () => {}, (id) => c.holds(id));
    return t;
  };
  let t = make();
  return {
    got,
    down: (id, x) => page.down(c, id, () => t.down({ id, x, y: 300, mouse: false, owned: false, inert: false })),
    move: (id, x) => page.move(id, () => t.move(id, x, 300)),
    up: (id, x) => page.up(c, id, () => t.lift(id, x, 360)),
    cancel: (id) => page.cancel(c, id, () => t.cancel(id)),
    inert() {
      c.inert(true);
      c.inert(false);
    },
    unmount() {
      c = page.control();
      t = make();
    },
  };
};

const ADAPTERS: [string, Make][] = [['range', range], ['pointer drag', drag], ['swipe', swipe]];
/** What a report is: anything but an abandonment. */
const reports = (got: string[]) => got.filter((g) => g !== 'cancel');

const ENDINGS: [string, (p: ProbePage, a: Adapter) => void][] = [
  ['the window blurs', (p) => p.blur()],
  ['the system cancels it', (_p, a) => a.cancel(1)],
  ['the control goes inert, and comes back', (_p, a) => a.inert()],
  ['the control is gone', (_p, a) => a.unmount()],
];

for (const [name, make] of ADAPTERS) {
  for (const [ending, end] of ENDINGS) {
    test(`${name}: down, nothing recognized yet, then ${ending}: its move past the threshold and its lift report nothing; a fresh down works`, () => {
      const page = probePage();
      const a = make(page);
      a.down(1, 300);
      end(page, a);
      for (const x of [280, 200, 100, 40]) a.move(1, x);
      a.up(1, 40);
      assert.deepEqual(reports(a.got), [], `nothing reported: ${a.got.join(', ')}`);
      // A new pointer is a new gesture.
      a.down(2, 300);
      for (const x of [280, 200, 100, 40]) a.move(2, x);
      a.up(2, 40);
      assert.ok(reports(a.got).length > 0, 'a fresh down reports');
    });
  }

  test(`${name}: a second pointer neither ends nor completes the first's gesture, and its down is no gesture`, () => {
    const page = probePage();
    const a = make(page);
    a.down(1, 300);
    for (const x of [280, 200]) a.move(1, x);
    const before = reports(a.got).length;
    a.down(2, 300);
    a.move(2, 100);
    a.up(2, 100);
    assert.equal(reports(a.got).length, before, `the second pointer reported nothing: ${a.got.join(', ')}`);
    assert.ok(!a.got.includes('cancel'), 'and abandoned nothing of the first');
    for (const x of [100, 40]) a.move(1, x);
    a.up(1, 40);
    assert.ok(reports(a.got).length > before, 'the first completes');
  });
}
