// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Putting a try-on on the house, and the sentence's hold on its parts
// (putting.ts, lock.ts, edits.ts), with the commands and the state the
// server would send played by the test: every answer Put on can get, in
// each order with the state; the sentence frozen from the press until the
// answer; a change's answer at its part. What the browser files checked
// case by case against a server is the rule here; tryon.test.mjs's chain
// (C1) keeps the wiring, once.

import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Commands, Outcome, Sent } from '../api/commands.ts';
import type { TryOn } from '../api/types.gen.ts';

// The page's address and history, as the router reads and moves them: the
// page starts on Looks, which is not the try-on, so "it went on" leaves the
// screen where it is until a test goes to the try-on (go).
const page = new URL('http://h/v2/looks');
const moves: string[] = [];
/** go puts the page at a path, as a load would. */
const go = (path: string) => { page.href = new URL(path, page).href; };
const g = globalThis as Record<string, unknown>;
g.location = { get href() { return page.href; }, get pathname() { return page.pathname; }, get search() { return page.search; } };
const fakeHistory = {
  state: null as unknown,
  scrollRestoration: 'auto',
  replaceState(s: unknown, _: string, url?: string) { fakeHistory.state = s; if (url) { moves.push('replace'); go(url); } },
  pushState(s: unknown, _: string, url: string) { fakeHistory.state = s; moves.push('push'); go(url); },
};
g.history = fakeHistory;
g.addEventListener = () => {};
const { startRouter } = await import('../app/router.ts');
startRouter({ baseURI: 'http://h/v2/', querySelector: () => null } as unknown as Document);

const { provideCommands } = await import('../api/client.ts');
const { store } = await import('../api/store.ts');
const { frozen, forget, putOn, putting, refusedText, shownTryOn } = await import('./putting.ts');
const { changeTryOn, lockedFor, raise } = await import('./lock.ts');
const { clearEdits, editOf, putOnHeld, refuse, saveTravelHeld, track } = await import('./edits.ts');
const { WORDS } = await import('../words.ts');
const { WORDS: TRY } = await import('./tryWords.ts');

/** The commands: each send is recorded, and its answer is the test's to give (answer). */
const sent: { name: string; args: unknown; opts: unknown; answer: (o: Outcome) => void }[] = [];
let n = 0;
let ago: number | null = null; // the stamp's age; null: no stamp (the gate shut)
const cmds: Commands = {
  floor() {},
  send(name, args, opts) {
    let answer!: (o: Outcome) => void;
    const outcome = new Promise<Outcome>((ok) => (answer = ok));
    const id = opts?.id ?? `c${++n}`;
    sent.push({ name, args, opts, answer });
    return { id, outcome } as Sent;
  },
  press() { throw new Error('not used'); },
  waiting: () => 0,
  booted: () => null,
};
provideCommands(cmds, () => (ago === null ? null : { n: 1, at: 1, ago }));

let v = 0;
const tryon = (version: string, name = 'Quiet blue'): TryOn => ({ version, looks: [{ item: 'i1', look: 'quiet-blue', name } as never], dark: null, also: null, over: null });
/** state is a state message from the server: this screen's try-on (null for none), at the next version. */
function state(t: TryOn | null) {
  v++;
  store.apply({ type: 'state', first: v === 1, v, gen: 0, epoch: 1, session: 's', screen: 's1', topics: { mine: { tryon: t, undo: null } as never }, changes: [] } as never);
  store.setStatus({ kind: 'open' });
}
const tick = () => new Promise<void>((ok) => setImmediate(() => ok()));
const done = (at: number): Outcome => ({ kind: 'done', reply: { v: at } as never });

test('Put on done, the reply before the state: putting until the state at the reply\'s version shows the try-on gone, then idle', async () => {
  state(tryon('t1'));
  putOn(tryon('t1'), false);
  assert.equal(putting().kind, 'putting');
  assert.deepEqual(sent.at(-1)!.args, { expect: 't1' }, 'the press names the version on screen');
  sent.at(-1)!.answer(done(v + 1));
  await tick();
  assert.equal(putting().kind, 'putting', 'the reply alone is not the truth');
  state(null);
  await tick();
  assert.equal(putting().kind, 'idle');
});

