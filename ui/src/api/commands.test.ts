// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { NOT_SENT, SEQ_KEY, answerOf, applied, collectPresses, createCommands, newest, randomID, type Outcome } from './commands.ts';
import type { Freshness } from './types.gen.ts';

interface Post {
  url: string;
  body: Record<string, unknown>;
  answer(status: number, data: unknown): void;
  fail(): void;
  aborted: boolean;
}

/** A stand-in server and clock: each POST waits until the test answers it. */
function rig(stamp: () => Freshness | null = () => ({ n: 4, at: 1200, ago: 30 }), stored = new Map<string, string>(), newID?: () => string) {
  const posts: Post[] = [];
  const timers: { fn: () => void; ms: number; done: boolean }[] = [];
  let ids = 0;
  const now = { boot: 'B1' };
  const cmds = createCommands({
    storage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v) },
    base: 'http://h/p/api/ui/v1/',
    stamp,
    session: () => ({ session: 'S1', epoch: 3, boot: now.boot }),
    newID: newID ?? (() => 'id' + ++ids),
    now: () => 7, // the page's clock at every press: an unconfirmed outcome says it
    fetch: (url, init) =>
      new Promise((ok, fail) => {
        const p: Post = {
          url, body: JSON.parse(init.body) as Record<string, unknown>, aborted: false,
          answer: (status, data) => ok({ ok: status >= 200 && status < 300, status, json: async () => data }),
          fail: () => fail(new Error('network')),
        };
        init.signal.addEventListener('abort', () => { p.aborted = true; fail(new Error('aborted')); });
        posts.push(p);
      }),
    setTimeout: (fn, ms) => {
      const t = { fn, ms, done: false };
      timers.push(t);
      return t;
    },
    clearTimeout: (h) => { (h as { done: boolean }).done = true; },
  });
  const fire = () => {
    for (const t of timers.splice(0)) if (!t.done) t.fn();
  };
  const post = (i: number): Post => {
    const p = posts[i];
    assert.ok(p, `post ${i} was sent`);
    return p;
  };
  const timer = (i: number) => {
    const t = timers[i];
    assert.ok(t, `timer ${i} was set`);
    return t;
  };
  return { cmds, posts, post, timer, fire, now, stored };
}

const flush = () => new Promise((ok) => setTimeout(ok, 0));

test('the floor only raises the counter, and the next press stamps above it (review 5, M2)', () => {
  // A copied tab: its counter at 3, the session's floor at 41.
  const r = rig(undefined, new Map([[SEQ_KEY, '3']]));
  r.cmds.floor(41);
  assert.equal(r.stored.get(SEQ_KEY), '41', 'kept, for a reload');
  const p = r.cmds.press('tryon.clear', {});
  assert.equal(p.id, '42-id1');
  p.fire();
  assert.equal(r.post(0).body.seq, 42);
  // A lower floor (or none) never lowers it.
  r.cmds.floor(5);
  r.cmds.floor(0);
  r.cmds.floor(Number.NaN);
  assert.equal(r.stored.get(SEQ_KEY), '42');
  r.cmds.send('tryon.clear', {});
  assert.equal(r.post(1).body.seq, 43);
  // A floor equal to the counter changes nothing; a higher one raises it again.
  r.cmds.floor(43);
  r.cmds.floor(60);
  assert.equal(r.cmds.press('tryon.clear', {}).id, '61-id3');
});

