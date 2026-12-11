// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { actAdapter, actTimes, cueAdapter, cueTimes, MIN_LEN, momentAt, nudge, placeAt, scrubAdapter, type CueCtx, type CueDragState } from './drags.ts';
import type { Effect } from '../kit/pointer.ts';

const cue = { at: 10, for: 20, fade_in: 2, fade_out: 3 };

test('cueTimes: each edge, by its rule', () => {
  for (const [edge, dt, want] of [
    ['move', 5, { at: 15, for: 20, fade_in: 2, fade_out: 3 }],
    ['move', -50, { at: 0, for: 20, fade_in: 2, fade_out: 3 }], // not before 0
    ['move', 500, { at: 100, for: 20, fade_in: 2, fade_out: 3 }], // its end stays inside the span (120)
    ['start', 4, { at: 14, for: 16, fade_in: 2, fade_out: 3 }], // the end stays where it was
    ['start', 30, { at: 29.5, for: 0.5, fade_in: 0.5, fade_out: 0 }], // MIN_LEN kept; the fades shrink to fit, the fade out first
    ['end', 5, { at: 10, for: 25, fade_in: 2, fade_out: 3 }],
    ['end', -40, { at: 10, for: MIN_LEN, fade_in: 0.5, fade_out: 0 }],
    ['end', 500, { at: 10, for: 110, fade_in: 2, fade_out: 3 }], // not past the span
    ['fadeIn', 4, { at: 10, for: 20, fade_in: 6, fade_out: 3 }],
    ['fadeIn', -9, { at: 10, for: 20, fade_in: 0, fade_out: 3 }],
    ['fadeIn', 40, { at: 10, for: 20, fade_in: 17, fade_out: 3 }], // the two fades fit the cue
    ['fadeOut', -4, { at: 10, for: 20, fade_in: 2, fade_out: 7 }], // the right slope dragged left: a longer fade out
    ['fadeOut', 9, { at: 10, for: 20, fade_in: 2, fade_out: 0 }],
  ] as const) {
    assert.deepEqual(cueTimes(cue, 30, edge, dt, 120), want, `${edge} ${dt}`);
  }
  // Times in tenths: a drag of 1.234 s moves 1.2 s.
  assert.deepEqual(cueTimes(cue, 30, 'move', 1.234, 120).at, 11.2);
  // A cue that runs to the end keeps doing so: a move or a new start moves its start only.
  const open = { at: 10, for: 0, fade_in: 0, fade_out: 0 };
  assert.deepEqual(cueTimes(open, 120, 'move', 5, 120), { at: 15, for: 0, fade_in: 0, fade_out: 0 });
  assert.deepEqual(cueTimes(open, 120, 'start', 5, 120), { at: 15, for: 0, fade_in: 0, fade_out: 0 });
  // Its end dragged gives it a length.
  assert.deepEqual(cueTimes(open, 120, 'end', -20, 120), { at: 10, for: 90, fade_in: 0, fade_out: 0 });
  // A drag back to where it began gives what it began with.
  assert.deepEqual(cueTimes(cue, 30, 'move', 0, 120), cue);
});

test('actTimes: move, start, end', () => {
  const a = { at: 40, for: 40 };
  assert.deepEqual(actTimes(a, 80, 'move', 10, 120), { at: 50, for: 40 });
  assert.deepEqual(actTimes(a, 80, 'move', 100, 120), { at: 80, for: 40 }, 'its end stays inside the span');
  assert.deepEqual(actTimes(a, 80, 'start', -10, 120), { at: 30, for: 50 });
  assert.deepEqual(actTimes(a, 80, 'start', 60, 120), { at: 79.5, for: 0.5 });
  assert.deepEqual(actTimes(a, 80, 'end', 15, 120), { at: 40, for: 55 });
  assert.deepEqual(actTimes({ at: 40, for: 0 }, 80, 'end', 5, 120), { at: 40, for: 45 }, 'an act that ran to the next gets a length');
});

/** run feeds an adapter a pointer's events and lists what it gave. */
function run<S, C>(a: { down: (d: never, c: C) => [S, Effect[]] | null; on: (s: S, e: never, c: C) => [S, Effect[]] }, ctx: C, down: { x: number; y?: number; kind?: string; button?: number }, events: { type: 'move' | 'up' | 'touchmove'; x?: number; y?: number }[]) {
  const started = a.down({ x: down.x, y: down.y ?? 0, kind: down.kind ?? 'mouse', button: down.button ?? 0 } as never, ctx);
  if (!started) return null;
  let [s, fx] = started;
  const out: Effect[] = [...fx];
  for (const e of events) {
    [s, fx] = a.on(s, { y: 0, ...e, inside: true } as never, ctx);
    out.push(...fx);
  }
  return out.filter((f) => f.do === 'give');
}