test('Put on done, the state before the reply: idle on the state, the late reply changes nothing', async () => {
  state(tryon('t2'));
  putOn(tryon('t2'), true);
  assert.deepEqual(sent.at(-1)!.args, { only: true, expect: 't2' });
  state(null);
  assert.equal(putting().kind, 'idle');
  sent.at(-1)!.answer(done(v));
  await tick();
  assert.equal(putting().kind, 'idle');
});

test('from the press until the answer the sentence is frozen: a second Put on and every change are refused at once, and the part says why', async () => {
  state(tryon('t3'));
  putOn(tryon('t3'), false);
  const count = sent.length;
  assert.equal(frozen(putting()), true);
  putOn(tryon('t3'), false);
  assert.equal(sent.length, count, 'no second Put on');
  assert.equal(lockedFor(), TRY.waitForIt);
  for (const part of ['look', 'place', 'time', 'bright'] as const) {
    assert.equal(changeTryOn(part, { item: 'i1', brightness: 0 } as never), false, part);
    assert.equal(editOf(part).error, TRY.notChanged(TRY.waitForIt), part);
  }
  assert.equal(sent.length, count, 'no change sent');
  sent.at(-1)!.answer({ kind: 'refused', code: 'stale', text: 'Too late.', fix: 'Try again.' });
  await tick();
  assert.equal(lockedFor(), null, 'the answer lets the sentence go');
  clearEdits();
  forget();
});

test('Put on refused: the server\'s words, and the sentence free again', async () => {
  state(tryon('t4'));
  putOn(tryon('t4'), false);
  sent.at(-1)!.answer({ kind: 'refused', code: 'stale', text: 'That change came too late, so nothing changed.', fix: 'Try again.' });
  await tick();
  const p = putting();
  assert.equal(p.kind, 'refused');
  assert.equal(refusedText(p as never, tryon('t4')), 'That change came too late, so nothing changed. Try again.');
  assert.equal(frozen(p), false);
  forget();
  assert.equal(putting().kind, 'idle', 'moving on forgets it');
});

test('"changed": "That changed." over the sentence pressed, and "Here is what it is now" only once another version is shown', async () => {
  state(tryon('t5'));
  putOn(tryon('t5'), false);
  sent.at(-1)!.answer({ kind: 'refused', code: 'changed', text: 'changed' });
  await tick();
  const p = putting();
  assert.equal(refusedText(p as never, tryon('t5')), WORDS.changed);
  assert.equal(refusedText(p as never, tryon('t6')), WORDS.changedNow);
  forget();
});

test('no answer: Checking, frozen, until the server has answered a ping sent after it; the try-on gone means it went on, still there that it did not', async () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  try {
    for (const went of [true, false]) {
      state(tryon('t7'));
      ago = null;
      putOn(tryon('t7'), false);
      sent.at(-1)!.answer({ kind: 'unconfirmed' });
      await tick();
      assert.equal(putting().kind, 'checking');
      assert.equal(frozen(putting()), true);
      mock.timers.tick(1000);
      assert.equal(putting().kind, 'checking', 'nothing heard yet: still checking');
      // the server sends every state that was pending ahead of its answer to a ping
      state(went ? null : tryon('t7'));
      if (went) {
        assert.equal(putting().kind, 'idle', 'the try-on gone from the state: it went on');
      } else {
        assert.equal(putting().kind, 'checking', 'a state alone proves nothing until a ping sent after the doubt is answered');
        ago = 100; // a ping sent 100 ms ago, after the answer was given up on, is answered
        mock.timers.tick(250);
        assert.equal(putting().kind, 'notOn');
        assert.equal(frozen(putting()), false);
        // "Try again" sends the same id, with the same version
        const id = 'c-again';
        putOn(tryon('t7'), false, id);
        assert.deepEqual([sent.at(-1)!.args, (sent.at(-1)!.opts as { id: string }).id], [{ expect: 't7' }, id]);
        sent.at(-1)!.answer(done(v + 1));
        state(null);
        await tick();
        assert.equal(putting().kind, 'idle');
      }
    }
  } finally {
    mock.timers.reset();
    ago = null;
  }
});

