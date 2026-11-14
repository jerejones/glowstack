// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule for decision 31 (subjects.ts), each form tried with a planted program.

import test from 'node:test';
import assert from 'node:assert/strict';
import { subjectProblems } from './subjects.ts';
import { parseTrees } from './ast.ts';

const HOOKS = { 'src/phone/useEdit.ts useEdit': 'a look' };
const check = (files: Record<string, string>, subjects: Record<string, string> = {}, hooks: Record<string, string> = HOOKS) =>
  subjectProblems(new Map(parseTrees(Object.entries(files)).map((t) => [t.file, t])), hooks, {}, subjects).join('\n');
const SENDER = "import { createSender } from '../api/sender.ts';\nimport { useSubjectOf } from '../kit/subject.ts';\n";

test('a sender is made only by a listed sender hook that asks for its subject and takes no id', () => {
  const good = `${SENDER}export function useEdit() { const { id } = useSubjectOf(['look'], 'useEdit'); return createSender(() => ({ id, fire: () => null as never })); }`;
  assert.equal(check({ 'src/phone/useEdit.ts': good }), '');
  // Its id from a prop (the review 8, M1 form): a parameter named for a destination.
  assert.match(check({ 'src/phone/useEdit.ts': `${SENDER}export function useEdit(id: string) { useSubjectOf(['look'], 'useEdit'); return createSender(() => ({ id, fire: () => null as never })); }` }), /takes its destination as a parameter \(id\)/);
  assert.match(check({ 'src/phone/useEdit.ts': `${SENDER}export function useEdit({ look }: { look: string }) { useSubjectOf(['look'], 'x'); return createSender(() => ({ id: look, fire: () => null as never })); }` }), /parameter \(look\)/);
  // No subject asked.
  assert.match(check({ 'src/phone/useEdit.ts': `${SENDER}export function useEdit() { return createSender(() => ({ id: '', fire: () => null as never })); }` }), /does not ask for its subject/);
  // A sender made anywhere else.
  assert.match(check({ 'src/phone/useEdit.ts': good, 'src/phone/Other.tsx': `${SENDER}export function Other() { const s = createSender(() => ({ id: '', fire: () => null as never })); return null; }` }), /createSender in Other: a sender is made only by a listed sender hook/);
  // A listing with no sender is stale.
  assert.match(check({ 'src/phone/useEdit.ts': 'export const x = 1;' }), /useEdit is listed, and makes no sender/);
});

test('every <Subject> site is listed with what its id is; a new one fails until listed; a stale listing fails', () => {
  const site = "import { Subject } from '../kit/subject.ts';\nexport function S({ id }: { id: string }) { return <Subject kind=\"look\" id={id}><div /></Subject>; }";
  assert.match(check({ 'src/phone/S.tsx': site }, {}, {}), /a <Subject> site not listed \(src\/phone\/S.tsx look id\)/);
  assert.equal(check({ 'src/phone/S.tsx': site }, { 'src/phone/S.tsx look id': 'the route\'s look' }, {}), '');
  assert.match(check({ 'src/phone/S.tsx': 'export const x = 1;' }, { 'src/phone/S.tsx look id': 'x' }, {}), /SUBJECTS lists src\/phone\/S.tsx look id, and no such site/);
  // A boundary whose key is removed (its id another expression, or none): another listing, so it fails.
  assert.match(check({ 'src/phone/S.tsx': site.replace('id={id}', 'id="x"') }, { 'src/phone/S.tsx look id': 'x' }, {}), /a <Subject> site not listed \(src\/phone\/S.tsx look "x"\)/);
});

test("a kit list's row is not keyed by its index alone, when it can hold a press; a plain element may be", () => {
  const rows = (key: string) => `export function Rows({ xs }: { xs: number[] }) { return <div>{xs.map((x, i) => <div key={${key}}><Stepper value={x} /></div>)}</div>; }`;
  assert.match(check({ 'src/kit/Rows.tsx': rows('i') }, {}, {}), /key=\{i\}: a row keyed by its index alone/);
  assert.equal(check({ 'src/kit/Rows.tsx': rows('members.key(xs.length, i)') }, {}, {}), '');
  assert.equal(check({ 'src/kit/Strip.tsx': 'export function Strip({ xs }: { xs: number[] }) { return <div>{xs.map((x, i) => <span key={i} data-band={i} />)}</div>; }' }, {}, {}), '', 'a span drawn, holding nothing');
  assert.match(check({ 'src/kit/Strip.tsx': 'export function Strip({ xs, f }: { xs: number[]; f: () => void }) { return <div>{xs.map((x, i) => <span key={i} onClick={f} />)}</div>; }' }, {}, {}), /key=\{i\}/);
  // Outside the kit, the rule does not look (a screen's own lists are keyed by their ids).
  assert.equal(check({ 'src/phone/Rows.tsx': rows('i') }, {}, {}), '');
});
