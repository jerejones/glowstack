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

import { useEffect, useId, useRef, type ReactNode, useLayoutEffect } from 'react';
import { ConnectionBar, GateRegion } from '../app/LightsGate.tsx';
import { followDialog } from './dialog.ts';
import { Icon, type IconName } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { WORDS } from '../words.ts';
import styles from './Sheet.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** big: its down arrow is 56 px, as every button on Calibrate's screens is (W3a). icon: a mark before the title, the chip's that opened it (FX1b, P25). */
export function Sheet({ title, icon, onClose, children, big = false }: { title: string; icon?: IconName | undefined; onClose: () => void; children: ReactNode; big?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });

  // Open, focus, the route's close on cancel or the browser's own close, and focus back: followDialog.
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return followDialog(d, {
      title: heading.current,
      opener,
      page: document.body,
      heading: () => document.querySelector<HTMLElement>('[data-heading]'),
      close: () => close.current(),
    });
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
              {/* A sheet opened from a chip with a mark of its own carries it (the Dimmers': FX1b, P25). */}
              {icon && <Icon name={icon} size={26} className={styles.titleIcon} />}
              {title}
            </h2>
            <IconButton icon="down" filled label={WORDS.close} className={cx(styles.close, big && styles.closeBig)} onPress={() => close.current()} />
          </div>
          {children}
        </GateRegion>
      </div>
    </dialog>
  );
}

/** SheetFrame is the sheet's panel drawn in place, not as a dialog: /kit shows it this way. */
export function SheetFrame({ title, icon, children }: { title: string; icon?: IconName | undefined; children: ReactNode }) {
  return (
    <section className={cx(styles.panel, styles.inPlace)} aria-label={title}>
      <div className={styles.top}>
        <h3 className={cx(text.d2, styles.title)}>
          {icon && <Icon name={icon} size={26} className={styles.titleIcon} />}
          {title}
        </h3>
        <span className={styles.closeMark} aria-hidden="true">
          <Icon name="down" />
        </span>
      </div>
      {children}
    </section>
  );
}
