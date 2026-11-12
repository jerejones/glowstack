// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The deciding function, over every order. One and two overlapping
// loads, each coming to one of the ends a load can come to, with an
// optional cancel (an unmount) anywhere, and generations that rise (a
// reload) or stay at 0 across new boots (a restart): every event in every
// order it can happen in. After every single event, what is shown, what
// show() was handed, what was committed to the renderer and what was
// released are checked against an independent model of the rule:
//
//   - what is shown is what the newest load's outcome says; until it has
//     one, what was shown when it started, taking no frames;
//   - only the newest load's prepared site is committed, in the same step
//     as it is shown; every other prepared site is released, never shown;
//   - frames are drawn exactly when the newest load's site is in, and
//     only its generation's.
//
// This proves the rule's transitions, not pixels: the browser tests in
// ui/e2e/house.test.mjs check what is drawn.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { accepts, createLoads, fromKey, loadKey, type Outcome, type View } from './loads.ts';

type Site = string;
type Prep = string;

/** How a load ends: the one outcome it delivers, and whether committing it throws. */
const ENDS = ['success', 'commitThrows', 'siteFailed', 'laterFailed', 'webgl', 'none', 'stale'] as const;
type End = (typeof ENDS)[number];

function outcomeOf(k: number, gen: number, end: End): Outcome<Site, Prep> {
  const site = `s${k}`;
  switch (end) {
    case 'success':
    case 'commitThrows':
      return { kind: 'prepared', site, gen, prepared: `p${k}` };
    case 'siteFailed':
      return { kind: 'failed', why: 'failed', site: null };
    case 'laterFailed':
      return { kind: 'failed', why: 'failed', site };
    case 'webgl':
      return { kind: 'failed', why: 'webgl', site };
    case 'none':
      return { kind: 'none', site };
    case 'stale':
      return { kind: 'stale' };
  }
}

/** The independent model: what should be shown after an outcome of the newest load. */
function after(shown: View<Site>, k: number, gen: number, end: End): View<Site> {
  switch (end) {
    case 'success':
      return { kind: 'drawn', site: `s${k}`, frames: gen };
    case 'commitThrows':
      return { kind: 'fallback', why: 'failed', site: `s${k}` };
    case 'siteFailed':
      return { kind: 'fallback', why: 'failed', site: null };
    case 'laterFailed':
      return { kind: 'fallback', why: 'failed', site: `s${k}` };
    case 'webgl':
      return { kind: 'fallback', why: 'webgl', site: `s${k}` };
    case 'none':
      return { kind: 'fallback', why: 'positions', site: `s${k}` };
    case 'stale':
      return shown;
  }
}

/** checkOrder replays one order of events and checks the rule after each. */
function checkOrder(ends: readonly End[], gens: readonly number[], events: readonly string[]) {
  const shows: View<Site>[] = [];
  const commits: Prep[] = [];
  const releases: Prep[] = [];
  const loads = createLoads<Site, Prep>((v) => shows.push(v), {
    commit: (p) => {
      commits.push(p);
      if (ends[Number(p.slice(1))] === 'commitThrows') throw new Error('commit failed');
    },
    release: (p) => releases.push(p),
  });
  const tokens: ReturnType<typeof loads.start>[] = [];
  // The model's own state.
  let shown: View<Site> = { kind: 'loading' };
  let newest = -1; // the index of the newest load, or -2 after a cancel
  const say = (i: number) => `${events.slice(0, i + 1).join(' ')} (ends ${ends.join(', ')}; generations ${gens.join(', ')})`;
  events.forEach((ev, i) => {
    const before = { shows: shows.length, commits: commits.length, releases: releases.length };
    let wantShow: View<Site> | null = null;
    let wantCommit: Prep | null = null;
    let wantRelease: Prep | null = null;
    if (ev === 'cancel') {
      loads.cancel();
      newest = -2;
    } else if (ev.startsWith('start')) {
      const k = Number(ev.slice(5));
      tokens[k] = loads.start(gens[k]!, `boot${k}`);
      newest = k;
      if (shown.kind === 'drawn' && shown.frames !== null) {
        shown = { ...shown, frames: null };
        wantShow = shown;
      }
    } else {
      const k = Number(ev.slice(3));
      const end = ends[k]!;
      const o = outcomeOf(k, gens[k]!, end);
      loads.deliver(tokens[k]!, o);
      if (k === newest) {
        const next = after(shown, k, gens[k]!, end);
        if (o.kind === 'prepared') wantCommit = o.prepared;
        if (end === 'commitThrows') wantRelease = `p${k}`;
        if (next !== shown) wantShow = next;
        shown = next;
      } else if (o.kind === 'prepared') wantRelease = o.prepared;
    }
    assert.deepEqual(loads.view(), shown, `shown, after ${say(i)}`);
    assert.deepEqual(shows.slice(before.shows), wantShow ? [wantShow] : [], `show() calls, after ${say(i)}`);
    assert.deepEqual(commits.slice(before.commits), wantCommit ? [wantCommit] : [], `commits, after ${say(i)}`);
    assert.deepEqual(releases.slice(before.releases), wantRelease ? [wantRelease] : [], `releases, after ${say(i)}`);
    for (const g of new Set([...gens, 0, 1, 2])) {
      const want = shown.kind === 'drawn' && shown.frames === g;
      assert.equal(accepts(loads.view(), g), want, `frames of generation ${g}, after ${say(i)}`);
    }
  });
}

