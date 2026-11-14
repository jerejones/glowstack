// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The press's run (committed.ts, decision 34), as a table: every later event of a press runs the handler of its name
// committed then, if the instance is mounted, the permit holds and the name was offered at the down; an offer kept
// at the down is what it is given. The guard's permit (gestures.test.ts) is given here as permitted.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPressRecord } from './committed.ts';

type G = { n: number };
const make = () => createPressRecord<G>();
/** A render that reports these handlers (each recording its call) and offers, then commits. */
const commit = (r: ReturnType<typeof make>, label: string, handlers: string[], offers: Record<string, unknown> = {}, calls: string[] = []) => {
  const rec = r.render();
  for (const h of handlers) rec.handlers.set(h, ((...a: unknown[]) => calls.push(`${label}.${h}(${a.map(String).join(',')})`)) as never);
  for (const [k, v] of Object.entries(offers)) rec.offers.set(k, v);
  r.commit(rec);
  return calls;
};

test('each later event runs the handler committed now: a relative step steps from the committed value each time', () => {
  const r = make();
  const calls: string[] = [];
  commit(r, 'v10', ['step'], {}, calls);
  const g = { n: 1 };
  r.down(g);
  assert.equal(r.run(g, true, 'step', []), true);
  commit(r, 'v11', ['step'], {}, calls); // the echo committed
  r.run(g, true, 'step', []);
  assert.deepEqual(calls, ['v10.step()', 'v11.step()']);
});

const cells: { name: string; mounted: boolean; permitted: boolean; offered: boolean; ran: boolean }[] = [
  { name: 'mounted, permitted, offered at the down: runs', mounted: true, permitted: true, offered: true, ran: true },
  { name: 'gone (unmounted): nothing', mounted: false, permitted: true, offered: true, ran: false },
  { name: 'the permit void: nothing', mounted: true, permitted: false, offered: true, ran: false },
  { name: 'not offered at the down, offered since: nothing, for this press', mounted: true, permitted: true, offered: false, ran: false },
];
for (const c of cells) {
  test(`the run: ${c.name}`, () => {
    const r = make();
    const calls: string[] = [];
    commit(r, 'a', c.offered ? ['press'] : [], {}, calls);
    const g = { n: 1 };
    r.down(g);
    commit(r, 'b', ['press'], {}, calls);
    if (!c.mounted) r.unmount();
    assert.equal(r.run(g, c.permitted, 'press', ['e']), c.ran);
    assert.deepEqual(calls, c.ran ? ['b.press(e)'] : []);
  });
}

test("an offer kept at the down is what the handler is given: a switch pressed at Off turns on, whatever was drawn since", () => {
  const r = make();
  const calls: string[] = [];
  commit(r, 'off', ['change'], { change: true }, calls); // drawn Off: it offers On
  const g = { n: 1 };
  r.down(g);
  commit(r, 'on', ['change'], { change: false }, calls); // another hand turned it on while the press was down
  r.run(g, true, 'change', ['event']);
  assert.deepEqual(calls, ['on.change(true)'], 'the committed handler, given the offer kept at the down');
  // A fresh press offers what is drawn now.
  const h = { n: 2 };
  r.down(h);
  r.run(h, true, 'change', []);
  assert.deepEqual(calls.at(-1), 'on.change(false)');
});

test('a render that never commits is never seen; with no down (assistive technology) the record committed now runs', () => {
  const r = make();
  const calls: string[] = [];
  commit(r, 'shown', ['press'], {}, calls);
  const abandoned = r.render();
  abandoned.handlers.set('press', (() => calls.push('abandoned')) as never);
  const g = { n: 1 };
  r.down(g);
  r.run(g, true, 'press', []);
  r.run(null, true, 'press', []);
  r.run({ n: 9 }, true, 'press', []);
  assert.deepEqual(calls, ['shown.press()', 'shown.press()', 'shown.press()']);
});

test("a press's first down is the one kept: a second down of the same gesture after a render keeps the first's names and offers", () => {
  const r = make();
  const calls: string[] = [];
  commit(r, 'a', ['change'], { change: 'first' }, calls);
  const g = { n: 1 };
  r.down(g);
  commit(r, 'b', ['change'], { change: 'second' }, calls);
  r.down(g);
  r.run(g, true, 'change', []);
  assert.deepEqual(calls, ['b.change(first)']);
});
