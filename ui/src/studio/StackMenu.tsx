// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The stack's row menu (D3a; FX2b, SB1 and SB43): opened where something
// else says (a right-click on a bar, the row's menu button, the menu key),
// with a line that says what it is about, then its items, each with a
// second line. It is the stack's own and not the kit's Menu, which owns its
// trigger; nor the kit's AnchoredMenu, whose items are a group of buttons
// that assistive technology is not told are a menu's. Here the list is a
// menu and each item a menu item (their roles), still real buttons, so a
// key's press on one is that key's own (the guard's rule for a key,
// control.tsx); Up, Down, Home and End move among them; Escape or a press
// outside closes it (onClose).
//
// Where it opens (SB1): when the chosen place is one column of the chosen
// row, it is anchored to that column's cell and opens beside it, so it never
// covers the chosen column's name while it can open elsewhere (the design's
// d-stack-menu: the menu at the side of the chosen column); else at its
// anchor, as before.

import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { Dialog, Popover } from 'react-aria-components';
import { GateRegion } from '../app/LightsGate.tsx';
import { Guarded, useGated, type Gated } from '../kit/control.tsx';
import styles from './StackMenu.module.css';
import { cx } from '../styles/cx.ts';

export interface StackMenuItem {
  /** The item's id: the place it acts on is in it, so the id a press names is the one drawn on the button pressed. */
  id: string;
  label: string;
  says?: string | undefined;
}

export function StackMenu({ label, title, items, onAction, onClose, anchor, beside, ...gate }: Gated & {
  label: string;
  title: string;
  items: readonly StackMenuItem[];
  onAction: (id: string) => void;
  onClose: () => void;
  /** Where it opens: the cell right-clicked, the row's button, or the row. */
  anchor: RefObject<Element | null>;
  /** The chosen place's cell in the chosen row, when it is one column there: the menu opens beside it instead. */
  beside: RefObject<Element | null> | null;
}) {
  const { report, guard, inert } = useGated(gate);
  // What it reports, in its render (committed.ts): each event of a press runs the one committed then.
  const close = report('close', onClose);
  const action = report('action', onAction);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, []);
  // A menu's keys: Up and Down move among its items (round), Home and End to the first and the last.
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const all = [...(list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    if (all.length === 0) return;
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1] : all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length];
    if (!next) return;
    e.preventDefault();
    next.focus();
  };
  const at = beside?.current?.isConnected ? beside : anchor;
  return (
    <Guarded guard={guard}>
      <Popover
        triggerRef={at}
        isOpen
        onOpenChange={(open) => !open && close()}
        className={cx(styles.popover)}
        // Beside the chosen column: to its right, top to the row, or to its left where the right has no room.
        placement={at === anchor ? 'bottom start' : 'right top'}
        offset={8}
        shouldFlip
        data-row-menu-open
        data-menu-beside={at === anchor ? undefined : ''}
      >
        <Dialog aria-label={label} className={cx(styles.dialog)}>
          <GateRegion>
            <p className={cx(styles.title)}>{title}</p>
            <div ref={list} role="menu" aria-label={label} className={cx(styles.menu)} onKeyDown={keys}>
              {items.map((a) => (
                <button key={a.id} type="button" role="menuitem" className={cx(styles.item)} disabled={inert} data-action={a.id} onClick={() => action(a.id)}>
                  <span className={cx(styles.name)}>{a.label}</span>
                  {a.says && <span className={cx(styles.says)}>{a.says}</span>}
                </button>
              ))}
            </div>
          </GateRegion>
        </Dialog>
      </Popover>
    </Guarded>
  );
}