test('a command carries the session, the epoch, the stamp read at the press, a seq and an id', async () => {
  const r = rig();
  const sent = r.cmds.send('dimmer.set', { zone: 'porch', level: 0.4 }, { group: 'g1' });
  assert.equal(sent.id, '1-id1');
  assert.equal(r.posts.length, 1);
  assert.equal(r.post(0).url, 'http://h/p/api/ui/v1/do/dimmer.set');
  assert.deepEqual(r.post(0).body, {
    zone: 'porch', level: 0.4, boot: 'B1', session: 'S1', epoch: 3, fresh: { n: 4, at: 1200, ago: 30 }, seq: 1, id: '1-id1', group: 'g1',
  });
  r.post(0).answer(200, { v: 9, text: 'Phone 1 set Porch to 40%', ids: ['porch'], undo: 'Set Porch back to 100%', undo_step: '7' });
  const out = await sent.outcome;
  assert.equal(out.kind, 'done');
  assert.ok(out.kind === 'done' && applied(9, out.reply) && !applied(8, out.reply));
  r.cmds.send('undo', { step: '7' }, { confirm: true });
  assert.equal(r.post(1).body.seq, 2);
  assert.equal(r.post(1).body.step, '7');
  assert.equal(r.post(1).body.confirm, true);
});

test('a refusal is the server\'s words', async () => {
  const r = rig();
  const sent = r.cmds.send('look.take_off', { look: '3', place: 'porch' });
  r.post(0).answer(409, { error: { code: 'not_here', text: "Solid isn't on Porch." } });
  assert.deepEqual(await sent.outcome, { kind: 'refused', code: 'not_here', text: "Solid isn't on Porch." });
  const late = r.cmds.send('dimmer.set', { zone: '', level: 1 });
  r.post(1).answer(409, { error: { code: 'stale', text: 'That got here too late to be done, so nothing changed.', fix: 'Try again.' } });
  assert.deepEqual(await late.outcome, { kind: 'refused', code: 'stale', text: 'That got here too late to be done, so nothing changed.', fix: 'Try again.' });
  const badName = r.cmds.send('place.rename', { place: 'porch', name: '' });
  r.post(2).answer(400, { error: { code: 'bad_name', text: 'A name needs at least one character.' } });
  assert.deepEqual(await badName.outcome, { kind: 'refused', code: 'bad_name', text: 'A name needs at least one character.' });
  const doesntFit = r.cmds.send('travel.save', { name: 'Nowhere', def: {} });
  r.post(3).answer(422, { error: { code: 'doesnt_fit', text: "That travel doesn't fit the house." } });
  assert.deepEqual(await doesntFit.outcome, { kind: 'refused', code: 'doesnt_fit', text: "That travel doesn't fit the house." });
  const failed = r.cmds.send('dimmer.set', { zone: '', level: 1 });
  r.post(4).answer(500, { error: { code: 'failed', text: "Something went wrong in Glowstack, so that wasn't done and nothing changed." } });
  assert.deepEqual(await failed.outcome, { kind: 'refused', code: 'failed', text: "Something went wrong in Glowstack, so that wasn't done and nothing changed." });
  const notSaved = r.cmds.send('place.rename', { place: 'porch', name: 'Entry' });
  r.post(5).answer(500, { error: { code: 'not_saved', text: "That couldn't be saved, so nothing changed." } });
  assert.deepEqual(await notSaved.outcome, { kind: 'refused', code: 'not_saved', text: "That couldn't be saved, so nothing changed." });
});

test('no answer in 5 s is unconfirmed, and nothing is sent again', async () => {
  const r = rig();
  const sent = r.cmds.send('dimmer.set', { zone: 'porch', level: 0.4 });
  assert.equal(r.timer(0).ms, 5000, 'the contract: no answer in 5 s (docs/architecture.md, F5a)');
  r.fire();
  assert.deepEqual(await sent.outcome, { kind: 'unconfirmed', pressed: 7 });
  assert.ok(r.post(0).aborted);
  await flush();
  assert.equal(r.posts.length, 1, 'never sent again by itself');
  // "Try again" is the person's: the same id, a new stamp.
  const again = r.cmds.send('dimmer.set', { zone: 'porch', level: 0.4 }, { id: sent.id });
  assert.equal(r.post(1).body.id, '1-id1');
  assert.equal(r.post(1).body.seq, 1, 'Try again keeps the seq its id was made with');
  assert.equal(again.id, '1-id1');
});

