// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every order: two and three overlapping loads, each coming to one of the
// ends a load can come to, every event in every order it can happen in.
// After each event, what is shown is what the newest load's outcomes say,
// and frames are drawn only when the newest load succeeded, and only its
// generation's.

import test from 'node:test';
import assert from 'node:assert/strict';
import { accepts, createLoads, type Outcome, type Token, type View } from './loads.ts';

type Site = string;
type Inputs = string;

/** How a load ends, as the steps it delivers. 'set' comes only after the renderer was asked to set it. */
const ENDS = {
  success: ['inputs', 'set'],
  siteFailed: ['failedNoSite'],
  laterFailed: ['failed'],
  setFailed: ['inputs', 'failed'],
  none: ['none'],
  stale: ['stale'],
} as const;
type End = keyof typeof ENDS;
const ALL = Object.keys(ENDS) as End[];

/** The outcome a load's step delivers. Load k's site is "s{k}", at generation k (boots alternate, as across a restart). */
function outcome(k: number, kind: string): Outcome<Site, Inputs> {
  const site = `s${k}`;
  switch (kind) {
    case 'inputs':
      return { kind: 'inputs', site, inputs: `i${k}` };
    case 'set':
      return { kind: 'set', site, gen: k };
    case 'failedNoSite':
      return { kind: 'failed', why: 'failed', site: null };
    case 'failed':
      return { kind: 'failed', why: 'failed', site };
    case 'none':
      return { kind: 'none', site };
    default:
      return { kind: 'stale' };
  }
}

/** expected is what the newest load's delivered steps say should be shown, from what was shown when it started. */
function expected(atStart: View<Site>, k: number, delivered: string[]): View<Site> {
  let v = atStart;
  for (const s of delivered) {
    if (s === 'set') v = { kind: 'drawn', site: `s${k}`, frames: k };
    else if (s === 'failedNoSite') v = { kind: 'fallback', why: 'failed', site: null };
    else if (s === 'failed') v = { kind: 'fallback', why: 'failed', site: `s${k}` };
    else if (s === 'none') v = { kind: 'fallback', why: 'positions', site: `s${k}` };
  }
  return v;
}

/** run checks every order of events for loads ending as ends, and returns how many orders it checked. */
function run(ends: End[]): number {
  let sequences = 0;
  const walk = (events: string[]) => {
    const sim = simulate(ends, events);
    // What can happen next: the next load starts (loads start in order),
    // or a started load delivers its next step ('set' only once the
    // renderer was asked for it).
    const next: string[] = [];
    const first = sim.loads.findIndex((l) => !l.started);
    if (first >= 0) next.push(`start${first}`);
    sim.loads.forEach((l, k) => {
      const steps = ENDS[l.end];
      if (!l.started || l.step >= steps.length) return;
      if (steps[l.step] === 'set' && !l.asked) return;
      next.push(`step${k}`);
    });
    if (next.length === 0) {
      sequences++;
      sim.check();
      return;
    }
    for (const ev of next) walk([...events, ev]);
  };
  walk([]);
  return sequences;
}

/** simulate replays events through createLoads, checking the rule after each one. */
function simulate(ends: End[], events: string[]) {
  const asks: { n: number; site: Site }[] = [];
  const loadsApi = createLoads<Site, Inputs>(
    () => {},
    (token, site) => asks.push({ n: token.n, site }),
  );
  const loads = ends.map((end) => ({ end, step: 0, started: false, token: null as Token | null, asked: false, delivered: [] as string[], atStart: null as View<Site> | null }));
  for (const ev of events) {
    const k = Number(ev.replace(/\D/g, ''));
    const l = loads[k]!;
    if (ev.startsWith('start')) {
      const before = loadsApi.view();
      l.token = loadsApi.start(k, k % 2 ? 'boot-b' : 'boot-a');
      l.started = true;
      l.atStart = before.kind === 'drawn' ? { ...before, frames: null } : before;
    } else {
      const kind = ENDS[l.end][l.step]!;
      l.step++;
      l.delivered.push(kind);
      const asksBefore = asks.length;
      const viewBefore = loadsApi.view();
      loadsApi.deliver(l.token!, outcome(k, kind));
      const newest = loads.reduce((m, x, i) => (x.started ? i : m), -1);
      if (k !== newest) {
        assert.deepEqual(loadsApi.view(), viewBefore, `${events.join(' ')}: an older load's ${kind} changed what is shown`);
        assert.equal(asks.length, asksBefore, `${events.join(' ')}: an older load asked the renderer`);
      }
      for (const a of asks.slice(asksBefore)) {
        assert.equal(a.n, l.token!.n);
        l.asked = true;
      }
    }
  }
  return {
    loads,
    check() {
      const newest = loads.reduce((m, x, i) => (x.started ? i : m), -1);
      const n = loads[newest]!;
      const want = expected(n.atStart!, newest, n.delivered);
      const got = loadsApi.view();
      assert.deepEqual(got, want, `${events.join(' ')} (ends ${ends.join(', ')})`);
      const succeeded = n.delivered.includes('set');
      for (let g = 0; g < loads.length; g++) assert.equal(accepts(got, g), succeeded && g === newest, `${events.join(' ')}: frames of generation ${g}`);
    },
  };
}

test('one load: each end is shown as it says', () => {
  let n = 0;
  for (const a of ALL) n += run([a]);
  assert.ok(n >= ALL.length);
});

test('two overlapping loads, every end of each, every order: what is shown is the newest load\'s', () => {
  let n = 0;
  for (const a of ALL) for (const b of ALL) n += run([a, b]);
  console.log(`# two loads: ${n} orders checked`);
  assert.equal(n, 158, 'every order of two loads');
});

test('three overlapping loads, every end of each, every order: what is shown is the newest load\'s', () => {
  let n = 0;
  for (const a of ALL) for (const b of ALL) for (const c of ALL) n += run([a, b, c]);
  console.log(`# three loads: ${n} orders checked`);
  assert.equal(n, 8540, 'every order of three loads');
});

test('frames: none before a load is in, its own generation after, none while a newer load is on its way', () => {
  const loads = createLoads<Site, Inputs>(() => {}, () => {});
  const t1 = loads.start(1, 'a');
  assert.equal(accepts(loads.view(), 1), false);
  loads.deliver(t1, { kind: 'inputs', site: 's1', inputs: 'i1' });
  loads.deliver(t1, { kind: 'set', site: 's1', gen: 1 });
  assert.equal(accepts(loads.view(), 1), true);
  assert.equal(accepts(loads.view(), 0), false);
  const t2 = loads.start(0, 'b'); // a restart: generation 0 again, another boot
  assert.deepEqual(loads.view(), { kind: 'drawn', site: 's1', frames: null }, 'the picture stays, taking no frames');
  // Review 3's case: an older load's late failure after the newer one is in.
  loads.deliver(t2, { kind: 'set', site: 's2', gen: 0 });
  loads.deliver(t1, { kind: 'failed', why: 'failed', site: 's1' });
  assert.deepEqual(loads.view(), { kind: 'drawn', site: 's2', frames: 0 });
  loads.cancel();
  loads.deliver(t2, { kind: 'failed', why: 'failed', site: null });
  assert.equal(loads.view().kind, 'drawn', 'after cancel nothing changes it');
});
