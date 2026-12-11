// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sheet: how the phone shows a route that is a sheet: over its parent screen,
// which stays where it was. A sheet is a route, so it has a URL and the
// phone's Back closes it; so do its down arrow, Escape and a tap on the
// page above it, each by going back (router.closeTo).
//
// It is React Aria's modal: focus stays inside it and the screen under it
// is inert. Focus goes to the sheet's title when it opens and back to
// whatever opened it when it closes.
//
// It is the one sheet: every sheet the app opens is this component. Its
// panel scrolls, which makes it a Tab stop in Chrome, so it shows the warm
// ring like any other. SheetFrame draws the same panel without the modal,
// for /kit to show the sheet's look in place.

import { useEffect, useRef, type ReactNode } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { ConnectionBar, GateRegion } from '../app/LightsGate.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { WORDS } from '../words.ts';
import styles from './Sheet.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** big: its down arrow is 56 px, as every button on Calibrate's screens is (W3a). icon: a mark before the title, the chip's that opened it (FX1b, P25). */
export function Sheet({ title, icon, onClose, children, big = false }: { title: string; icon?: IconName | undefined; onClose: () => void; children: ReactNode; big?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <ModalOverlay className={cx(styles.sheet)} isOpen isDismissable onOpenChange={(open) => !open && onClose()}>
      <Modal className={cx(styles.panel)}>
        <Dialog className={cx(styles.dialog)}>
          {/* The backdrop covers the column's bar, so an open sheet says it too. */}
          <ConnectionBar shell="phone" />
          <GateRegion>
            <div className={styles.top}>
              {/* The title comes first, so Tab from it (where focus starts) reaches the down arrow drawn before it. */}
              <Heading slot="title" ref={heading} className={cx(text.d2, styles.title)} tabIndex={-1}>
                {icon && <Icon name={icon} size={26} className={styles.titleIcon} />}
                {title}
              </Heading>
              <IconButton icon="down" filled label={WORDS.close} className={cx(styles.close, big && styles.closeBig)} onPress={onClose} />
            </div>
            {children}
          </GateRegion>
        </Dialog>
      </Modal>
    </ModalOverlay>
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
