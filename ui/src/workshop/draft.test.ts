// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The draft unit's table (FX5c review 3; decisions.md, "A draft is one unit"): every order of the events a draft
// meets, to a fixed depth, from a new thing and from an existing one, generated, with the orders the world cannot
// make left out (an answer with nothing sent, a list holding a write never made). Each row is checked at every step
// against what must hold, whatever the order:
//   1. nothing typed is lost: a draft not over holds the last thing typed; one ended by its save ended on that save
//      of the last thing typed; only Discard or leaving the page ends it otherwise;
//   2. nothing is made twice;
//   3. a draft never says gone, nor another screen's version, before a list past its own write;
//   4. a draft never takes another screen's version as its own without the person choosing;
//   5. a make that is not known sends nothing, by Save or Enter;
//   6. a save in flight is not sent again;
//   7. another screen's version, arrived in a list past the draft's own write, is said.
// And the reviewer's four orders and the three before them are named rows, with what each must say.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { begin, end, list, noAnswer, notKnown, refused, saved, see, send, typed, type Draft } from './draft.ts';

type D = Draft<string, string>;
const same = (a: string, b: string) => a === b;

/** The world: the server's thing, in order, and what this draft's commands did to it. */
interface World {
  exists: boolean;
  version: string | null;
  pos: number;
  /** The thing's version at each position (null: not there). */
  history: (string | null)[];
  makes: number;
  ownPos: number | null;
  inflight: { value: string; rev: number } | null;
  lastTyped: string;
  /** The last list delivered was past the draft's own write and showed another screen's version, or absence. */
  foreignShown: 'other' | 'gone' | null;
  ended: 'discard' | 'saved' | null;
}

const EVENTS = [
  'typed', 'typed-unparsed', 'save', 'enter', 'answered', 'refused', 'no-answer', 'own-write-listed', 'not-known',
  'list-without-own', 'list-with-own', 'another-screen', 'deleted-elsewhere', 'discard', 'left',
] as const;
type Event = (typeof EVENTS)[number];

interface Row {
  d: D;
  w: World;
  n: number;
}

const start = (existing: boolean): Row => {
  const w: World = { exists: existing, version: existing ? 'v0' : null, pos: 0, history: [existing ? 'v0' : null], makes: 0, ownPos: null, inflight: null, lastTyped: 'start', foreignShown: null, ended: null };
  return { d: begin<string, string>('t1', 'start', existing ? 'x' : null, existing ? 'v0' : null), w, n: 0 };
};

const apply = (w: World, value: string, makes: boolean): World => {
  const pos = w.pos + 1;
  const version = `w${pos}`;
  return { ...w, exists: true, version, pos, history: [...w.history, version], makes: w.makes + (makes ? 1 : 0), ownPos: pos };
};

