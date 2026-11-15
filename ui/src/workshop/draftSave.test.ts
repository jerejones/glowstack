// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The draft book's lifetime (FX5c review 4, M1 and M2): what the draft table leaves to it. A form's book retires when
// the form leaves, and a save still on the way changes nothing in it after; a completion acts on the page only for the
// draft its form shows; a restart of Glowstack reaches every draft in it. (Plants: retire not ending the drafts fails
// "a retired book takes no answer"; showing ignoring the token fails "another draft is not shown".)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { begin, saved, send, typed } from './draft.ts';
import { DraftBook } from './draftSave.ts';

const sent = (book: DraftBook<string, string>, key: string) => {
  const d = send(typed(begin<string, string>(`t-${key}`, 'a', key, 'v0'), 'b')).draft;
  book.put(key, d);
  return d;
};

test('a retired book takes no answer, and shows nothing', () => {
  const book = new DraftBook<string, string>();
  const d = sent(book, 'x');
  book.show(d.token);
  assert.equal(book.showing(d.token), true);
  book.retire();
  assert.equal(book.get('x'), null, 'its drafts end');
  assert.equal(book.apply('x', d.token)((cur) => saved(cur, 'x', 'w1', 1)), null, 'a retired book takes no answer');
  assert.equal(book.showing(d.token), false, 'and shows nothing');
  book.put('y', d);
  assert.equal(book.get('y'), null, 'nor any new draft');
});

test('a completion acts on the page only for the draft its form shows', () => {
  const book = new DraftBook<string, string>();
  const a = sent(book, 'x');
  const b = sent(book, 'y');
  book.show(b.token);
  assert.equal(book.showing(a.token), false, 'another draft is not shown');
  assert.equal(book.showing(b.token), true);
  book.show(null);
  assert.equal(book.showing(b.token), false);
});

test('a restart reaches every draft in the book', () => {
  const book = new DraftBook<string, string>();
  for (const key of ['x', 'y']) {
    const d = sent(book, key);
    book.apply(key, d.token)((cur) => saved(typed(cur, 'c'), key, 'w5', 5));
  }
  assert.deepEqual([...book.all().values()].map((d) => d.ownAt), [5, 5], 'saved, waiting for lists at 5');
  book.restart();
  assert.deepEqual([...book.all().values()].map((d) => [d.ownAt, d.listed]), [[null, true], [null, true]], 'put against the new process’s lists');
});

test('a draft moved to the id it made keeps its token', () => {
  const book = new DraftBook<string, string>();
  const d = sent(book, ':new');
  book.move(':new', 'g1');
  assert.equal(book.get(':new'), null);
  assert.equal(book.get('g1')?.token, d.token);
  assert.equal(book.keyOf(d.token), 'g1');
});
