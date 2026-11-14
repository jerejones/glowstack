// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The membership boundary of a list that is written whole (decision 31's
// addendum, item 3), outside the editor's held value, on the server's list:
// its element is keyed by useWholeList's generation, so when another hand
// changes the list under a live interaction the whole editor (the strip and
// the rows, a band's color editor) remounts on the server's list, and what
// it held lapses at that unmount. An editor tells it what it sends (sent),
// so its own echo stays continuous, and what it holds (holding).

import { useRef, type ReactNode } from 'react';
import { useKeepFocus, useWholeList, type WholeList as Whole } from './members.ts';
import styles from './WholeList.module.css';

export function WholeList({ list, children }: { list: unknown; children: (w: Whole, holding: { current: () => boolean }) => ReactNode }) {
  const root = useRef<HTMLDivElement | null>(null);
  const holding = useRef<() => boolean>(() => false);
  const w = useWholeList(list, root, () => holding.current());
  // Focus after the remount (K2b, item 6): its memory is kept here, outside the keyed element, so when another hand's
  // list remounts the editor the keyboard lands on the editor's heading (or its first button), only if it was inside.
  const outer = useRef<HTMLDivElement | null>(null);
  useKeepFocus(outer, String(w.gen), () => outer.current?.querySelector<HTMLElement>('[data-list-heading]') ?? outer.current?.querySelector<HTMLElement>('button'));
  return (
    <div ref={outer} className={styles.whole}>
      <div key={w.gen} ref={root} className={styles.whole} data-whole-list={w.gen}>
        {children(w, holding)}
      </div>
    </div>
  );
}
