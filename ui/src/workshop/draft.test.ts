// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The draft unit's table (FX5c reviews 3 and 4; decisions.md, "A draft is one unit"): every order of the events a
// draft meets, to a fixed depth, from a new thing and from an existing one, generated against a model of the server and
// of what the draft is entitled to, fed to the real unit with no guard of the test's own.
//
// The finite model (review 4, M3). One thing on the server (an id, its version, or not there), one draft of it on this
// screen, another screen that writes it, and Glowstack's process. The draft's request is made at its press, from what
// the model says it is entitled to send: its target (none for a make), the version it expects, its value. The server
// commits it as the server does (commit): a make makes the thing; a change is written only if the thing is there, is
// the target, and is at the version it expects, else refused. Its answer is delivered separately (answer), or not: the
// confirm timer (no-answer), then the screen current with its write listed (found) or not (not-known: worst case, a
// request not yet committed is committed and its proof lost). Lists are delivered separately from commits, in order:
// the list now (list; again and again, as a form draws), or the one before it when newer than the last delivered
// (list-older). Another screen commits a change of the thing or deletes it, without delivering (other-writes,
// other-deletes). Glowstack restarts (restart): a new boot, its lists counted afresh from 0, a request on the way lost
// whether committed or not, every draft told (notKnown(d, true) for one in flight, else restart). The person types
// (parsed or not), presses Save or Enter, chooses Use theirs or Keep mine, makes a gone thing again (remake), discards,
// or leaves. Outside it: two forms or two drafts at once, a reload, the form leaving with a save in flight, a
// completion's page effects (the book's: draftSave.test.ts and review 4's M1 reads); lists delivered out of order by
// more than one; more than one other screen; a value the server normalizes (the wrote tests in Go).
//
// Checked at every step (the oracle), against the model, not the unit:
//   1. nothing typed is lost: a draft not ended holds the last thing typed (or chosen); one that ends ends by Discard,
//      leaving, or the completion of a request that carried the last thing typed;
//   2. an ended draft stays ended, whatever comes after;
//   3. a thing is made once, and again only by a remake;
//   4. a draft never says gone, nor another screen's version, before a list past its own write;
//   5. a draft is on exactly the thing and version it is entitled to: the one it was shown, the one its own answer
//      wrote (none when found with no answer), or the one the person chose;
//   6. a press sends exactly when the draft may, and what it was authorized to: its target, the version it expects
//      and the last thing typed; never while a request is on the way, for a make not known, with another version or
//      gone said and not chosen, or on a version not known;
//   7. another screen's version, or the thing gone, in a list past the draft's own write, is said at that list and at
//      every later step while nothing is on the way, until the person chooses;
//   8. a choice does what it says: Keep mine keeps the typing on the other version; Use theirs takes it, values too.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { begin, end, keepMine, list, noAnswer, notKnown, refused, remake, restart, saved, see, send, typed, useTheirs, type Draft } from './draft.ts';

type D = Draft<string, string>;
const same = (a: string, b: string) => a === b;

interface Req {
  target: string | null;
  expect: string | null;
  value: string;
  phase: 'pending' | 'committed' | 'refused';
  thing?: string;
  wrote?: string;
  at?: number;
}

interface World {
  boot: number;
  /** The server: where its list is in this boot, the thing, and this boot's lists. */
  pos: number;
  exists: boolean;
  id: string | null;
  version: string | null;
  history: { id: string | null; version: string | null }[];
  delivered: number;
  req: Req | null;
  made: number;
  remakes: number;
  /** What the draft is entitled to: its thing (null: a make), the version it is on, where its own write is listed. */
  mine: string | null;
  mineBase: string | null;
  mineAt: number | null;
  /** A make whose outcome is not known: it may have been made. */
  makeUnknown: boolean;
  /** Said and not chosen: another version, or gone. */
  said: string | 'gone' | null;
  lastValue: string;
  ended: 'discard' | 'saved' | null;
}

const EVENTS = [
  'typed', 'typed-unparsed', 'save', 'enter', 'commit', 'answer', 'no-answer', 'found', 'not-known',
  'list', 'list-older', 'other-writes', 'other-deletes', 'restart', 'use-theirs', 'keep-mine', 'remake', 'discard', 'left',
] as const;
type Event = (typeof EVENTS)[number];

interface Row {
  d: D;
  w: World;
  n: number;
}

const start = (existing: boolean): Row => {
  const id = existing ? 'x' : null;
  const version = existing ? 'v0' : null;
  const w: World = {
    boot: 0, pos: 0, exists: existing, id, version, history: [{ id, version }], delivered: -1, req: null, made: 0, remakes: 0,
    mine: id, mineBase: version, mineAt: null, makeUnknown: false, said: null, lastValue: 'start', ended: null,
  };
  return { d: begin<string, string>('t1', 'start', id, version), w, n: 0 };
};

