// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every save on Travel paths by every outcome (FX6c, WT4, WT31, WT33): what each says, as saveWords.test.ts holds
// Places' and the Schedule's. Done or found saved says nothing; every other outcome says what was not done or is not
// known, by name, what Glowstack has, and what is still in the form or what Try again does; never that the page "shows
// what is saved"; every apostrophe the app's. (Plant: the present one sentence for every save fails at the first row.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Known } from '../../api/client.ts';
import { pathWords, tryAgain, type PathAction } from './pathWords.ts';

const ACTIONS: PathAction[] = ['rename', 'duplicate', 'delete', 'restore', 'save', 'save.new', 'discard', 'order.up', 'order.down', 'handle'];
const OUTCOMES: Known[] = [
  { kind: 'done', reply: {} as never },
  { kind: 'saved', things: ['travel:yard-sweep-2/name'] },
  { kind: 'refused', code: 'changed', text: 'Another screen changed it first.', fix: 'Look again.' },
  { kind: 'checking' },
  { kind: 'unconfirmed' },
  { kind: 'not_known' },
  { kind: 'restarted' },
];
const names = { saved: 'Yard sweep 2', typed: 'Spare sweep' };

test('every save on Travel paths, by every outcome', () => {
  for (const a of ACTIONS) {
    for (const k of OUTCOMES) {
      const w = pathWords(a, k, names);
      const at = `${a}, ${k.kind}`;
      if (k.kind === 'done' || k.kind === 'saved') {
        assert.equal(w, null, `${at}: done says nothing`);
        continue;
      }
      assert.ok(w, `${at}: says something`);
      assert.ok(!/'/.test(w), `${at}: the app's apostrophe: ${w}`);
      assert.ok(!/shows what is saved|This shows/.test(w), `${at}: never "this shows what is saved": ${w}`);
      // By name: the path, or for a new path the name typed; a move of the handle names the move.
      const named = a === 'save.new' ? names.typed : a === 'handle' || a === 'discard' || a === 'rename' ? null : names.saved;
      if (named) assert.ok(w.includes(`“${named}”`), `${at}: names ${named}: ${w}`);
      if (k.kind === 'checking') {
        assert.match(w, /Checking…$/, `${at}: being checked`);
        continue;
      }
      if (k.kind === 'refused') assert.ok(w.includes('Another screen changed it first.') && w.includes('Look again.'), `${at}: the server's reason and fix: ${w}`);
      if (k.kind !== 'refused') assert.match(w, /couldn’t confirm|isn’t known/, `${at}: not known, said so: ${w}`);
      assert.equal(/Try again/.test(w), tryAgain(a), `${at}: Try again exactly for a press with no form: ${w}`);
    }
  }
});

test('a rename not answered names the saved name as Glowstack’s and the typed one as not confirmed and still in the field', () => {
  const w = pathWords('rename', { kind: 'not_known' }, names);
  assert.equal(w, 'We couldn’t confirm it was renamed. Glowstack has it as “Yard sweep 2”. “Spare sweep” is not confirmed: it is still in the field, and Save sends it again.');
  // Glowstack has the typed name now: that is said, and nothing is left to send.
  assert.equal(pathWords('rename', { kind: 'not_known' }, { saved: 'Spare sweep', typed: 'Spare sweep ' }), 'Glowstack has it as “Spare sweep”, the name you typed.');
  assert.equal(pathWords('rename', { kind: 'refused', code: 'name_taken', text: 'Another path is called that.' }, names), 'It was not renamed: Another path is called that. “Spare sweep” is not confirmed: it is still in the field, and Save sends it again.');
});

test('a Duplicate not answered says where the copy shows if it was made, and Try again', () => {
  assert.equal(pathWords('duplicate', { kind: 'not_known' }, names), 'We couldn’t confirm “Yard sweep 2” was copied. The list shows the copy if one was made. If there is none, Try again makes it.');
  assert.equal(pathWords('duplicate', { kind: 'restarted' }, names), 'Glowstack restarted before it answered, so it isn’t known whether “Yard sweep 2” was copied. The list shows the copy if one was made. If there is none, Try again makes it.');
});