test('Glowstack restarted before it answered: the restart\'s state', async () => {
  state(tryon('t8'));
  putOn(tryon('t8'), false);
  sent.at(-1)!.answer({ kind: 'restarted' });
  await tick();
  assert.equal(putting().kind, 'restarted');
  forget();
  assert.equal(putting().kind, 'idle');
});

test('a change: busy until its answer; the answer that was not done is said at its part, the server\'s words or "couldn\'t confirm"', async () => {
  for (const [out, line] of [
    [done(0), null],
    [{ kind: 'refused', code: 'stale', text: 'That change came too late, so nothing changed.', fix: 'Try again.' }, 'That change came too late, so nothing changed. Try again.'],
    [{ kind: 'unconfirmed' }, TRY.editUnconfirmed],
    [{ kind: 'restarted' }, TRY.restartedPending],
  ] as [Outcome, string | null][]) {
    let answer!: (o: Outcome) => void;
    const answered = track('place', new Promise<Outcome>((ok) => (answer = ok)));
    assert.equal(editOf('place').busy, true);
    assert.equal(lockedFor(), null, 'a change does not freeze the others');
    answer(out);
    await answered;
    assert.deepEqual(editOf('place'), { busy: false, error: line }, out.kind);
  }
  refuse('time', 'not now');
  assert.equal(editOf('time').error, 'not now');
  clearEdits();
  assert.deepEqual([editOf('place').error, editOf('time').error], [null, null], 'a new try-on forgets every answer');
});

test('a change sent through the lock: the try-on change, tracked at its part', async () => {
  state(tryon('t9'));
  assert.equal(changeTryOn('bright', { item: 'i1', brightness: 0.5 } as never), true);
  const s = sent.at(-1)!;
  assert.equal(s.name, 'tryon.change');
  assert.equal(editOf('bright').busy, true);
  s.answer({ kind: 'refused', code: 'stale', text: 'No.' });
  await tick();
  await tick();
  assert.deepEqual(editOf('bright'), { busy: false, error: 'No.' });
  clearEdits();
});

test('the sentence shows the try-on pressed from the press until the answer, whatever state arrives; then the server\'s', async () => {
  state(tryon('t10', 'Quiet blue'));
  putOn(tryon('t10', 'Quiet blue'), false);
  const mine = (t: ReturnType<typeof tryon> | null) => ({ tryon: t });
  assert.equal(shownTryOn(putting(), mine(tryon('t11', 'Signal amber')))?.version, 't10', 'a newer state: still the one pressed');
  sent.at(-1)!.answer({ kind: 'refused', code: 'changed', text: 'changed' });
  await tick();
  assert.equal(shownTryOn(putting(), mine(tryon('t11', 'Signal amber')))?.version, 't11', 'answered: the server\'s');
  assert.equal(shownTryOn(putting(), mine(null)), null);
  assert.equal(shownTryOn(putting(), undefined), undefined, 'not known yet');
  forget();
});

test('it went on while the try-on or one of its sheets is on screen: Tonight, in the try-on\'s own history entry; on another screen, the screen stays', async () => {
  for (const [at, want] of [['/v2/try', '/v2/'], ['/v2/try/place', '/v2/'], ['/v2/try/time', '/v2/'], ['/v2/looks', '/v2/looks'], ['/v2/look/1', '/v2/look/1']] as [string, string][]) {
    for (const first of ['state', 'reply']) {
      go(at);
      moves.length = 0;
      state(tryon('t12'));
      putOn(tryon('t12'), false);
      if (first === 'state') {
        state(null); // the state before the reply: it went on
        assert.equal(location.pathname, want, `${at}, the state first`);
        sent.at(-1)!.answer(done(v));
        await tick();
      } else {
        sent.at(-1)!.answer(done(v + 1));
        await tick();
        assert.equal(location.pathname, at, `${at}: the reply alone moves nothing`);
        state(null);
        await tick();
      }
      assert.equal(location.pathname, want, `${at}, the ${first} first`);
      assert.deepEqual(moves, want === at ? [] : ['replace'], `${at}: the try-on's entry is replaced, so Back does not return to it`);
      assert.equal(putting().kind, 'idle');
    }
  }
  go('/v2/looks');
});

