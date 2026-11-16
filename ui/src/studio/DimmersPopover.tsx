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

export function DimmersPopover({ label, spoken = label, open, onOpen, onClose }: { label: string; /** Its spoken name: all its words, where label is only its first (the stack's key, T-main M1). */ spoken?: string; open: boolean; onOpen: () => void; onClose: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  // Where it sits (FX2b, SB7): its right edge on the button's, from just under the house's key and count down to the
  // window's foot, over the stack it opens from (S24: it never covers the key or the count it changes, and may cover
  // the stack), so every dimmer the window can hold is in view; past that it scrolls, and says so (data-more).
  const [at, setAt] = useState<{ right: number; top: number | null; bottom: number | null; room: number } | null>(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = button.current?.getBoundingClientRect();
      if (!r) return;
      const keys = document.querySelector('[data-house-keyline]')?.getBoundingClientRect();
      const right = Math.max(16, innerWidth - r.right);
      // The larger room the key and count leave: under them (a desk's key at the house's top), or over them (a narrower
      // desk's, under the house), to the window's edge.
      const below = innerHeight - 10 - (keys ? keys.bottom + 4 : 10);
      const above = keys ? keys.top - 4 - 10 : 0;
      if (below >= above) setAt({ right, top: innerHeight - 10 - below, bottom: null, room: Math.max(160, below) });
      else setAt({ right, top: null, bottom: innerHeight - (keys?.top ?? 0) + 4, room: Math.max(160, above) });
      const d = dialog.current;
      if (d) setMore(d.scrollTop + d.clientHeight < d.scrollHeight - 1);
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
    if (!open && d.open) {
      d.close();
      // The keyboard back on the button that opened it (FX2b, SB32), however it closed: Escape, its Close, a click
      // outside, the address. The dialog gives it back itself when it can; where it cannot (nothing had it), here.
      const a = document.activeElement;
      if (!a || a === document.body || d.contains(a)) button.current?.focus({ preventScroll: true });
    }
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
      <Button tone="quiet" size="sm" icon="dimmer" trail="right" buttonRef={button} className={styles.button} opens="dialog" label={spoken === label ? undefined : spoken} onPress={onOpen}>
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
        onScroll={(e) => setMore(e.currentTarget.scrollTop + e.currentTarget.clientHeight < e.currentTarget.scrollHeight - 1)}
        data-popover
        data-more={more || undefined}
        data-dimmers-popover={open || undefined}
      >
        {open && (
          <div className={styles.dialog}>
            <GateRegion>
              <div className={styles.head}>
                <h2 id="dimmers-title" className={cx(text.h, styles.title)}>
                  {WORDS.dimmersTitle}
                </h2>
                {/* Said once, by its title (FX2b, SB41): a dimmer acts as it is moved; nothing here waits for Put on. */}
                <p className={cx(text.m, styles.now)} data-dimmers-now>
                  {WORDS.dimmersNow}
                </p>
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
