// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// FormFocus holds a form that is drawn only while it is open (FX6c, WT9): it takes the keyboard as it opens and gives it
// back as it goes (formFocus.ts); Escape does what its Cancel does (onEscape), unless a control in it took the key (an
// open list closes itself). It draws no box of its own.

import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useFormFocus } from './formFocus.ts';
import styles from './FormFocus.module.css';

export function FormFocus({ k, back, select = false, onEscape, children }: { k: string; back: () => HTMLElement | null | undefined; select?: boolean; onEscape?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFormFocus(ref, k, back, { select });
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !onEscape) return;
    e.preventDefault();
    onEscape();
  };
  return (
    <div ref={ref} className={styles.scope} data-form-key={k} onKeyDown={escape}>
      {children}
    </div>
  );
}
