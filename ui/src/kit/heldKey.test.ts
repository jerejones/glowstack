// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHeldKeys } from './heldKey.ts';

test('a held key belongs to the subject it went down on', () => {
  const A = { id: 'a' };
  const B = { id: 'b' };
  const A2 = { id: 'a' }; // what took A's place when A was removed: another object
  for (const [name, steps] of [
    ['held on A: every repeat acts', [['down', A, false, true], ['down', A, true, true], ['down', A, true, true]]],
    ['first down on A, focus to B, repeat: nothing, and nothing on A again', [['down', A, false, true], ['down', B, true, false], ['down', A, true, false]]],
    ['let go, then down on B: acts', [['down', A, false, true], ['down', B, true, false], ['up'], ['down', B, false, true], ['down', B, true, true]]],
    ['A removed while held: nothing on what took its place', [['down', A, false, true], ['down', A2, true, false]]],
    ['a repeat with no first press seen here: nothing', [['down', B, true, false]]],
  ] as const) {
    const h = createHeldKeys<object>();
    steps.forEach((st, i) => {
      if (st[0] === 'up') return h.up('ArrowRight');
      assert.equal(h.down('ArrowRight', st[2], st[1]), st[3], `${name}, step ${i}`);
    });
  }
  // K2b, item 4 (review 2, N2): A, then B, then A again between two repeats, the focus changes seen as they happen:
  // the sequence ended at the first change, and coming back does not revive it; a fresh press acts.
  const f = createHeldKeys<object>();
  assert.ok(f.down('ArrowRight', false, A));
  f.moved(); // focus to B
  f.moved(); // focus back to A
  assert.equal(f.down('ArrowRight', true, A), false, 'a repeat after focus left and came back');
  f.up('ArrowRight');
  assert.ok(f.down('ArrowRight', false, A), 'a fresh press acts');
  // Each key is its own: a held Space does not end a held arrow.
  const h = createHeldKeys<object>();
  assert.ok(h.down('ArrowRight', false, A));
  assert.ok(h.down(' ', false, B));
  assert.ok(h.down('ArrowRight', true, A));
});

// K2c, after K2b review 1, M2: the rule on every shell, at the document (listenHeld): a repeat that may not act is
// stopped before anything after it (a control, the browser's default) sees it; a fresh press, and a held key where it
// went down, go on.
test('listenHeld: on another control, after A to B to A, a repeat is stopped before the control; fresh presses and a field go on', async () => {
  const { listenHeld } = await import('./heldKey.ts');
  const doc = new EventTarget();
  let focused: unknown = 'A';
  const stop = listenHeld(doc, () => focused);
  const reached: string[] = [];
  doc.addEventListener('keydown', (e) => reached.push(`${(e as Event & { key: string }).key}${(e as Event & { repeat: boolean }).repeat ? ' repeat' : ''} on ${String(focused)}`), { capture: true });
  const key = (type: string, k: string, repeat = false, extra: object = {}) => {
    const e = Object.assign(new Event(type, { cancelable: true }), { key: k, repeat, ...extra });
    doc.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const focus = (to: string) => {
    focused = to;
    doc.dispatchEvent(new Event('focusin'));
  };
  // Another control: held on A, the keyboard moved to B without a key-up: the repeat is stopped.
  assert.equal(key('keydown', 'ArrowLeft'), false);
  focus('B');
  assert.equal(key('keydown', 'ArrowLeft', true), true, 'the repeat on B is stopped');
  key('keyup', 'ArrowLeft');
  // A to B to A: the keyboard back where the key went down, before a repeat: still stopped.
  focus('A');
  assert.equal(key('keydown', 'ArrowLeft'), false);
  focus('B');
  focus('A');
  assert.equal(key('keydown', 'ArrowLeft', true), true, 'the repeat after A, B, A is stopped');
  key('keyup', 'ArrowLeft');
  // A fresh press acts; a held key in the field where it went down repeats.
  focus('field');
  assert.equal(key('keydown', 'Backspace'), false);
  assert.equal(key('keydown', 'Backspace', true), false, "a field's held key repeats where it went down");
  assert.equal(key('keydown', 'x', false, { isComposing: true }), false);
  assert.deepEqual(reached, ['ArrowLeft on A', 'ArrowLeft on A', 'Backspace on field', 'Backspace repeat on field', 'x on field'], 'nothing after the rule saw a stopped repeat');
  stop();
  assert.equal(key('keydown', 'ArrowLeft', true), false, 'stopped listening');
});
