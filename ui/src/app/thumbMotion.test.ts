// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A look's thumbnail moving or at rest (thumbMotion.ts), with the page's
// loop, its reduced-motion setting and what is on screen played by the
// test: what styles.test.mjs saw as canvases changing, or not, over a
// second of a page's time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { followMotion, frameAt, type ThumbWorld } from './thumbMotion.ts';

const sprite = { frames: 40, fps: 20, rest: 7 };

function world() {
  const drawn: number[] = [];
  let loop: ((now: number) => void) | null = null;
  let loops = 0;
  let setting: ((on: boolean) => void) | null = null;
  let reduced = false;
  let shown = true;
  const w: ThumbWorld = {
    draw: (f) => drawn.push(f),
    animate: (fn) => {
      loop = fn;
      loops++;
      return () => {
        if (loop === fn) loop = null;
      };
    },
    follow: (fn) => {
      setting = fn;
      fn(reduced); // now, as onReducedMotion does
      return () => {
        setting = null;
      };
    },
    shown: () => shown,
  };
  return {
    w,
    drawn,
    /** tick runs the loop at time now, if it runs. */
    tick: (now: number) => loop?.(now),
    running: () => loop !== null,
    loops: () => loops,
    ask: (on: boolean) => {
      reduced = on;
      setting?.(on);
    },
    following: () => setting !== null,
    show: (on: boolean) => (shown = on),
  };
}

test('frameAt: the sprite\'s frames at its rate, round and round', () => {
  assert.equal(frameAt(sprite, 0), 0);
  assert.equal(frameAt(sprite, 49), 0);
  assert.equal(frameAt(sprite, 50), 1);
  assert.equal(frameAt(sprite, 1000), 20);
  assert.equal(frameAt(sprite, 1999), 39);
  assert.equal(frameAt(sprite, 2000), 0, 'and from the start again');
});

test('a thumbnail moves: at rest first, then the frame for each moment, while on screen and the page is shown', () => {
  const r = world();
  const m = followMotion(sprite, false, r.w);
  assert.equal(m.atRest(), false);
  assert.deepEqual(r.drawn, [7], 'at rest until the loop runs');
  r.tick(0);
  r.tick(500);
  r.tick(1000);
  assert.deepEqual(r.drawn, [7, 0, 10, 20]);
  r.show(false); // off screen, or the page hidden
  r.tick(1500);
  assert.deepEqual(r.drawn, [7, 0, 10, 20], 'nothing drawn while not seen');
  r.show(true);
  r.tick(1550);
  assert.deepEqual(r.drawn.at(-1), 31);
});

test('reduced motion asked for while it moves stills it at rest; asked off, it moves again', () => {
  const r = world();
  const m = followMotion(sprite, false, r.w);
  r.tick(1000);
  r.ask(true);
  assert.equal(r.running(), false, 'the loop no longer draws it');
  assert.equal(r.drawn.at(-1), 7, 'at rest');
  assert.equal(m.atRest(), true);
  const n = r.drawn.length;
  r.tick(1500);
  assert.equal(r.drawn.length, n, 'nothing moves');
  r.ask(false);
  assert.equal(m.atRest(), false);
  r.tick(2000);
  assert.equal(r.drawn.at(-1), 0, 'it moves again');
  assert.equal(r.loops(), 2);
});

test('reduced motion already on: at rest from the start, and the loop never runs', () => {
  const r = world();
  r.ask(true);
  const m = followMotion(sprite, false, r.w);
  assert.equal(r.loops(), 0);
  assert.deepEqual(r.drawn, [7, 7]);
  assert.equal(m.atRest(), true);
});

test('held still (a stale screen): at rest whatever reduced motion says', () => {
  const r = world();
  const m = followMotion(sprite, true, r.w);
  r.ask(false);
  r.ask(true);
  r.ask(false);
  assert.equal(r.loops(), 0);
  assert.ok(r.drawn.every((f) => f === 7));
  assert.equal(m.atRest(), true);
});

test('stop ends the loop and stops following the setting', () => {
  const r = world();
  const m = followMotion(sprite, false, r.w);
  m.stop();
  assert.equal(r.running(), false);
  assert.equal(r.following(), false);
});

// Thumb.tsx gives no follow: the page's own setting (styles/motion.ts) is followed, as it changes,
// with nothing of the thumbnail's between (a follow that read the setting once was red only in a
// browser case before). matchMedia here is a stand-in: an EventTarget whose matches the test sets.
test('with no follow given, a thumbnail follows the page\'s reduced-motion setting as it changes', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const was = g['matchMedia'];
  const query = Object.assign(new EventTarget(), { matches: false });
  g['matchMedia'] = (q: string) => {
    assert.equal(q, '(prefers-reduced-motion: reduce)');
    return query;
  };
  try {
    const r = world();
    const { follow: _given, ...page } = r.w;
    const m = followMotion(sprite, false, page);
    assert.equal(r.running(), true, 'it moves');
    query.matches = true;
    query.dispatchEvent(new Event('change'));
    assert.equal(r.running(), false, 'reduced motion asked for: still');
    assert.equal(m.atRest(), true);
    query.matches = false;
    query.dispatchEvent(new Event('change'));
    assert.equal(r.running(), true, 'and given up: it moves again');
    m.stop();
    query.matches = true;
    query.dispatchEvent(new Event('change'));
    assert.equal(r.running(), false);
  } finally {
    g['matchMedia'] = was;
  }
});

test('Thumb gives followMotion no follow of its own: the page\'s setting is followed, whatever the thumbnail', () => {
  const src = readFileSync(join(import.meta.dirname, 'Thumb.tsx'), 'utf8');
  const calls = [...src.matchAll(/followMotion\(([\s\S]*?)\n {4}\}\);/g)];
  assert.equal(calls.length, 1, 'one call');
  assert.ok(!/\bfollow\s*[:,}]/.test(calls[0]![1] ?? ''), `no follow given: ${calls[0]![1]}`);
});