test('a failed request, a server error or an answer that is not one is unconfirmed', async () => {
  const r = rig();
  const a = r.cmds.send('dimmer.set', { zone: '', level: 1 });
  r.post(0).fail();
  const b = r.cmds.send('dimmer.set', { zone: '', level: 1 });
  r.post(1).answer(502, { error: { code: 'bad_gateway', text: 'Bad gateway' } });
  const c = r.cmds.send('dimmer.set', { zone: '', level: 1 });
  r.post(2).answer(200, { hello: 1 });
  for (const s of [a, b, c]) assert.deepEqual(await s.outcome, { kind: 'unconfirmed', pressed: 7 });
  assert.equal(r.posts.length, 3);
});

test('with no stamp nothing is sent', async () => {
  const r = rig(() => null);
  const sent = r.cmds.send('quick_light', { place: 'porch', color: 'white' });
  assert.deepEqual(await sent.outcome, NOT_SENT);
  assert.equal(r.posts.length, 0);
});

test('a press is stamped when made, and sent once however often it is fired', async () => {
  let ago = 10;
  const r = rig(() => ({ n: 1, at: 100, ago }));
  const p = r.cmds.press('dimmer.set', { zone: '', level: 0.5 });
  ago = 2900;
  assert.equal(p.fire(), p.fire());
  assert.equal(r.posts.length, 1);
  assert.equal((r.post(0).body.fresh as Freshness).ago, 10);
});

test('newest: one in flight, only the newest waits, stamped at its own press', async () => {
  let ago = 0;
  const r = rig(() => ({ n: 1, at: 100, ago: ago++ }));
  const outcomes: [number, Outcome['kind']][] = [];
  const set = newest((level: number) => r.cmds.press('dimmer.set', { zone: 'porch', level }), (level, out) => outcomes.push([level, out.kind]));
  set(0.1);
  set(0.2);
  set(0.3);
  set(0.4);
  assert.equal(r.posts.length, 1);
  r.post(0).answer(200, { v: 1, text: '', ids: [], undo: null, undo_step: null });
  await flush();
  assert.equal(r.posts.length, 2);
  assert.equal(r.post(1).body.level, 0.4);
  assert.equal((r.post(1).body.fresh as Freshness).ago, 3, 'the stamp of its press, not of its send');
  assert.ok((r.post(1).body.seq as number) > (r.post(0).body.seq as number));
  r.post(1).answer(409, { error: { code: 'stale', text: 'late' } });
  await flush();
  assert.deepEqual(outcomes, [[0.1, 'done'], [0.4, 'refused']]);
  assert.equal(r.posts.length, 2, 'nothing more, and nothing again');
});

test('ids are random hex', () => {
  const a = randomID();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, randomID());
});

test('the seq goes on across a reload of the tab: it is kept with the session', () => {
  const stored = new Map<string, string>();
  const a = rig(undefined, stored);
  a.cmds.send('dimmer.set', { zone: '', level: 1 });
  a.cmds.send('dimmer.set', { zone: '', level: 1 });
  assert.equal(stored.get(SEQ_KEY), '2');
  const b = rig(undefined, stored); // the page loaded again
  b.cmds.send('dimmer.set', { zone: '', level: 0 });
  assert.equal(b.post(0).body.seq, 3);
});