/** step applies one event, or returns null when the world cannot make it now. */
function step(r: Row, e: Event): Row | null {
  const { d, w } = r;
  const n = r.n + 1;
  switch (e) {
    case 'typed':
    case 'typed-unparsed': {
      if (d.over) return null;
      const value = `${e === 'typed' ? 'p' : 'u'}${n}`;
      return { d: typed(d, value), w: { ...w, lastTyped: value }, n };
    }
    case 'save':
    case 'enter': {
      const s = send(d);
      return { d: s.draft, w: s.send ? { ...w, inflight: { value: d.value, rev: d.rev } } : w, n };
    }
    case 'answered': {
      // Done only where the server would do it: a make, or a change of a thing that is there (else it refuses).
      if (!w.inflight || !(d.makes || w.exists)) return null;
      const nw = apply(w, w.inflight.value, d.makes);
      const thing = d.thing ?? `g${nw.makes}`;
      const nd = d.over ? d : saved(d, thing, nw.version!, nw.pos);
      return { d: nd, w: { ...nw, inflight: null, ended: !d.over && nd.over ? 'saved' : w.ended }, n };
    }
    case 'refused':
      if (!w.inflight) return null;
      return { d: d.over ? d : refused(d, 'No.'), w: { ...w, inflight: null }, n };
    case 'no-answer':
      if (!w.inflight || d.checking) return null;
      return { d: noAnswer(d), w, n };
    case 'own-write-listed': {
      if (!w.inflight || !d.checking || !(d.makes || w.exists)) return null;
      const nw = apply(w, w.inflight.value, d.makes);
      const nd = saved(d, d.thing ?? `g${nw.makes}`, null, nw.pos);
      return { d: nd, w: { ...nw, inflight: null, ended: nd.over ? 'saved' : w.ended }, n };
    }
    case 'not-known': {
      // The worst case for the person: it was done, and the proof of it lost (a gap).
      if (!w.inflight || !d.checking) return null;
      const nw = d.makes || w.exists ? apply(w, w.inflight.value, d.makes) : w;
      return { d: notKnown(d), w: { ...nw, inflight: null }, n };
    }
    case 'list-without-own': {
      if (w.ownPos === null) return null;
      const at = w.ownPos - 1;
      return { d: list(d, at, w.history[at] ?? null, same), w, n };
    }
    case 'list-with-own': {
      const nd = list(d, w.pos, w.exists ? w.version : null, same);
      return { d: nd, w, n };
    }
    case 'another-screen': {
      if (!w.exists) return null;
      const pos = w.pos + 1;
      const version = `o${pos}`;
      const nw = { ...w, version, pos, history: [...w.history, version] };
      const past = w.ownPos === null || pos >= w.ownPos;
      return { d: list(d, pos, version, same), w: { ...nw, foreignShown: past ? 'other' : w.foreignShown }, n };
    }
    case 'deleted-elsewhere': {
      if (!w.exists) return null;
      const pos = w.pos + 1;
      const nw = { ...w, exists: false, version: null, pos, history: [...w.history, null] };
      return { d: list(d, pos, null, same), w: { ...nw, foreignShown: 'gone' }, n };
    }
    case 'discard':
    case 'left':
      if (d.over) return null;
      return { d: end(d), w: { ...w, ended: 'discard' }, n };
  }
}

/** The seven rules, for one row after one step (prev: before it). */
function check(path: readonly Event[], prev: Row, r: Row) {
  const { d, w } = r;
  const at = path.join(' → ');
  const e = path[path.length - 1]!;
  // 1. Nothing typed is lost.
  if (!d.over) assert.equal(d.value, w.lastTyped, `${at}: the draft holds the last thing typed`);
  else if (!prev.d.over) {
    assert.ok(w.ended === 'discard' || (w.ended === 'saved' && prev.w.inflight?.value === w.lastTyped), `${at}: ended only by Discard, leaving, or the save of the last thing typed`);
  }
  // 2. Nothing is made twice.
  assert.ok(w.makes <= 1, `${at}: made ${w.makes} times`);
  // 3. Gone or another screen only after a list past its own write.
  const v = see(d);
  if (d.ownAt !== null && !d.listed) assert.ok(v.says !== 'gone' && v.says !== 'theirs', `${at}: says ${v.says} before a list past its own write`);
  if (v.says === 'gone') assert.equal(w.foreignShown === 'gone' || !w.exists, true, `${at}: says gone, and nothing deleted it`);
  // 4. Never another screen's version as its own, unchosen (no choice is among the events).
  assert.ok(!(d.base ?? '').startsWith('o'), `${at}: took another screen's ${d.base} as its own`);
  // 5 and 6: what a press sends.
  if (e === 'save' || e === 'enter') {
    const sentNow = r.w.inflight !== prev.w.inflight && r.w.inflight !== null;
    if (prev.d.makes && prev.d.outcome !== null && prev.d.outcome.kind !== 'refused') assert.ok(!sentNow, `${at}: a make not known was sent`);
    if (prev.w.inflight !== null || prev.d.sent !== null) assert.ok(!sentNow, `${at}: sent again while in flight`);
  }
  // 7. Another screen's version past its own write is said.
  if (e === 'another-screen' && !d.over && d.sent === null && d.thing !== null && (d.ownAt === null || d.listed)) {
    assert.equal(v.says, 'theirs', `${at}: another screen's version arrived, unsaid`);
  }
}