const write = (w: World, id: string, version: string | null): World => {
  const exists = version !== null;
  return { ...w, pos: w.pos + 1, exists, id: exists ? id : w.id, version, history: [...w.history, { id: exists ? id : null, version }] };
};

/** Whether the model lets the draft send now (rule 6), from the world alone. */
const maySend = (w: World, d: D) =>
  !d.over && w.req === null && !w.makeUnknown && w.said === null && (w.mine === null || w.mineBase !== null);

/** deliver: a list at a position of this boot reaches the screen: what the world says the draft must now say. */
function deliver(w: World, d: D, at: number): World {
  const h = w.history[at]!;
  if (d.over || w.req !== null || w.mine === null) return { ...w, delivered: at };
  if (w.mineAt !== null && at < w.mineAt) return { ...w, delivered: at };
  const version = h.id === w.mine ? h.version : null;
  const said = version === null ? 'gone' : version === w.mineBase ? null : version;
  return { ...w, delivered: at, said };
}

/** step applies one event, or returns null when the world cannot make it now. */
function step(r: Row, e: Event): Row | null {
  const { d, w } = r;
  const n = r.n + 1;
  switch (e) {
    case 'typed':
    case 'typed-unparsed': {
      if (d.over) return null;
      const value = `${e === 'typed' ? 'p' : 'u'}${n}`;
      return { d: typed(d, value), w: { ...w, lastValue: value }, n };
    }
    case 'save':
    case 'enter': {
      const s = send(d);
      if (!s.send) return { d: s.draft, w, n };
      // The request is what the model says the draft is entitled to send; rule 6 checks the unit agreed to send then.
      const req: Req = { target: w.mine, expect: w.mine === null ? null : w.mineBase, value: d.value, phase: 'pending' };
      return { d: s.draft, w: { ...w, req }, n };
    }
    case 'commit': {
      const q = w.req;
      if (!q || q.phase !== 'pending') return null;
      if (q.target === null) {
        const id = `g${w.made + 1}`;
        const nw = write(w, id, `w${w.boot}.${w.pos + 1}`);
        return { d, w: { ...nw, made: w.made + 1, req: { ...q, phase: 'committed', thing: id, wrote: nw.version!, at: nw.pos } }, n };
      }
      if (!w.exists || w.id !== q.target || w.version !== q.expect) return { d, w: { ...w, req: { ...q, phase: 'refused' } }, n };
      const nw = write(w, q.target, `w${w.boot}.${w.pos + 1}`);
      return { d, w: { ...nw, req: { ...q, phase: 'committed', thing: q.target, wrote: nw.version!, at: nw.pos } }, n };
    }
    case 'answer': {
      const q = w.req;
      if (!q || q.phase === 'pending') return null;
      if (q.phase === 'refused') return { d: refused(d, 'Changed.'), w: { ...w, req: null }, n };
      const nd = saved(d, q.thing!, q.wrote!, q.at!);
      if (d.over) return { d: nd, w: { ...w, req: null }, n };
      return { d: nd, w: { ...w, req: null, mine: q.thing!, mineBase: q.wrote!, mineAt: q.at!, ended: q.value === w.lastValue ? 'saved' : null }, n };
    }
    case 'no-answer':
      if (!w.req || d.checking || d.sent === null) return null;
      return { d: noAnswer(d), w, n };
    case 'found': {
      const q = w.req;
      if (!q || q.phase !== 'committed' || !d.checking) return null;
      const nd = saved(d, q.thing!, null, w.pos);
      if (d.over) return { d: nd, w: { ...w, req: null }, n };
      return { d: nd, w: { ...w, req: null, mine: q.thing!, mineBase: null, mineAt: w.pos, ended: q.value === w.lastValue ? 'saved' : null }, n };
    }
    case 'not-known': {
      const q = w.req;
      if (!q || !d.checking) return null;
      let nw: World = { ...w, req: null };
      if (q.phase === 'pending') {
        // Worst case: it was done, and the proof lost.
        if (q.target === null) nw = { ...write(nw, `g${w.made + 1}`, `w${w.boot}.${w.pos + 1}`), made: w.made + 1 };
        else if (w.exists && w.id === q.target && w.version === q.expect) nw = write(nw, q.target, `w${w.boot}.${w.pos + 1}`);
      }
      if (q.target === null && q.phase !== 'refused' && !d.over) nw = { ...nw, makeUnknown: true };
      return { d: notKnown(d), w: nw, n };
    }
    case 'list':
      return { d: list(d, w.pos, shownAt(w, d, w.pos), same), w: deliver(w, d, w.pos), n };
    case 'list-older': {
      const at = w.pos - 1;
      if (at <= w.delivered) return null;
      return { d: list(d, at, shownAt(w, d, at), same), w: deliver(w, d, at), n };
    }
    case 'other-writes':
      if (!w.exists) return null;
      return { d, w: write(w, w.id!, `o${w.boot}.${w.pos + 1}`), n };
    case 'other-deletes':
      if (!w.exists) return null;
      return { d, w: write(w, w.id!, null), n };
    case 'restart': {
      // A new boot: lists counted afresh from 0; a request on the way lost, committed or not.
      const q = w.req;
      const nw: World = {
        ...w, boot: w.boot + 1, pos: 0, history: [{ id: w.exists ? w.id : null, version: w.exists ? w.version : null }], delivered: -1, req: null, mineAt: null,
        makeUnknown: w.makeUnknown || (q !== null && q.target === null && q.phase !== 'refused' && !d.over),
      };
      return { d: q !== null && d.sent !== null ? notKnown(d, true) : restart(d), w: nw, n };
    }
    case 'use-theirs': {
      if (d.over || d.theirs === null) return null;
      const value = `T${d.theirs}`;
      return { d: useTheirs(d, value), w: { ...w, lastValue: value, mineBase: d.theirs, said: null }, n };
    }
    case 'keep-mine':
      if (d.over || d.theirs === null) return null;
      return { d: keepMine(d), w: { ...w, mineBase: d.theirs, said: null }, n };
    case 'remake':
      if (d.over || !d.gone) return null;
      return { d: remake(d), w: { ...w, remakes: w.remakes + 1, mine: null, mineBase: null, mineAt: null, said: null }, n };
    case 'discard':
    case 'left':
      if (d.over) return null;
      return { d: end(d), w: { ...w, ended: 'discard' }, n };
  }
}

