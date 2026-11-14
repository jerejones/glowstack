// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { ARRIVE_MS, keepPressed } from './keepInView.ts';

// A window and a button, as far as the keeping uses them: listeners by name, the page's scroll, scrollIntoView.
function fakes() {
  const on = new Map<string, Set<() => void>>();
  const win = {
    scrollY: 600,
    document: { body: {} },
    addEventListener: (k: string, fn: () => void) => void (on.get(k) ?? on.set(k, new Set()).get(k)!).add(fn),
    removeEventListener: (k: string, fn: () => void) => void on.get(k)?.delete(fn),
  };
  let kept = 0;
  const el = {
    dataset: {} as Record<string, string>,
    scrollIntoView: () => {
      kept++;
      win.scrollY = 900; // the keeping's own scroll
    },
  };
  const fire = (k: string) => [...(on.get(k) ?? [])].forEach((fn) => fn());
  const listening = () => [...on.values()].reduce((n, s) => n + s.size, 0);
  return { win, el, fire, listening, kept: () => kept };
}

test('the person first (R2-S1): a touch, a key or a scroll of their own from the press on, and nothing is kept', () => {
  for (const how of ['touchstart', 'keydown', 'scroll'] as const) {
    const f = fakes();
    const k = keepPressed(f.el as unknown as HTMLElement, f.win as unknown as Window);
    assert.equal(f.el.dataset.keeping, 'pending', 'marked from the press');
    if (how === 'scroll') f.win.scrollY = 610; // a finger, a wheel or the scrollbar moved the page
    f.fire(how);
    k.arrive();
    assert.equal(f.kept(), 0, `${how} before the row arrived: the page is not moved when it does`);
    assert.equal(f.el.dataset.keeping, undefined, 'and the mark is gone');
    assert.equal(f.listening(), 0, 'no listener left');
  }
});

test("the keeping keeps the control in view once the row arrives, and its own scroll is not the person's", () => {
  const f = fakes();
  const k = keepPressed(f.el as unknown as HTMLElement, f.win as unknown as Window);
  k.arrive();
  assert.equal(f.kept(), 1);
  assert.equal(f.el.dataset.keeping, 'keeping');
  f.fire('scroll'); // its own scroll, to 900
  assert.equal(f.el.dataset.keeping, 'keeping', 'still keeping after its own scroll');
  f.win.scrollY = 300;
  f.fire('scroll'); // then the person's
  assert.equal(f.el.dataset.keeping, undefined, 'the person took over');
  k.end();
});

test('refused, nothing kept; done with no row arriving, it ends after its wait', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const f = fakes();
    const refused = keepPressed(f.el as unknown as HTMLElement, f.win as unknown as Window);
    refused.end();
    refused.arrive();
    assert.equal(f.kept(), 0, 'refused: nothing is kept');
    const g = fakes();
    const k = keepPressed(g.el as unknown as HTMLElement, g.win as unknown as Window);
    k.done();
    mock.timers.tick(ARRIVE_MS + 1);
    assert.equal(g.el.dataset.keeping, undefined, 'no row in time: ended');
    k.arrive();
    assert.equal(g.kept(), 0, 'and a row arriving after it moves nothing');
  } finally {
    mock.timers.reset();
  }
});