test('the raise sends what its button names: each dimmer at 0% set to the level shown, one undo group, tracked as the raise', async () => {
  const count = sent.length;
  assert.equal(raise([{ zone: 'shed', name: 'Shed', from: 0, to: 1 }, { zone: '', name: '', from: 0, to: 0.8 }] as never), true);
  const mine = sent.slice(count);
  assert.deepEqual(mine.map((c) => [c.name, c.args]), [['dimmer.set', { zone: 'shed', level: 1 }], ['dimmer.set', { zone: '', level: 0.8 }]]);
  const groups = mine.map((c) => (c.opts as { group?: string }).group);
  assert.ok(groups[0] && groups[0] === groups[1], 'one undo group');
  assert.equal(editOf('raise').busy, true);
  mine[0]!.answer(done(v));
  mine[1]!.answer({ kind: 'refused', code: 'stale', text: 'No.' });
  await tick();
  await tick();
  assert.deepEqual(editOf('raise'), { busy: false, error: 'No.' });
  // a second raise has a group of its own
  raise([{ zone: 'tower', name: 'Tower', from: 0, to: 1 }] as never);
  assert.notEqual((sent.at(-1)!.opts as { group?: string }).group, groups[0]);
  sent.at(-1)!.answer(done(v));
  await tick();
  clearEdits();
});

test('Save this travel waits while a change is unanswered, a released value still waits in the sender, or the try-on is locked (D6, review 3, M2)', () => {
  assert.equal(saveTravelHeld({ pending: false }, true, null), null, 'nothing unsettled and the sender idle: it may be pressed');
  assert.equal(saveTravelHeld({ pending: true }, true, null), TRY.waitForChange, 'a change on its way');
  assert.equal(saveTravelHeld({ pending: false }, false, null), TRY.waitForChange, 'a released value waits in the sender, not yet sent');
  assert.equal(saveTravelHeld({ pending: true }, false, TRY.waitForIt), TRY.waitForIt, 'locked: the lock says why');
});

test('Put on waits while a change to the sentence is unsettled or the sentence is locked; never while it is busy itself', () => {
  assert.equal(putOnHeld(false, { pending: false }, null), null, 'nothing unsettled: it may be pressed');
  assert.equal(putOnHeld(false, { pending: true }, null), TRY.waitForChange, 'a change on its way');
  assert.equal(putOnHeld(false, { pending: false }, TRY.waitForIt), TRY.waitForIt, 'locked: the lock says why');
  assert.equal(putOnHeld(false, { pending: true }, TRY.waitForIt), TRY.waitForIt, 'both: the lock\'s words');
  for (const [pending, lock] of [[false, null], [true, null], [false, TRY.waitForIt], [true, TRY.waitForIt]] as const) {
    assert.equal(putOnHeld(true, { pending }, lock), null, 'putting or checking: it says so itself, and is not also held');
  }
  // and from the edits' own state: a change tracked holds it until its answer
  let answer!: (o: Outcome) => void;
  const answered = track('bright', new Promise<Outcome>((ok) => (answer = ok)));
  assert.equal(putOnHeld(false, { pending: editOf('bright').busy }, lockedFor()), TRY.waitForChange);
  answer(done(0));
  return answered.then(() => {
    assert.equal(putOnHeld(false, { pending: editOf('bright').busy }, lockedFor()), null);
    clearEdits();
  });
});

// TryOn asks putOnHeld with the edits whole, as useEdits gives them: no field is picked at the call
// (a pending change dropped there was red only in a browser case before), and nothing is written in.
test('TryOn asks putOnHeld with the edits useEdits gives, whole', () => {
  const src = readFileSync(join(import.meta.dirname, '../phone/TryOn.tsx'), 'utf8');
  const calls = [...src.matchAll(/\bputOnHeld\(([^)]*)\)/g)].map((m) => m[1]);
  // Put on's, and Save's (the same rule: WP7 review 2, M2)
  assert.deepEqual(calls, ['main.busy, edits, lock', 'main.busy, edits, lock']);
  assert.equal([...src.matchAll(/\bconst edits = useEdits\(\);/g)].length, 1, 'edits are useEdits()\'s');
  assert.equal([...src.matchAll(/\bedits = /g)].length, 1, 'and nothing else is');
});