/** The version the screen's list at a position shows of the thing the draft names (null: not there). */
function shownAt(w: World, d: D, at: number): string | null {
  const h = w.history[at]!;
  return d.thing !== null && h.id === d.thing ? h.version : null;
}

/** The eight rules, for one row after one event (prev: before it). */
function check(path: readonly Event[], prev: Row, r: Row) {
  const { d, w } = r;
  const at = path.join(' → ');
  const e = path[path.length - 1]!;
  const v = see(d);
  // 1. Nothing typed is lost.
  if (!d.over) assert.equal(d.value, w.lastValue, `${at}: the draft holds the last thing typed`);
  else if (!prev.d.over) assert.ok(w.ended !== null, `${at}: ended, by no Discard, leaving or completion of the last thing typed`);
  if (w.ended === null) assert.equal(d.over, false, `${at}: ended by nothing`);
  // 2. Ended is final.
  if (prev.d.over) assert.equal(d.over, true, `${at}: an ended draft came back`);
  // 3. Made once, and again only by a remake.
  assert.ok(w.made <= 1 + w.remakes, `${at}: made ${w.made} times, remade ${w.remakes}`);
  // 4. Nothing said of a list before its own write.
  if (d.ownAt !== null && !d.listed) assert.ok(v.says !== 'gone' && v.says !== 'theirs', `${at}: says ${v.says} before a list past its own write`);
  // 5. On what it is entitled to.
  if (!d.over) assert.deepEqual([d.thing, d.base], [w.mine, w.mineBase], `${at}: on ${d.thing}@${d.base}, entitled to ${w.mine}@${w.mineBase}`);
  // 6. A press sends exactly when it may, and what it may.
  if (e === 'save' || e === 'enter') {
    const sent = w.req !== null && w.req !== prev.w.req;
    assert.equal(sent, maySend(prev.w, prev.d), `${at}: ${sent ? 'sent' : 'did not send'}, the model says ${maySend(prev.w, prev.d) ? 'it may' : 'it may not'}`);
    if (sent) assert.deepEqual([w.req!.target, w.req!.expect, w.req!.value, prev.d.makes], [prev.w.mine, prev.w.mine === null ? null : prev.w.mineBase, w.lastValue, prev.w.mine === null], `${at}: sent what it was not authorized to`);
  }
  // 7. Said at that list and every later step while nothing is on the way, until chosen.
  if (!d.over && d.sent === null && w.said !== null) {
    if (w.said === 'gone') assert.equal(v.says, 'gone', `${at}: its thing is gone, unsaid`);
    else {
      assert.equal(v.says, 'theirs', `${at}: another version (${w.said}) is shown, unsaid`);
      assert.equal(d.theirs, w.said, `${at}: says ${d.theirs}, the list shows ${w.said}`);
    }
  }
  // 8. A choice does what it says.
  if (e === 'keep-mine') assert.deepEqual([d.base, d.theirs, d.value], [prev.d.theirs, null, prev.d.value], `${at}: Keep mine`);
  if (e === 'use-theirs') assert.deepEqual([d.base, d.theirs, d.value], [prev.d.theirs, null, `T${prev.d.theirs}`], `${at}: Use theirs`);
}

