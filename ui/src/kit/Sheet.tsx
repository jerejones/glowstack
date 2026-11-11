// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sheet: how the phone shows a route that is a sheet: over its parent screen,
// which stays where it was. A sheet is a route, so it has a URL and the
// phone's Back closes it; so do its down arrow, Escape and a tap on the
// page above it, each by going back (router.closeTo).
//
// It is a modal <dialog>: the browser keeps focus inside it and the screen
// under it inert. Focus goes to the sheet's title when it opens and back
// to whatever opened it when it closes (or the screen's heading, when it
// was opened from a link).
//
// It is the one sheet: the shell's frame, moved into the kit (F6), and
// every sheet the app opens is this component. Its panel scrolls, which
// makes it a Tab stop in Chrome, so it shows the warm ring like any other.
// SheetFrame draws the same panel without the dialog, for /kit to show the
// sheet's look in place.

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ConnectionBar, GateRegion } from '../app/LightsGate.tsx';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { WORDS } from '../words.ts';
import styles from './Sheet.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!d.open) d.showModal();
    heading.current?.focus();
    const cancel = (e: Event) => {
      e.preventDefault(); // the route closes it, so Back and Escape are the same thing
      close.current();
    };
    // The browser may close the dialog itself, without a cancel event (a
    // close request with no user activation since the last one; Android's
    // Back). The route is then still the sheet's, so close it the same way.
    // A close event queued by an earlier close() (React's development mode
    // mounts every effect twice) arrives when the dialog is open again: not
    // a close request, so it is ignored.
    const closed = () => {
      if (!d.open) close.current();
    };
    d.addEventListener('cancel', cancel);
    d.addEventListener('close', closed);
    return () => {
      d.removeEventListener('cancel', cancel);
      d.removeEventListener('close', closed);
      d.close();
      const back = opener?.isConnected && opener !== document.body ? opener : document.querySelector<HTMLElement>('[data-heading]');
      back?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.sheet}
      aria-labelledby={titleId}
      onClick={(e) => {
        // A tap on the backdrop lands on the dialog itself, outside its panel.
        if (e.target === e.currentTarget) close.current();
      }}
    >
      <div className={styles.panel}>
        {/* The modal backdrop covers the column's bar, so an open sheet says it too. */}
        <ConnectionBar shell="phone" />
        <GateRegion>
          <div className={styles.top}>
            {/* The title comes first, so Tab from it (where focus starts) reaches the down arrow drawn before it. */}
            <h2 ref={heading} id={titleId} className={cx(text.d2, styles.title)} tabIndex={-1}>
              {title}
            </h2>
            <IconButton icon="down" filled label={WORDS.close} className={styles.close} onPress={() => close.current()} />
          </div>
          {children}
        </GateRegion>
      </div>
    </dialog>
  );
}

/** SheetFrame is the sheet's panel drawn in place, not as a dialog: /kit shows it this way. */
export function SheetFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={cx(styles.panel, styles.inPlace)} aria-label={title}>
      <div className={styles.top}>
        <h3 className={cx(text.d2, styles.title)}>{title}</h3>
        <span className={styles.closeMark} aria-hidden="true">
          <Icon name="down" />
        </span>
      </div>
      {children}
    </section>
  );
}
