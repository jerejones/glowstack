// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A form's book under StrictMode in React's development build (FX5c review 5): the app is mounted under <StrictMode>
// (main.tsx), and a development build (the Vite page dev.sh serves without --built) mounts each component, unmounts it
// and mounts it again. The second mount must find the book live, with its drafts: a form takes typing into its draft
// and its save's answer. A real unmount still retires it for good (review 4, M1). The form here is the location's
// order: the book, then its first draft put in a layout effect if the book has none, then the draft shown. (Plant: the
// book retired in the cleanup with no setup that opens it, as at 5af66c54, fails at "the book is live".)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StrictMode, act, createElement as h, useEffect, useLayoutEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { begin, saved, send, typed } from './draft.ts';
import { useDraftBook, type DraftBook } from './draftSave.ts';

// Just enough of a page for React DOM to mount a component that draws nothing.
const noop = () => {};
const g = globalThis as Record<string, unknown>;
const doc = { nodeType: 9, activeElement: null, addEventListener: noop, removeEventListener: noop };
g.IS_REACT_ACT_ENVIRONMENT = true;
g.window ??= { event: undefined, addEventListener: noop, removeEventListener: noop, HTMLIFrameElement: class {}, getSelection: () => null };
g.document ??= doc;
const container = () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener: noop, removeEventListener: noop }) as unknown as Element;

type Book = DraftBook<string, string>;

function mount(strict: boolean) {
  const seen: { book: Book | null; setups: number } = { book: null, setups: 0 };
  function Form() {
    const book = useDraftBook<string, string>();
    const [first] = useState(() => begin<string, string>('t-where', 'as filled', 'where', 'v0'));
    useLayoutEffect(() => {
      if (!book.get('locate')) book.put('locate', first);
    }, [book, first]);
    useEffect(() => {
      seen.setups += 1;
      book.show(first.token);
    }, [book, first]);
    seen.book = book;
    return null;
  }
  const root: Root = createRoot(container());
  act(() => root.render(strict ? h(StrictMode, null, h(Form)) : h(Form)));
  return { seen, root };
}

for (const strict of [true, false]) {
  test(`a form's book ${strict ? 'under StrictMode, its mount replayed' : 'with no StrictMode'}: live after its mount, retired by its unmount`, () => {
    const { seen, root } = mount(strict);
    const book = seen.book!;
    if (strict) assert.equal(seen.setups, 2, 'React replayed the mount (the development build)');
    assert.equal(book.live, true, 'the book is live');
    const first = book.get('locate');
    assert.equal(first?.token, 't-where', 'its first draft is there');
    // Typing, a save, typing since, and the save's answer: each taken into the draft.
    const apply = book.apply('locate', 't-where');
    assert.equal(apply((d) => typed(d, 'typed'))?.value, 'typed', 'typing is taken');
    const s = send(book.get('locate')!);
    assert.equal(s.send, true);
    book.put('locate', s.draft);
    apply((d) => typed(d, 'typed since'));
    const after = apply((d) => saved(d, 'where', 'v1', 3));
    assert.deepEqual([after?.base, after?.ownAt, after?.value, after?.over], ['v1', 3, 'typed since', false], 'the answer is taken');
    assert.equal(book.showing('t-where'), true, 'it shows its draft');
    // A real unmount: retired for good, and a save still on the way changes nothing (review 4, M1).
    act(() => root.unmount());
    assert.equal(book.live, false, 'retired by the unmount');
    assert.equal(book.get('locate'), null, 'its drafts end');
    assert.equal(apply((d) => saved(d, 'where', 'v2', 4)), null, 'a save still on the way changes nothing');
    assert.equal(book.showing('t-where'), false);
  });
}