test('cueAdapter: nothing within the slack (a click chooses and changes nothing); steps, then the release as the end', () => {
  // One row (y 0 to 99), so the move keeps the cue's place.
  const ctx: CueCtx = { edge: 'move', from: cue, end: 30, limit: 120, pps: 10, place: 'loft', row: 'shed', rowAt: () => ({ id: 'shed', place: 'shed' }) };
  assert.deepEqual(run(cueAdapter, ctx, { x: 100 }, [{ type: 'move', x: 102 }, { type: 'up', x: 103 }]), [], 'a click');
  assert.deepEqual(run(cueAdapter, ctx, { x: 100 }, [{ type: 'move', x: 110 }, { type: 'move', x: 150 }, { type: 'up', x: 150 }]), [
    { do: 'give', value: { at: 11, for: 20, fade_in: 2, fade_out: 3, place: 'loft' }, end: false },
    { do: 'give', value: { at: 15, for: 20, fade_in: 2, fade_out: 3, place: 'loft' }, end: false },
    { do: 'give', value: { at: 15, for: 20, fade_in: 2, fade_out: 3, place: 'loft' }, end: true },
  ]);
  // Past the slack and back within it: still a drag, ending where it began.
  assert.deepEqual(run(cueAdapter, ctx, { x: 100 }, [{ type: 'move', x: 120 }, { type: 'up', x: 100 }])?.at(-1), { do: 'give', value: { ...cue, place: 'loft' }, end: true });
  // The release far off at once, with no move seen: a drag all the same.
  assert.deepEqual(run(cueAdapter, ctx, { x: 100 }, [{ type: 'up', x: 120 }]), [{ do: 'give', value: { ...cue, at: 12, place: 'loft' }, end: true }]);
  // A mouse's other buttons are not its gesture.
  assert.equal(run(cueAdapter, ctx, { x: 100, button: 2 }, []), null);
  // The browser's touchmove changes nothing.
  assert.deepEqual(run(cueAdapter, ctx, { x: 100, kind: 'touch' }, [{ type: 'touchmove' }]), []);
  // The press is captured and its default prevented (no text is chosen while dragging).
  const [, fx] = cueAdapter.down({ x: 0, y: 0, kind: 'mouse', button: 0 }, ctx) as [CueDragState, Effect[]];
  assert.deepEqual(fx.map((f) => f.do), ['capture', 'prevent']);
});

test('actAdapter: the same shape', () => {
  const ctx = { edge: 'end' as const, from: { at: 0, for: 40 }, end: 40, limit: 120, pps: 4 };
  assert.deepEqual(run(actAdapter, ctx, { x: 0 }, [{ type: 'move', x: 2 }, { type: 'up', x: 3 }]), []);
  assert.deepEqual(run(actAdapter, ctx, { x: 0 }, [{ type: 'move', x: 40 }, { type: 'up', x: 40 }]), [
    { do: 'give', value: { at: 0, for: 50 }, end: false },
    { do: 'give', value: { at: 0, for: 50 }, end: true },
  ]);
});

test('scrubAdapter: the moment under the pointer at once, at each move to another tenth, and at the release as the end', () => {
  let origin = 200;
  const ctx = { origin: () => origin, pps: 10, span: 60 };
  assert.equal(momentAt(250, ctx), 5);
  assert.equal(momentAt(100, ctx), 0, 'not before 0');
  assert.equal(momentAt(5000, ctx), 60, 'not past the span');
  const fx = run(scrubAdapter, ctx, { x: 300 }, [{ type: 'move', x: 300.4 }, { type: 'move', x: 320 }, { type: 'up', x: 320 }]);
  assert.deepEqual(fx, [
    { do: 'give', value: { at: 10 }, end: false },
    { do: 'give', value: { at: 12 }, end: false },
    { do: 'give', value: { at: 12 }, end: true },
  ]);
  // The timeline scrolled under it: the origin is read at each event.
  const s = scrubAdapter.down({ x: 300, y: 0, kind: 'mouse', button: 0 }, ctx);
  origin = 100;
  assert.deepEqual(scrubAdapter.on(s?.[0] as { at: number }, { type: 'move', x: 300, y: 0 }, ctx)[1], [{ do: 'give', value: { at: 20 }, end: false }]);
  assert.equal(scrubAdapter.down({ x: 0, y: 0, kind: 'mouse', button: 1 }, ctx), null);
});

test('nudge: an arrow’s step, by its modifier', () => {
  assert.equal(nudge('ArrowRight', false, false), 1);
  assert.equal(nudge('ArrowLeft', true, false), -10);
  assert.equal(nudge('ArrowRight', false, true), 0.1);
  assert.equal(nudge('ArrowUp', false, false), 0);
});

test('a cue moved to another row takes that row\'s place; along its own row it keeps its own; only the middle moves rows', () => {
  // Rows: shed 0 to 99, porch 100 to 199, nothing below.
  const rowAt = (y: number) => (y < 100 ? { id: 'shed', place: 'shed' } : y < 200 ? { id: 'porch', place: 'porch' } : null);
  const ctx: CueCtx = { edge: 'move', from: cue, end: 30, limit: 120, pps: 10, place: 'loft', row: 'shed', rowAt };
  for (const [name, c, y, want] of [
    ['its own row', ctx, 50, 'loft'],
    ['another row', ctx, 150, 'porch'],
    ['below every row', ctx, 400, 'loft'],
    ['an end dragged over another row', { ...ctx, edge: 'end' as const }, 150, 'loft'],
  ] as const) {
    assert.equal(placeAt(c, y), want, name);
  }
  // A vertical move alone leaves the slack: down on shed, released over porch with no time moved.
  assert.deepEqual(run(cueAdapter, ctx, { x: 100, y: 50 }, [{ type: 'move', x: 100, y: 150 }, { type: 'up', x: 100, y: 150 }])?.at(-1), { do: 'give', value: { ...cue, place: 'porch' }, end: true });
  // Back to its own row before the release: its own place again.
  assert.deepEqual(run(cueAdapter, ctx, { x: 100, y: 50 }, [{ type: 'move', x: 100, y: 150 }, { type: 'up', x: 100, y: 60 }])?.at(-1), { do: 'give', value: { ...cue, place: 'loft' }, end: true });
});