const DEPTH = 7;
test(`the draft table: every order of its ${EVENTS.length} events to depth ${DEPTH}, from a new thing and an existing one`, () => {
  let rows = 0;
  const walk = (r: Row, path: Event[]) => {
    if (path.length === DEPTH) {
      rows += 1;
      return;
    }
    let any = false;
    for (const e of EVENTS) {
      const next = step(r, e);
      if (!next) continue;
      any = true;
      const p = [...path, e];
      check(p, r, next);
      walk(next, p);
    }
    if (!any) rows += 1;
  };
  walk(start(false), []);
  walk(start(true), []);
  // The count is said in the report; a change of the events or the depth changes it.
  console.log(`draft table: ${rows} orders to depth ${DEPTH}`);
  assert.ok(rows > 100_000, `${rows} orders`);
});

/** run plays a named order and returns the draft and world after it. */
const run = (existing: boolean, events: readonly Event[]): Row => {
  let r = start(existing);
  const path: Event[] = [];
  for (const e of events) {
    const next = step(r, e);
    assert.ok(next, `${events.join(' → ')}: ${e} cannot happen there`);
    path.push(e);
    check(path, r, next);
    r = next;
  }
  return r;
};

test('the reviewer’s orders, named', () => {
  // Review 3, M1: a make not known; Enter in a field sends nothing.
  let r = run(false, ['typed', 'save', 'no-answer', 'not-known', 'enter']);
  assert.deepEqual([see(r.d).closeOnly, see(r.d).maySend, r.w.makes], [true, false, 1]);
  // Review 3, M2: an existing look saved, typed on, its answer and another screen's version together: theirs is said,
  // its base is its own write, and Save waits for the choice.
  r = run(true, ['typed', 'save', 'typed', 'answered', 'another-screen']);
  assert.deepEqual([see(r.d).says, r.d.base, see(r.d).maySend, r.d.value], ['theirs', 'w1', false, 'p3']);
  // Review 3, M3: a new group saved, typed on, an older list without it: waiting, not gone; Save sends a change of the
  // group it made, never another make.
  r = run(false, ['typed', 'save', 'typed', 'answered', 'list-without-own', 'save']);
  assert.deepEqual([see(r.d).says !== 'gone', r.d.thing, r.d.makes, r.w.inflight?.value], [true, 'g1', false, 'p3']);
  // Review 3, M4: typing that does not parse, after the save: kept.
  r = run(true, ['typed', 'save', 'typed-unparsed', 'answered']);
  assert.deepEqual([r.d.over, r.d.value], [false, 'u3']);
  // Review 3, S1: an own completion before its list: waiting, never another screen.
  r = run(true, ['typed', 'save', 'typed', 'answered', 'list-without-own']);
  assert.equal(see(r.d).says, 'waiting');
  // Review 2, B4: typed during Checking, its write found: the typing stays, on the thing saved.
  r = run(false, ['typed', 'save', 'no-answer', 'typed', 'own-write-listed']);
  assert.deepEqual([r.d.over, r.d.value, r.d.thing], [false, 'p4', 'g1']);
  // Review 2, B3: a make not known after a gap: Save sends nothing.
  r = run(false, ['typed', 'save', 'no-answer', 'not-known', 'save']);
  assert.deepEqual([see(r.d).closeOnly, r.w.makes], [true, 1]);
  // Review 1, M4: a late answer to a save in Checking ends the draft it completed.
  r = run(false, ['typed', 'save', 'no-answer', 'answered']);
  assert.equal(r.d.over, true);
});
