// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The page's events handed to the link and the frames (pageEvents.ts):
// what timing.test.mjs (deleted) fired at a page in a browser, at stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { followPage } from './pageEvents.ts';

function page(state = 'visible') {
  const on = new Map<string, (() => void)[]>();
  const target = () => ({ addEventListener: (type: string, fn: () => void) => on.set(type, [...(on.get(type) ?? []), fn]) });
  const doc = { visibilityState: state, ...target() };
  const win = target();
  const calls: string[] = [];
  followPage({ doc, win }, { wake: () => calls.push('wake'), nudge: () => calls.push('nudge') }, { setHidden: (h) => calls.push(h ? 'hidden' : 'shown') });
  const fire = (type: string) => {
    for (const fn of on.get(type) ?? []) fn();
  };
  return { doc, calls, fire, on };
}

test('the frames start as the page is: shown asks for them, hidden for none', () => {
  assert.deepEqual(page('visible').calls, ['shown']);
  assert.deepEqual(page('hidden').calls, ['hidden']);
});

test('shown again, pageshow and resume wake the link; online nudges it; hidden only stops the frames', () => {
  const p = page();
  p.calls.length = 0;
  p.doc.visibilityState = 'hidden';
  p.fire('visibilitychange');
  assert.deepEqual(p.calls, ['hidden'], 'hidden: no frames, and nothing to prove yet');
  p.doc.visibilityState = 'visible';
  p.fire('visibilitychange');
  assert.deepEqual(p.calls, ['hidden', 'shown', 'wake'], 'shown: frames again, and the link is unproven');
  p.calls.length = 0;
  p.fire('pageshow');
  p.fire('resume');
  p.fire('online');
  assert.deepEqual(p.calls, ['wake', 'wake', 'nudge']);
});

test('each event is listened to where the page sends it: visibility and resume on the document, pageshow and online on the window', () => {
  const p = page();
  assert.deepEqual([...p.on.keys()].sort(), ['online', 'pageshow', 'resume', 'visibilitychange']);
  // the document's and the window's are kept apart: a page fires pageshow and online at the window only
  const doc = new Set<string>();
  const win = new Set<string>();
  followPage({ doc: { visibilityState: 'visible', addEventListener: (t: string) => doc.add(t) }, win: { addEventListener: (t: string) => win.add(t) } }, { wake() {}, nudge() {} }, { setHidden() {} });
  assert.deepEqual([[...doc].sort(), [...win].sort()], [['resume', 'visibilitychange'], ['online', 'pageshow']]);
});