const DEPTH = Number(process.env.DRAFT_DEPTH ?? 7);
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
      path.push(e);
      check(path, r, next);
      walk(next, path);
      path.pop();
    }
    if (!any) rows += 1;
  };
  walk(start(false), []);
  walk(start(true), []);
  // The count is said in the report; a change of the events, the model or the depth changes it.
  console.log(`draft table: ${rows} orders to depth ${DEPTH}`);
  assert.ok(rows > 1_000_000 || DEPTH < 7, `${rows} orders`);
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

test('the reviewers’ orders, named', () => {
  // Review 3, M1: a make not known; Enter in a field sends nothing.
  let r = run(false, ['typed', 'save', 'no-answer', 'not-known', 'enter']);
  assert.deepEqual([see(r.d).closeOnly, see(r.d).maySend, r.w.req], [true, false, null]);
  // Review 3, M2, as it happened: an existing look saved and typed on; the save commits; another screen writes after
  // it; the list holding both is drawn before the answer, and again after it: another screen's version is said, the
  // base is its own write, Save waits.
  r = run(true, ['typed', 'save', 'typed', 'commit', 'other-writes', 'list', 'answer', 'list']);
  assert.deepEqual([see(r.d).says, r.d.base, see(r.d).maySend, r.d.value], ['theirs', 'w0.1', false, 'p3']);
  // Review 3, M3: a new group saved and typed on; its answer; a list from before its write: waiting, never gone; Save
  // sends a change of the group it made, never another make.
  r = run(false, ['typed', 'save', 'typed', 'commit', 'answer', 'list-older', 'save']);
  assert.deepEqual([r.d.thing, r.d.makes, r.w.req?.target, r.w.req?.expect], ['g1', false, 'g1', 'w0.1']);
  // Review 3, M4: typing that does not parse, after the save: kept.
  r = run(true, ['typed', 'save', 'typed-unparsed', 'commit', 'answer']);
  assert.deepEqual([r.d.over, r.d.value], [false, 'u3']);
  // Review 3, S1: an own completion before its list: waiting, never another screen.
  r = run(true, ['typed', 'save', 'typed', 'commit', 'answer', 'list-older']);
  assert.equal(see(r.d).says, 'waiting');
  // Review 4, M2: a carried draft across a restart, another screen then writing: said in the new process's list.
  r = run(true, ['typed', 'save', 'typed', 'commit', 'answer', 'restart', 'other-writes', 'list']);
  assert.deepEqual([see(r.d).says, r.d.theirs, r.d.value], ['theirs', 'o1.1', 'p3']);
  // Review 4, M2, in flight: a second save on the way across the restart: not known, its typing kept, then said.
  r = run(true, ['typed', 'save', 'typed', 'commit', 'answer', 'save', 'typed', 'restart', 'other-writes', 'list']);
  assert.deepEqual([see(r.d).says, r.d.outcome?.kind, r.d.value], ['theirs', 'restarted', 'p7']);
  // Review 4, M3: Keep mine sends the typing on the other version, and the server takes it.
  r = run(true, ['typed', 'other-writes', 'list', 'keep-mine', 'save', 'commit', 'answer']);
  assert.deepEqual([r.d.over, r.w.version], [true, 'w0.2']);
  // Review 4, M3, found by the table: a change not known across a restart, its thing deleted elsewhere, made again:
  // Save sends the make (it was held back for good, as a make not known).
  r = run(true, ['save', 'other-deletes', 'restart', 'list', 'remake', 'save']);
  assert.deepEqual([r.w.req?.target, r.w.req?.value], [null, 'start']);
  // Review 4, S2: ended is final: an answer to a draft discarded on the way does not bring it back.
  r = run(true, ['typed', 'save', 'typed', 'discard', 'commit', 'answer']);
  assert.equal(r.d.over, true);
  // Review 2, B4: typed during Checking, its write found: the typing stays, on the thing saved.
  r = run(false, ['typed', 'save', 'no-answer', 'typed', 'commit', 'found']);
  assert.deepEqual([r.d.over, r.d.value, r.d.thing], [false, 'p4', 'g1']);
  // Review 2, B3: a make not known after a gap: Save sends nothing.
  r = run(false, ['typed', 'save', 'no-answer', 'not-known', 'save']);
  assert.deepEqual([see(r.d).closeOnly, r.w.made], [true, 1]);
  // Review 1, M4: a late answer to a save in Checking ends the draft it completed.
  r = run(false, ['typed', 'save', 'no-answer', 'commit', 'answer']);
  assert.equal(r.d.over, true);
});
