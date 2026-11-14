// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The membership boundary of a list that is written whole (decision 31's
// addendum, item 3; decision 34), outside the editor's held value: its
// element is keyed by useWholeList's generation, so when the server lists
// another hand's write of the list the whole editor (the strip and the
// rows, a band's color editor) remounts on the server's list, and what it
// held lapses at that unmount. It is told which setting it is (the key, of
// the look its subject is: useListThings), never a value to compare: who
// wrote the list is the server's to say.

import { useRef, type ReactNode } from 'react';
import { useKeepFocus, useListThings, useWholeList, type Attribution } from './members.ts';
import styles from './WholeList.module.css';

/** setting is the list's key; things, given only by a stand-in server (/kit's), names it instead; from says who wrote. */
export function WholeList({ setting, top = false, things: named, from, children }: { setting: string; top?: boolean; things?: readonly string[]; from?: Attribution; children: ReactNode }) {
  const root = useRef<HTMLDivElement | null>(null);
  const subjects = useListThings(setting, top);
  const things = named ?? subjects;
  const w = useWholeList(things, root, undefined, from);
  // Focus after the remount (K2b, item 6): its memory is kept here, outside the keyed element, so when another hand's
  // list remounts the editor the keyboard lands on the editor's heading (or its first button), only if it was inside.
  const outer = useRef<HTMLDivElement | null>(null);
  useKeepFocus(outer, String(w.gen), () => outer.current?.querySelector<HTMLElement>('[data-list-heading]') ?? outer.current?.querySelector<HTMLElement>('button'));
  return (
    <div ref={outer} className={styles.whole}>
      <div key={w.gen} ref={root} className={styles.whole} data-whole-list={w.gen}>
        {children}
      </div>
    </div>
  );
}
