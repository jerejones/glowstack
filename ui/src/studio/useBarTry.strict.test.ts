// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The command bar's try under StrictMode in React's development build (FX2d; found by the Workshop's thread): the app
// is mounted under <StrictMode> (main.tsx), and a development build (the Vite page dev.sh serves without --built)
// mounts each component, runs its cleanups and mounts it again. The bar's try must still hear the lock after that: a
// reading given while an end is unanswered is owed, and goes once the end is answered. (Plant: the sender made once and
// its lock's watch ended in the cleanup with no setup that begins it again, as at f98ec1a3's Studio.tsx, fails at "the
// owed reading goes when the lock lifts".)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StrictMode, act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Outcome, Pressed } from '../api/commands.ts';
import type { TryOnBar } from '../api/types.gen.ts';
import { useBarTry, type BarTry } from './useBarTry.ts';

// Just enough of a page for React DOM to mount a component that draws nothing.
const noop = () => {};
const g = globalThis as Record<string, unknown>;
const doc = { nodeType: 9, activeElement: null, addEventListener: noop, removeEventListener: noop };
g.IS_REACT_ACT_ENVIRONMENT = true;
g.window ??= { event: undefined, addEventListener: noop, removeEventListener: noop, HTMLIFrameElement: class {}, getSelection: () => null };
g.document ??= doc;
const container = () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener: noop, removeEventListener: noop }) as unknown as Element;

const look: TryOnBar = { look: 'lantern-walk', place: { targets: ['porch'], except: [] } } as TryOnBar;

function mount(strict: boolean) {
  let locked = false;
  const listeners = new Set<() => void>();
  const pressed: TryOnBar[] = [];
  let seq = 0;
  let t = 0;
  const seen: { bar: BarTry | null } = { bar: null };
  function Bar() {
    seen.bar = useBarTry({
      locked: () => (locked ? 'an end is unanswered' : null),
      watchLock: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      pace: { now: () => (t += 1000) },
      press: (v): Pressed => {
        const id = `${++seq}-bar`;
        return { id, fire: () => (pressed.push(v), { id, outcome: new Promise<Outcome>(() => {}) }) };
      },
    });
    return null;
  }
  const root: Root = createRoot(container());
  act(() => root.render(strict ? h(StrictMode, null, h(Bar)) : h(Bar)));
  const lock = (on: boolean) => {
    locked = on;
    for (const fn of [...listeners]) fn();
  };
  return { seen, root, pressed, lock, listeners };
}

for (const strict of [true, false]) {
  test(`the bar's try ${strict ? 'under StrictMode, its mount replayed' : 'with no StrictMode'}: a reading owed under the lock goes when it lifts`, () => {
    const { seen, root, pressed, lock, listeners } = mount(strict);
    assert.equal(listeners.size, 1, 'the lock watched once');
    lock(true);
    seen.bar!.show(look);
    assert.equal(pressed.length, 0, 'nothing goes while an end is unanswered');
    lock(false);
    assert.equal(pressed.length, 1, 'the owed reading goes when the lock lifts');
    act(() => root.unmount());
    assert.equal(listeners.size, 0, 'the unmount ends the watch');
  });
}
