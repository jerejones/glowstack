// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The subject boundary (subject.ts, decision 31), rendered on the server's
// renderer: a hook asking with none open throws, naming itself; boundaries
// nest, the innermost of a kind answering useSubjectOf. That a change of id
// remounts its children is read in a browser (kit.test.mjs, the /kit
// page's Subject demo): this renderer draws once.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { keyOf, NoSubject, Subject, useSubject, useSubjectOf } from './subject.ts';

const Path = ({ who }: { who: string }) => keyOf(useSubject(who));
const Of = ({ kinds }: { kinds: string[] }) => useSubjectOf(kinds, 'Of').id;
const open = (kind: string, id: string, children: ReactNode) => h(Subject, { kind, id, children });
/** caught is what rendering threw, or null. */
const caught = (el: ReactNode): Error | null => {
  try {
    renderToString(el);
    return null;
  } catch (e) {
    return e as Error;
  }
};

test('a hook that owns a destination throws with no subject open, naming itself, in every build', () => {
  const none = caught(h(Path, { who: 'useSetting' }));
  assert.ok(none instanceof NoSubject && /^useSetting owns a destination, and no subject is open here/.test(none.message), String(none));
  const of = caught(h(Of, { kinds: ['look'] }));
  assert.ok(of instanceof NoSubject && /^Of sends to a subject of kind look, and none is open here: open it with <Subject kind="look"/.test(of.message), String(of));
  // A subject of another kind does not answer for this one.
  assert.ok(caught(open('zone', 'porch', h(Of, { kinds: ['look'] }))) instanceof NoSubject);
});

test('boundaries nest: the path names every subject open, and useSubjectOf answers with the innermost of its kinds', () => {
  assert.equal(renderToString(open('look', '7', h(Path, { who: 'x' }))), 'look:7');
  assert.equal(renderToString(open('look', '7', open('setting', 'bands', open('member', '0:3:1', h(Path, { who: 'x' }))))), 'look:7/setting:bands/member:0:3:1');
  assert.equal(renderToString(open('look', '7', open('setting', 'bands', h(Of, { kinds: ['look'] })))), '7');
  assert.equal(renderToString(open('item', 'a', open('item', 'b', h(Of, { kinds: ['edit', 'item'] })))), 'b');
  assert.equal(keyOf([{ kind: 'look', id: '7' }, { kind: 'setting', id: 'x' }]), 'look:7/setting:x');
});
