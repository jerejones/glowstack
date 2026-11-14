// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule for decision 31 (subjects.ts), each form tried with a planted program.

import test from 'node:test';
import assert from 'node:assert/strict';
import { subjectProblems } from './subjects.ts';
import { parseTrees } from './ast.ts';

const HOOKS = { 'src/phone/useEdit.ts useEdit': 'a look' };
const check = (files: Record<string, string>, subjects: Record<string, string> = {}, hooks: Record<string, string> = HOOKS, commands: Record<string, string> = {}) =>
  subjectProblems(new Map(parseTrees(Object.entries(files)).map((t) => [t.file, t])), hooks, {}, subjects, commands).join('\n');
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

test("review 1, S1: a sender hook's destination is the subject's value, whatever its parameters are called", () => {
  // The reviewer's plant: the id under another name, the subject asked for and not used.
  const renamed = `${SENDER}export function useEdit({ id: destination }: { id: string }) { useSubjectOf(['look'], 'useEdit'); return createSender(() => ({ id: destination, fire: () => null as never })); }`;
  const problems = check({ 'src/phone/useEdit.ts': renamed });
  assert.match(problems, /takes its destination as a parameter \(id\)/, 'read by the property it destructures, under any name it is bound to');
  assert.match(problems, /its sender's press does not name the subject it asked for/);
  // Asked for and used through a derived name: passes.
  assert.equal(check({ 'src/phone/useEdit.ts': `${SENDER}export function useEdit() { const open = useSubjectOf(['edit', 'item'], 'x'); const target = open.kind === 'edit' ? { edit: open.id } : { item: open.id }; return createSender(() => ({ id: '', fire: () => null as never, ...target })); }` }), '');
});

test("decision 31's addendum, item 1: a command a component sends names its destination from its subject, or is listed with why", () => {
  const ACT = "import { act } from '../api/client.ts';\nimport { useSubjectOf } from '../kit/subject.ts';\n";
  // A place's quick light from its prop (the reviewer's M1 form): fails.
  assert.match(check({ 'src/phone/P.tsx': `${ACT}export function P({ place }: { place: string }) { const go = () => act('quick_light', { place, color: 'white' }); return null; }` }, {}, {}), /quick_light in P: a command names its destination from its subject/);
  // From its subject, in a callback inside the component: passes.
  assert.equal(check({ 'src/phone/P.tsx': `${ACT}export function P() { const { id: place } = useSubjectOf(['place'], 'P'); const go = () => act('quick_light', { place, color: 'white' }); return null; }` }, {}, {}), '');
  // The subject's name as an object's key, another value under it: fails (it names nothing of the subject).
  assert.match(check({ 'src/phone/P.tsx': `${ACT}export function P({ name }: { name: string }) { const { id: place } = useSubjectOf(['place'], 'P'); const go = () => act('quick_light', { place: name, color: 'white' }); return null; }` }, {}, {}), /quick_light in P/);
  // The subject asked for, a prop used: fails.
  assert.match(check({ 'src/phone/P.tsx': `${ACT}export function P({ other }: { other: string }) { useSubjectOf(['place'], 'P'); const go = () => act('quick_light', { place: other }); return null; }` }, {}, {}), /quick_light in P/);
  // A press given to useLive names the id useLive gives it.
  assert.equal(check({ 'src/phone/D.tsx': "import { press } from '../api/client.ts';\nexport function D() { const l = useLive(['zone'], 1, (v, g, zone) => press('dimmer.set', { zone, level: v })); return null; }" }, {}, {}), '');
  assert.match(check({ 'src/phone/D.tsx': "import { press } from '../api/client.ts';\nexport function D({ row }: { row: { zone: string } }) { const l = useLive(['zone'], 1, (v, g) => press('dimmer.set', { zone: row.zone, level: v })); return null; }" }, {}, {}), /dimmer.set in D/);
  // Listed with why: passes; a stale listing fails.
  const undo = `${ACT}export function U() { const go = () => act('undo', { step: 1 }); return null; }`;
  assert.equal(check({ 'src/app/U.tsx': undo }, {}, {}, { 'src/app/U.tsx undo U': 'the step shown' }), '');
  assert.match(check({ 'src/app/U.tsx': 'export const x = 1;' }, {}, {}, { 'src/app/U.tsx undo U': 'x' }), /COMMANDS lists src\/app\/U.tsx undo U, and no such command/);
  // A drag's own act (a context's method), not the transport: not read.
  assert.equal(check({ 'src/kit/drag.ts': 'export function d(ctx: { act(a: string): void }) { ctx.act(\'move\'); }' }, {}, {}), '');
});

test("K2b, item 5 (review 2, S1, plants.ts): each destination a command writes is the subject's, and a reassigned name is no subject's", () => {
  const ACT = "import { act } from '../api/client.ts';\nimport { useSubjectOf } from '../kit/subject.ts';\n";
  // mixed: the look from its subject, the place from the route.
  assert.match(check({ 'src/phone/C.tsx': `${ACT}export function C({ m }: { m: { params: { place: string } } }) { const { id } = useSubjectOf(['look'], 'C'); const go = () => act('look.take_off', { look: id, place: m.params.place }); return null; }` }, {}, {}), /look.take_off in C/);
  // rebound: a name from the subject, then reassigned from a prop.
  assert.match(check({ 'src/phone/C.tsx': `${ACT}export function C({ look }: { look: string }) { const { id } = useSubjectOf(['look'], 'C'); let destination = id; destination = look; const go = () => act('look.take_off', { look: destination }); return null; }` }, {}, {}), /look.take_off in C/);
  // Both destinations from their subjects: passes; a value (a look's new place) is not a destination.
  assert.equal(check({ 'src/phone/C.tsx': `${ACT}export function C() { const { id: look } = useSubjectOf(['look'], 'C'); const { id: place } = useSubjectOf(['place'], 'C'); const go = () => act('look.take_off', { look, place }); return null; }` }, {}, {}), '');
  assert.equal(check({ 'src/phone/C.tsx': `${ACT}export function C({ to }: { to: string }) { const { id } = useSubjectOf(['look'], 'C'); const go = () => act('look.change', { look: id, place: { targets: [to], except: [] } }); return null; }` }, {}, {}), '');
  // A choice between two objects: each branch's destinations.
  assert.match(check({ 'src/phone/C.tsx': `${ACT}export function C({ other }: { other: string }) { const { id: item } = useSubjectOf(['item'], 'C'); const go = (r: boolean) => act('looks.save', r ? { item, replace: other } : { item }); return null; }` }, {}, {}), /looks.save in C/);
});

// K2c, after K2b review 1, S1 (reviewer-plants.ts): what the rule cannot prove, it refuses.
test('K2c, S1: an id through a helper, a spread that may overwrite a destination, and a name made from a reassigned one are refused', () => {
  const ACT = "import { act } from '../api/client.ts';\nimport { useSubjectOf } from '../kit/subject.ts';\n";
  const control = (body: string) => ({ 'src/phone/Test.tsx': `${ACT}export function Control({ prop }: { prop: string }) { const { id } = useSubjectOf(['look'], 'Control'); ${body}; return null; }` });
  const refused = /look.take_off in Control/;
  // The reviewer's three, accepted by K2b's rule: each refused now.
  assert.match(check(control('const through = (x: string) => prop; const destination = through(id); const go = () => act("look.take_off", { look: destination })'), {}, {}), refused, 'helper');
  assert.match(check(control('const extra = { look: prop }; const go = () => act("look.take_off", { look: id, ...extra })'), {}, {}), refused, 'spread after the destination');
  assert.match(check(control('let x = id; x = prop; const y = x; const go = () => act("look.take_off", { look: y })'), {}, {}), refused, 'a name made from a reassigned one');
  // And the reviewer's first two, still refused.
  assert.match(check(control('const go = () => act("look.take_off", { look: id, place: prop })'), {}, {}), refused, 'mixed');
  assert.match(check(control('let destination = id; destination = prop; const go = () => act("look.take_off", { look: destination })'), {}, {}), refused, 'rebound');
  // A spread that cannot overwrite (before the destination), and a name made from the subject without a call, pass.
  assert.equal(check(control('const extra = { note: prop }; const go = () => act("look.take_off", { ...extra, look: id })'), {}, {}), '', 'a spread before the destination');
  assert.equal(check(control('const destination = id; const go = () => act("look.take_off", { look: destination })'), {}, {}), '', 'a name made from the subject');
  // A destination only from a spread, or an argument not written as an object, cannot be read: refused.
  assert.match(check(control('const go = (more: object) => act("look.take_off", { ...more })'), {}, {}), refused, 'the destination only in a spread it cannot read');
  assert.match(check(control('const go = (more: object) => act("look.take_off", { look: id, ...more })'), {}, {}), refused, 'a spread it cannot read, after the destination');
  assert.equal(check(control('const extra = { look: id }; const go = () => act("look.take_off", { ...extra })'), {}, {}), '', "a const's object is read: its destination is the subject's");
  assert.equal(check(control('const go = (c: boolean) => act("look.take_off", { look: id, ...(c ? { for: 1 } : {}) })'), {}, {}), '', 'a choice of objects written there is read: no destination in it');
  assert.match(check(control('const args = { look: id }; const go = () => act("look.take_off", args)'), {}, {}), refused, 'an argument not written as an object');
});

// K2d, after K2c review 1, S1 (reviewer-plants.ts): a destination's value is proven or refused.
test('K2d, S1: a destination given by a call, a choice with another value, or an object changed after it is made is refused', () => {
  const ACT = "import { act } from '../api/client.ts';\nimport { useSubjectOf } from '../kit/subject.ts';\n";
  const control = (body: string) => ({ 'src/phone/Test.tsx': `${ACT}export function Control({ prop }: { prop: string }) { const { id } = useSubjectOf(['look'], 'Control'); const open = useSubjectOf(['look'], 'Control'); ${body}; return null; }` });
  const refused = /look.take_off in Control/;
  // The reviewer's three.
  assert.match(check(control('const through = (x: string) => prop; const go = () => act("look.take_off", { look: through(id) })'), {}, {}), refused, 'a call');
  assert.match(check(control('const go = () => act("look.take_off", { look: prop ? prop : id })'), {}, {}), refused, 'a choice with another value');
  assert.match(check(control('const extra = { look: id }; extra.look = prop; const go = () => act("look.take_off", { ...extra })'), {}, {}), refused, 'an object written after it is made');
  // And their kin: an object handed to a function (which may change it), a member counted, a template.
  assert.match(check(control('const extra = { look: id }; Object.assign(extra, { look: prop }); const go = () => act("look.take_off", { ...extra })'), {}, {}), refused, 'an object handed to a function');
  assert.match(check(control('const go = () => act("look.take_off", { look: `${prop}${id}` })'), {}, {}), refused, 'a template with another value in it');
  assert.equal(check(control('const go = () => act("look.take_off", { look: `e${id}` })'), {}, {}), '', 'a template of the subject alone');
  // Proven: a subject name, a member of one, a choice of two of them, an object only spread.
  assert.equal(check(control('const go = () => act("look.take_off", { look: open.id })'), {}, {}), '', 'a member of a subject');
  assert.equal(check(control('const go = (c: boolean) => act("look.take_off", { look: c ? id : open.id })'), {}, {}), '', 'a choice of two subject values');
  assert.equal(check(control('const extra = { look: id }; const go = () => act("look.take_off", { ...extra })'), {}, {}), '', 'an object only spread');
});

// K2d review 1, S1 (reviewer-subjects.ts): a name derived from the subject by the same proof a destination takes,
// recursively, never by containing a subject name.
test('K2d review 1, S1: an alias is the subject\'s only by the proof: a choice with another value, a template with one, a member of an object holding one, are not', () => {
  const ACT = "import { act } from '../api/client.ts';\nimport { useSubjectOf } from '../kit/subject.ts';\n";
  const control = (body: string) => ({ 'src/phone/Test.tsx': `${ACT}export function Control({ prop }: { prop: string }) { const { id } = useSubjectOf(['look'], 'Control'); const open = useSubjectOf(['look'], 'Control'); ${body}; return null; }` });
  const refused = /look.take_off in Control/;
  // The reviewer's three.
  assert.match(check(control('const target = prop ? prop : id; const go = () => act("look.take_off", { look: target })'), {}, {}), refused, 'a choice with another value');
  assert.match(check(control('const target = `${prop}${id}`; const go = () => act("look.take_off", { look: target })'), {}, {}), refused, 'a template with another value');
  assert.match(check(control('const both = { id, wrong: prop }; const target = both.wrong; const go = () => act("look.take_off", { look: target })'), {}, {}), refused, 'a member of an object holding another value');
  // The proof, recursively: an alias of an alias, a member of a proven object, an object only spread, the place
  // picker's choice of the subject's or nothing, the show editor's object with another value spread in before it.
  assert.equal(check(control('const a = id; const b = a; const go = () => act("look.take_off", { look: b })'), {}, {}), '', 'an alias of an alias');
  assert.equal(check(control('const both = { look: open.id }; const target = both.look; const go = () => act("look.take_off", { look: target })'), {}, {}), '', 'a member of a proven object');
  assert.equal(check(control('const target = prop ? (open?.id ?? "") : ""; const go = () => act("look.take_off", { look: target })'), {}, {}), '', "the subject's or nothing");
  assert.match(check(control('const both = { id }; both.id = prop; const target = both.id; const go = () => act("look.take_off", { look: target })'), {}, {}), refused, 'a proven object changed after it is made');
});

// K2d review 3, S1: a binding, not a spelling. A destructuring write is a write, and a nested block's name of the
// same spelling is another binding.
test("K2d review 3, S1: the proof follows bindings: a destructuring write unmakes a subject's name, a block's own name is not the outer one's", () => {
  const ACT = "import { act } from '../api/client.ts';\nimport { useSubjectOf } from '../kit/subject.ts';\n";
  const control = (body: string) => ({ 'src/phone/Test.tsx': `${ACT}export function Control({ prop, xs }: { prop: string; xs: string[] }) { const { id } = useSubjectOf(['look'], 'Control'); ${body}; return null; }` });
  const refused = /look.take_off in Control/;
  // The reviewer's two.
  assert.match(check(control('let target = id; ({ target } = { target: prop }); const go = () => act("look.take_off", { look: target })'), {}, {}), refused, 'a destructuring write');
  assert.match(check(control('const target = id; { const target = prop; const go = () => act("look.take_off", { look: target }); }'), {}, {}), refused, "a block's own target");
  // Their kin: an array's destructuring write, a renamed one, ++, a for-of's target.
  assert.match(check(control('let target = id; [target] = [prop]; const go = () => act("look.take_off", { look: target })'), {}, {}), refused, "an array's destructuring write");
  assert.match(check(control('let target = id; ({ other: target } = { other: prop }); const go = () => act("look.take_off", { look: target })'), {}, {}), refused, 'a renamed destructuring write');
  assert.match(check(control('let target = id; for (target of xs) {} const go = () => act("look.take_off", { look: target })'), {}, {}), refused, "a for-of's target");
  // Allowed: the outer subject name read inside a block, and a block's own name made from the subject.
  assert.equal(check(control('const target = id; { const go = () => act("look.take_off", { look: target }); }'), {}, {}), '', 'the outer name, read in a block');
  assert.equal(check(control('const target = prop; { const target = id; const go = () => act("look.take_off", { look: target }); }'), {}, {}), '', "a block's own name from the subject");
  assert.equal(check(control('const go = () => !id || act("look.take_off", { look: id })'), {}, {}), '', 'a test of it writes nothing');
});
