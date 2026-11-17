// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's setSite rule (newest.ts) with the renderer played by the
// test: what the house's browser file's review 2, R2-S1 case (deleted in FX13) drove through the built
// renderer on canvases of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSites } from './newest.ts';

function rig() {
  const preparing = new Map<string, (p: string) => void>();
  const committed: string[] = [];
  const released: string[] = [];
  let gone = false;
  const sites = createSites<string, string>({
    prepare: (input) => new Promise((ok) => preparing.set(input, ok)),
    commit: (p) => committed.push(p),
    release: (p) => released.push(p),
    gone: () => gone,
  });
  /** finish lets input's preparation end, and the set waiting on it go on. */
  const finish = async (input: string) => {
    preparing.get(input)!(`built ${input}`);
    await new Promise<void>((ok) => setImmediate(ok));
  };
  return { sites, finish, committed, released, dispose: () => (gone = true) };
}

test('one set: prepared, then committed', async () => {
  const r = rig();
  void r.sites.set('a');
  await r.finish('a');
  assert.deepEqual([r.committed, r.released], [['built a'], []]);
});

test('two sets at once: only the newer is committed, whichever finishes first; the older is released', async () => {
  for (const order of [['a', 'b'], ['b', 'a']]) {
    const r = rig();
    void r.sites.set('a');
    void r.sites.set('b');
    for (const x of order) await r.finish(x);
    assert.deepEqual([r.committed, r.released], [['built b'], ['built a']], `finishing ${order.join(', then ')}`);
  }
});

test('three sets: the newest alone goes on screen', async () => {
  const r = rig();
  for (const x of ['a', 'b', 'c']) void r.sites.set(x);
  for (const x of ['c', 'a', 'b']) await r.finish(x);
  assert.deepEqual(r.committed, ['built c']);
  assert.deepEqual([...r.released].sort(), ['built a', 'built b']);
});

test('a site committed another way while a set prepares: the set is older, and released', async () => {
  const r = rig();
  void r.sites.set('a');
  r.sites.superseded();
  await r.finish('a');
  assert.deepEqual([r.committed, r.released], [[], ['built a']]);
  // a set after it is the newest again
  void r.sites.set('b');
  await r.finish('b');
  assert.deepEqual(r.committed, ['built b']);
});

test('disposed while a set prepares: nothing is committed, and what it built is released', async () => {
  const r = rig();
  void r.sites.set('a');
  r.dispose();
  await r.finish('a');
  assert.deepEqual([r.committed, r.released], [[], ['built a']]);
});
