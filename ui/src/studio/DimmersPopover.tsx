// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Dimmers at a desk (D3b; p-dimmers drawn as a popover): the stack's
// "Dimmers · 100%" button, at the end of its title as d-studio draws it,
// opens the five strips of the phone's sheet (app/Dimmers.tsx): the whole
// house, then each zone. Its address is /dimmers, as on the phone.
//
// A dimmer is a house command, not a try-on: a strip acts on the house at
// once (dimmer.set, through the one sender, app/useLive.ts) and leaves
// what this screen tries on, and its lock, alone. The popover is an open
// menu for the keys (keys.ts's 'menu' row, data-popover): every key is its
// own; Enter and Escape close it, and neither Enter nor Space there puts on
// what is waiting.

import { useRef, type KeyboardEvent } from 'react';
import { Dialog, Popover } from 'react-aria-components';
import { Dimmers } from '../app/Dimmers.tsx';
import { GateRegion } from '../app/LightsGate.tsx';
import { Button } from '../kit/Button.tsx';
import { WORDS } from './words.ts';
import styles from './DimmersPopover.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function DimmersPopover({ label, open, onOpen, onClose }: { label: string; open: boolean; onOpen: () => void; onClose: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  // Enter closes it, as Escape does: a strip has no Enter of its own, and nothing here puts on what is waiting.
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      onClose();
    }
  };
  return (
    <>
      <Button tone="quiet" size="sm" icon="sun" trail="right" buttonRef={button} className={styles.button} opens="dialog" onPress={onOpen}>
        {label}
      </Button>
      {open && (
        <Popover triggerRef={button} isOpen onOpenChange={(o) => !o && onClose()} placement="top end" offset={8} className={cx(styles.popover)} data-popover data-dimmers-popover>
          <Dialog aria-labelledby="dimmers-title" className={cx(styles.dialog)}>
            {/* Its keys: Enter closes it (the dialog's own Escape does too). */}
            <div onKeyDown={key}>
            <GateRegion>
              <h2 id="dimmers-title" className={cx(text.h, styles.title)}>
                {WORDS.dimmersTitle}
              </h2>
              <Dimmers />
            </GateRegion>
            </div>
          </Dialog>
        </Popover>
      )}
    </>
  );
}
