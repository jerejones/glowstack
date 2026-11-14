// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Dimmers at a desk (D3b; p-dimmers drawn as a popover): the stack's
// "Dimmers · 100%" button, at the end of its title as d-studio draws it,
// opens the five strips of the phone's sheet (app/Dimmers.tsx): the whole
// house, then each zone. Its address is /dimmers, as on the phone.
//
// It is a native modal <dialog>, placed by its button, as the phone's
// sheet is a native dialog (phone/Sheet.tsx): the page under it is inert
// while it is open, Escape closes it natively, and a press on its backdrop
// closes it; nothing else does (a popover that closed itself on a focus
// change would leave its address open with nothing shown).
//
// A dimmer is a house command, not a try-on: a strip acts on the house at
// once (dimmer.set, through the one sender, app/useLive.ts) and leaves
// what this screen tries on, and its lock, alone. It is an open menu for
// the keys (keys.ts's 'menu' row: dialog[open]): every key is its own;
// Enter and Escape close it, and neither Enter nor Space there puts on
// what is waiting.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Dimmers } from '../app/Dimmers.tsx';
import { GateRegion } from '../app/LightsGate.tsx';
import { Button } from '../kit/Button.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { vars } from '../styles/vars.ts';
import { WORDS } from './words.ts';
import styles from './DimmersPopover.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function DimmersPopover({ label, open, onOpen, onClose }: { label: string; open: boolean; onOpen: () => void; onClose: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  // Where it sits: its right edge on the button's, above the button down from the house's key and count, or below it
  // over the stack where there is more room (S24: it never covers the key or the count it changes); no taller than
  // that room (it scrolls).
  const [at, setAt] = useState<{ right: number; top: number | null; bottom: number | null; room: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = button.current?.getBoundingClientRect();
      if (!r) return;
      const keys = document.querySelector('[data-house-keyline]')?.getBoundingClientRect();
      const above = r.top - 8 - Math.max(16, keys ? keys.bottom + 8 : 16);
      const below = innerHeight - 16 - (r.bottom + 8);
      const right = Math.max(16, innerWidth - r.right);
      if (above >= Math.min(440, below)) setAt({ right, top: null, bottom: Math.max(16, innerHeight - r.top + 8), room: Math.max(160, above) });
      else setAt({ right, top: r.bottom + 8, bottom: null, room: Math.max(160, below) });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(document.documentElement);
    if (button.current) ro.observe(button.current); // the text's size moves it
    return () => ro.disconnect();
  }, [open]);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  // Enter closes it, as Escape does: a strip has no Enter of its own, and nothing here puts on what is waiting.
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      onClose();
    }
  };
  // A press on the backdrop (the dialog element itself, outside its content) closes it.
  const backdrop = (e: MouseEvent) => {
    if (e.target === dialog.current) onClose();
  };
  return (
    <>
      <Button tone="quiet" size="sm" icon="sun" trail="right" buttonRef={button} className={styles.button} opens="dialog" onPress={onOpen}>
        {label}
      </Button>
      {createPortal(
      <dialog
        ref={dialog}
        className={cx(styles.popover)}
        aria-labelledby="dimmers-title"
        style={vars({ '--right': `${at?.right ?? 16}px`, '--bottom': at?.bottom != null ? `${at.bottom}px` : 'auto', '--top': at?.top != null ? `${at.top}px` : 'auto', '--room': `${at?.room ?? 480}px` })}
        onCancel={(e) => {
          e.preventDefault(); // the address closes it, so Back and Escape agree
          onClose();
        }}
        onClick={backdrop}
        onKeyDown={key}
        data-popover
        data-dimmers-popover={open || undefined}
      >
        {open && (
          <div className={styles.dialog}>
            <GateRegion>
              <div className={styles.head}>
                <h2 id="dimmers-title" className={cx(text.h, styles.title)}>
                  {WORDS.dimmersTitle}
                </h2>
                {/* Its own close, as every other panel has (S24). */}
                <IconButton icon="x" label={WORDS.close} onPress={onClose} />
              </div>
              <Dimmers dense />
            </GateRegion>
          </div>
        )}
      </dialog>,
      document.body, // a layer of its own, beside the app, not inside the stack it opens from
      )}
    </>
  );
}