test('restarted: the server\'s refusal, a restart with no answer yet, and an id from before', async () => {
  const r = rig();
  r.cmds.booted('B1');
  const a = r.cmds.send('quick_light', { place: 'porch', color: 'white' });
  r.post(0).answer(409, { error: { code: 'restarted', text: 'Glowstack restarted since that was sent.' } });
  assert.deepEqual(await a.outcome, { kind: 'restarted' });

  const done = r.cmds.send('dimmer.set', { zone: '', level: 0.5 });
  r.post(1).answer(200, { v: 3, text: '', ids: [''], undo: 'Set the whole house back to 100%', undo_step: '3' });
  await done.outcome;
  const pending = r.cmds.send('dimmer.set', { zone: '', level: 0.2 });
  assert.equal(r.cmds.booted('B1'), null, 'the same boot is no restart');
  r.now.boot = 'B2';
  assert.deepEqual(r.cmds.booted('B2'), { hadUndo: true, hadPending: true });
  assert.deepEqual(await pending.outcome, { kind: 'restarted' });
  // "Try again" with the old id sends nothing; a new press is a new command.
  const again = r.cmds.send('dimmer.set', { zone: '', level: 0.2 }, { id: pending.id });
  assert.deepEqual(await again.outcome, { kind: 'restarted' });
  assert.equal(r.posts.length, 3);
  r.cmds.send('dimmer.set', { zone: '', level: 0.2 });
  assert.equal(r.post(3).body.boot, 'B2');
  assert.deepEqual(r.cmds.booted('B3'), { hadUndo: false, hadPending: true });
});

test('an unconfirmed command is still unanswered at a restart', async () => {
  const r = rig();
  r.cmds.booted('B1');
  const s = r.cmds.send('dimmer.set', { zone: '', level: 0.2 });
  r.fire();
  assert.deepEqual(await s.outcome, { kind: 'unconfirmed', pressed: 7 });
  r.now.boot = 'B2';
  assert.deepEqual(r.cmds.booted('B2'), { hadUndo: false, hadPending: true });
});

test('Try again after other presses sends its id with its own seq, not a new one', () => {
  const r = rig();
  const first = r.cmds.send('quick_light', { place: 'porch', color: 'white' });
  r.cmds.send('dimmer.set', { zone: '', level: 1 });
  r.cmds.send('quick_light', { place: 'porch', color: 'white' }, { id: first.id });
  assert.equal(r.post(2).body.id, first.id);
  assert.equal(r.post(2).body.seq, 1);
  r.cmds.send('dimmer.set', { zone: '', level: 1 });
  assert.equal(r.post(3).body.seq, 3, 'a new press still takes the next seq');
});

test('a drag value held back at a restart is dropped, not sent with the old boot', async () => {
  const r = rig();
  r.cmds.booted('B1');
  const set = newest((level: number) => r.cmds.press('dimmer.set', { zone: '', level }));
  set(0.1);
  set(0.2); // waits behind the first
  r.now.boot = 'B2';
  r.cmds.booted('B2');
  await flush();
  assert.equal(r.posts.length, 1, 'only the first was ever sent');
});

test('S50: the presses a send made are collected by id, and the answer of one is had once it fires, never firing it', async () => {
  // Ids as a screen makes them (random): the made-up ids of the cases above are pressed there too.
  const r = rig(undefined, undefined, randomID);
  const set = newest((level: number) => r.cmds.press('dimmer.set', { zone: 'porch', level }));
  const ids = [collectPresses(() => set(0.1)), collectPresses(() => set(0.2)), collectPresses(() => set(0.3))];
  assert.deepEqual(ids.map((x) => x.length), [1, 1, 1], 'one press per value handed on, in flight or waiting');
  assert.equal(collectPresses(() => {}).length, 0);
  const [[first], [replaced], [last]] = ids as [[string], [string], [string]];
  const got: string[] = [];
  void answerOf(first).outcome.then((o) => got.push(`first ${o.kind}`));
  const gone = answerOf(replaced);
  void gone.outcome.then(() => got.push('replaced'));
  void answerOf(last).outcome.then((o) => got.push(`last ${o.kind}`));
  assert.equal(r.posts.length, 1, 'asking for an answer fires nothing');
  r.post(0).answer(200, { v: 1, text: '', ids: [], undo: null, undo_step: null });
  await flush();
  assert.equal(r.posts.length, 2, 'the newest waiting fires; the one it replaced never does');
  r.post(1).answer(409, { error: { code: 'stale', text: 'late' } });
  for (let i = 0; i < 5; i++) await flush();
  gone.cancel();
  assert.deepEqual(got, ['first done', 'last refused']);
});