/** orders lists every order of events: loads start in order, each delivers its one outcome after it starts; with a cancel, one cancel anywhere after the first start. */
function orders(n: number, withCancel: boolean): string[][] {
  const out: string[][] = [];
  const walk = (events: string[], started: number, delivered: number[], cancelled: boolean) => {
    const next: string[] = [];
    if (started < n) next.push(`start${started}`);
    for (let k = 0; k < started; k++) if (!delivered.includes(k)) next.push(`out${k}`);
    if (withCancel && !cancelled && started > 0) next.push('cancel');
    if (next.length === 0) {
      if (!withCancel || cancelled) out.push(events);
      return;
    }
    for (const ev of next) {
      if (ev === 'cancel') walk([...events, ev], started, delivered, true);
      else if (ev.startsWith('start')) walk([...events, ev], started + 1, delivered, cancelled);
      else walk([...events, ev], started, [...delivered, Number(ev.slice(3))], cancelled);
    }
  };
  walk([], 0, [], false);
  return out;
}

/** every runs every combination of ends over every order, for each list of generations, and says how many orders it checked. */
function every(n: number, genLists: readonly (readonly number[])[], withCancel: boolean): number {
  const os = orders(n, withCancel);
  const combos = (k: number): End[][] => (k === 0 ? [[]] : combos(k - 1).flatMap((c) => ENDS.map((e) => [...c, e])));
  let count = 0;
  for (const gens of genLists) for (const ends of combos(n)) for (const events of os) {
    checkOrder(ends, gens, events);
    count++;
  }
  return count;
}

const RISING = [0, 1, 2]; // reloads
const RESTARTS = [0, 0, 0]; // each load a new boot at generation 0

test('one load: each end is shown as it says, at each event', () => {
  assert.equal(every(1, [RISING], false), ENDS.length);
});

test('two overlapping loads: every end of each, every order, rising and reset generations, with and without a cancel, checked after every event', () => {
  const n = every(2, [RISING, RESTARTS], false) + every(2, [RISING], true);
  console.log(`# two loads: ${n} orders checked`);
  assert.equal(n, 882);
});

// Three overlapping loads add nothing two do not: an outcome from any load
// but the newest leaves what is shown as it is and releases its site,
// whatever the other loads have done (decide's first line), and two loads
// already deliver such an outcome before and after the newest's, with and
// without a cancel, with every end. A third load is one more of those. (It
// was 41,160 orders, 1.6 s, and reached no block of loads.ts the two did not.)

test('a direct case: frames none before a load is in, its own after, none while a newer one runs; review 3\'s late failure', () => {
  const loads = createLoads<Site, Prep>(() => {}, { commit: () => {}, release: () => {} });
  const t1 = loads.start(1, 'a');
  assert.equal(accepts(loads.view(), 1), false);
  loads.deliver(t1, { kind: 'prepared', site: 's1', gen: 1, prepared: 'p1' });
  assert.equal(accepts(loads.view(), 1), true);
  const t2 = loads.start(0, 'b');
  assert.deepEqual(loads.view(), { kind: 'drawn', site: 's1', frames: null }, 'the picture stays, taking no frames');
  loads.deliver(t2, { kind: 'prepared', site: 's2', gen: 0, prepared: 'p2' });
  loads.deliver(t1, { kind: 'failed', why: 'failed', site: 's1' });
  assert.deepEqual(loads.view(), { kind: 'drawn', site: 's2', frames: 0 });
});

// HouseStage's load: the site is loaded again after every reload and every restart of the server.
// A restart at the same generation is told only by its boot (a restart while the site was on its
// way, review 2, R2-M1: the boot dropped from the effect's dependencies was red only in a browser
// case). So the generation and the boot are one key, and the effect depends on that key alone.
test('a load\'s key: a new generation, or the same generation under a new boot, is a new key; it reads back', () => {
  assert.notEqual(loadKey(3, 'a'), loadKey(4, 'a'));
  assert.notEqual(loadKey(0, 'a'), loadKey(0, 'b'), 'a restart at generation 0');
  assert.notEqual(loadKey(0, undefined), loadKey(0, 'a'), 'the first state, which says the boot');
  assert.equal(loadKey(5, 'b'), loadKey(5, 'b'));
  assert.deepEqual(fromKey(loadKey(5, 'b')), { gen: 5, boot: 'b' });
  assert.deepEqual(fromKey(loadKey(0, undefined)), { gen: 0, boot: undefined });
});

test('HouseStage\'s load effect depends on the load\'s key alone, made from the generation and the server\'s boot, and reads them from it', () => {
  const src = readFileSync(join(import.meta.dirname, 'HouseStage.tsx'), 'utf8');
  // Every effect that starts a load (L.start), with its body and its dependencies.
  const effects = [...src.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\n {2}\}, \[([^\]]*)\]\);/g)].filter((m) => /\bL\.start\(/.test(m[1] ?? ''));
  assert.equal(effects.length, 1, 'one effect starts the loads');
  const [, body, deps] = effects[0]!;
  assert.equal(deps, 'renderer, loadFor', 'it depends on the renderer and the key, nothing else');
  assert.match(body ?? '', /^\s*const L = loads\.current!;\n\s*const \{ gen, boot \} = fromKey\(loadFor\);\n/, 'it reads the generation and the boot from the key, first');
  assert.equal([...src.matchAll(/\bconst loadFor = /g)].length, 1);
  assert.match(src, /\n {2}const loadFor = loadKey\(gen, boot\);\n/, 'the key is the generation\'s and the boot\'s');
  assert.match(src, /\n {2}const gen = useSyncExternalStore\(store\.subscribe, \(\) => store\.getSnapshot\(\)\.gen\);\n/, 'the generation is the store\'s');
  assert.match(src, /\n {2}const boot = useTopic\('server'\)\?\.boot;\n/, 'the boot is the server\'s');
});
