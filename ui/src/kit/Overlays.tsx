// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What opens over a screen, beside the sheet (Sheet.tsx):
//
//   Menu           a menu on one thing, opened by its button: a line that
//                  says what the thing is, then its actions, each a line of
//                  words with a second line where it needs one. The arrows
//                  move, Enter or Space does it, Escape closes it and puts
//                  focus back on the button. React Aria's MenuTrigger.
//   Tip            a short name or note shown on pointer-over and on
//                  keyboard focus (a cue's name that does not fit). Never
//                  the only place a thing is said.
//   ConfirmDialog  asks first, before something that cannot be taken back
//                  by Undo ("Restore original"): what will happen, the way
//                  out and the way on. Escape is the way out.
//   TaskTop        the top of a task screen: leave it at the left (X, or
//                  the down arrow where it slides down), the title and one
//                  line under it in the middle, and room at the right.
//
// Each draws its content inside the gate (GateRegion), so it takes the
// stale treatment like the screen it opened over.

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import {
  Dialog,
  Heading,
  Menu as AriaMenu,
  MenuItem,
  MenuTrigger,
  Modal,
  ModalOverlay,
  Popover,
  Tooltip,
  TooltipTrigger,
} from 'react-aria-components';
import { GateRegion } from '../app/LightsGate.tsx';
import { Button, ButtonRow } from './Button.tsx';
import { IconButton } from './IconButton.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { Guarded, useGated, type Gated } from './control.tsx';
import styles from './Overlays.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';
import { menuOf, type MenuAction as MenuWords } from './menu.ts';

export interface MenuAction extends MenuWords {
  icon?: IconName | undefined;
}

export function Menu({ label, title, mark, actions, onAction, trigger = 'more', words, within, ...gate }: Gated & { label: string; title?: string; /** A mark of what it acts on, before its title in its heading (a look's colors on a card: PT17, the phone's FX1c). */ mark?: ReactNode; actions: readonly MenuAction[]; onAction: (id: string) => void; trigger?: IconName; /** A word on the trigger, where two menus on one screen must be told apart (FX1, D22). */ words?: string | undefined; /** The panel it opens in, and its width: it stays inside it, as narrow as it (FX2, S66). */ within?: { el: Element; width: number } | null | undefined }) {
  const m = menuOf(actions);
  // An action goes through the menu's guard: it needs the permit of the press or key that chose it (control.tsx).
  const { report, keyed: keyAct, guard } = useGated(gate);
  const action = report('action', onAction);
  // The menu is open while it says so: a key's action closes it, as the library's own click would have.
  const [open, setOpen] = useState(false);
  /**
   * K2f: Enter's or Space's down on a line is the kit's, never the library's. React Aria's item clicks itself on
   * that down (a script's click), which the guard rightly matches to no pointer and refuses, so a menu chosen by
   * the keys did nothing. Now the key's own down, on the line it went down on, is the action: run through the
   * menu's report there and then, for the key's own gesture (useGated's keyed: the key's permit, judged at its down;
   * the handler and offer committed then; never the gesture a listener's click inside the down left current), once
   * (a repeat does nothing), and stopped before the line's own handler, so the library makes no click to act
   * again. Nothing is kept for a later event: a click after the down, or one an unrelated key's listener makes,
   * is a script's, and refused as before. A pointer's click and an assistive one (a trusted click with no key)
   * reach the library's onAction as they did.
   */
  const keyed = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const line = e.target instanceof Element ? e.target.closest('[role^="menuitem"]') : null;
    if (!line || !e.currentTarget.contains(line)) return;
    e.preventDefault();
    e.stopPropagation(); // the line's own handler (its click) never runs: this key is the kit's
    // A person's key, once: a repeat does nothing, and a keydown a script dispatches is no one's.
    if (e.repeat || !e.nativeEvent.isTrusted) return;
    const id = line.getAttribute('data-key');
    const a = m.items.find((x) => x.action.id === id)?.action;
    if (!a || a.disabled || line.getAttribute('aria-disabled') === 'true') return;
    setOpen(false);
    keyAct(e, 'action', a.id); // the key's own down, given as its event: a listener's click inside it changes nothing
  };
  return (
    <Guarded guard={guard}>
    <MenuTrigger isOpen={open} onOpenChange={setOpen}>
      {words ? (
        <Button tone="quiet" size="sm" icon={trigger} label={label}>
          {words}
        </Button>
      ) : (
        <IconButton icon={trigger} label={label} filled />
      )}
      <Popover
        className={cx(styles.popover, within && styles.within)}
        placement="bottom end"
        // Against the control that opened it, its box touching the opener's (PT17: opened from one of several stacked
        // cards, a gap left it over the next card with nothing tying it to its own); above it when there is no room below.
        offset={0}
        // No wider than the panel it opens in, its right end on the trigger's: so inside the panel across, and inside the
        // window (its boundary) every way.
        {...(within ? { style: vars({ '--within': `${Math.round(within.width) - 16}px` }) } : {})}
      >
        <GateRegion>
          {(title || mark) && (
            <p className={cx(styles.menuTitle)} data-menu-heading>
              {mark && (
                <span className={cx(styles.menuMark)} aria-hidden="true">
                  {mark}
                </span>
              )}
              {title}
            </p>
          )}
          <div onKeyDownCapture={keyed} className={cx(styles.lines)}>
          <AriaMenu className={cx(styles.menu)} aria-label={label} {...m.menu} onAction={(k) => action(String(k))}>
            {m.items.map(({ action: a, line }) => (
              <MenuItem key={a.id} id={a.id} className={cx(styles.item)} textValue={a.label}>
                {a.icon && <Icon name={a.icon} size={18} className={cx(styles.itemIcon)} />}
                <span className={cx(styles.itemWords)}>
                  <span className={cx(styles.itemName)}>{a.label}</span>
                  {line && <span className={cx(styles.itemSays)}>{line}</span>}
                </span>
              </MenuItem>
            ))}
          </AriaMenu>
          </div>
        </GateRegion>
      </Popover>
    </MenuTrigger>
    </Guarded>
  );
}

/**
 * AnchoredMenu is a menu opened where something else says (the stack's
 * row menu, D3a: a right-click on a bar, the row's menu button, the menu
 * key): at its anchor, a line that says what it is about, then its actions,
 * each a button with a second line where it needs one; the keyboard on the
 * first, Up and Down between them, Escape or a press outside closes it
 * (onClose). It is no wider than 420 px, and its second lines wrap. Its
 * actions are real buttons, so Enter's or Space's press is that key's own
 * (the guard's rule for a key, control.tsx): a menu outside a MenuTrigger
 * would turn the key into a script's click, which the guard refuses. Its
 * opener closes it when it goes inert (the link lost): an inert menu
 * reports nothing.
 */
export function AnchoredMenu({ label, title, actions, onAction, onClose, anchor, ...gate }: Gated & { label: string; title?: string; actions: readonly MenuAction[]; onAction: (id: string) => void; onClose: () => void; anchor: RefObject<Element | null> }) {
  const m = menuOf(actions);
  const { report, guard, inert } = useGated(gate);
  // What it reports, in its render (committed.ts): each event of a press runs the one committed then.
  const close = report('close', onClose);
  const action = report('action', onAction);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, []);
  // Up and Down move between its actions, as a menu's arrows do.
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...(list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length];
    if (!next) return;
    e.preventDefault();
    next.focus();
  };
  return (
    <Guarded guard={guard}>
      <Popover triggerRef={anchor} isOpen onOpenChange={(open) => !open && close()} className={cx(styles.popover, styles.wide)} placement="bottom start" offset={6} shouldFlip data-row-menu-open>
        <Dialog aria-label={label} className={cx(styles.anchored)}>
          <GateRegion>
            {title && <p className={cx(styles.menuTitle)}>{title}</p>}
            <div ref={list} role="group" aria-label={label} className={cx(styles.menu)} onKeyDown={arrows}>
              {m.items.map(({ action: a, line }) => (
                <button key={a.id} type="button" className={cx(styles.item)} disabled={inert || !!a.disabled} data-action={a.id} onClick={() => action(a.id)}>
                  {a.icon && <Icon name={a.icon} size={18} className={cx(styles.itemIcon)} />}
                  <span className={cx(styles.itemWords)}>
                    <span className={cx(styles.itemName)}>{a.label}</span>
                    {line && <span className={cx(styles.itemSays)}>{line}</span>}
                  </span>
                </button>
              ))}
            </div>
          </GateRegion>
        </Dialog>
      </Popover>
    </Guarded>
  );
}

/** Tip shows `tip` beside its one child, a focusable control, on pointer-over and on focus. */
export function Tip({ tip, children }: { tip: string; children: ReactNode }) {
  return (
    <TooltipTrigger delay={400} closeDelay={100}>
      {children}
      <Tooltip className={cx(styles.tip)} offset={8}>
        {tip}
      </Tooltip>
    </TooltipTrigger>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** What will happen, in a sentence or two. */
  children: ReactNode;
  /** The way on: its words say what it does ("Restore original"). */
  confirm: string;
  /** Amber: it cannot be undone. */
  warn?: boolean;
  /** The way on sends a command: off with the gate's reason while the link is not live (it changes the house or the library). */
  sends?: boolean;
  /** The way on is waiting for its answer. */
  busy?: boolean;
  /** Its answer was not done: what went wrong, under the button. */
  error?: string | null | undefined;
  /** The way on is not available now, and why (said under it): what it would act on is still changing. */
  held?: string | null | undefined;
  onConfirm: (offer?: unknown) => void;
  /** What the confirm does, as a plain value: onConfirm is given the one kept at the press's down (the kit's Button). */
  confirmOffer?: unknown;
  onCancel: () => void;
  /**
   * The confirm changes the lights: inert, with the gate's reason, while the
   * link is not live.
   */
  changesLights?: boolean;
  /**
   * For a dialog that may appear while the person is not looking at the
   * screen (Eyes up): the confirm is inert for this many milliseconds after
   * it opens, saying so, so neither the touch already under way nor a stray
   * one can confirm it; by the guard's rule (F6.12) only a press begun after
   * it is able can act.
   */
  armAfter?: number;
}

/** The confirm's reason while a dialog that must be read first is arming. */
const ARMING = 'Read this first: it can be pressed in a moment.';

export function ConfirmDialog({ open, title, children, confirm, warn = false, sends = false, busy = false, error, held = null, onConfirm, confirmOffer, onCancel, changesLights = false, armAfter = 0 }: ConfirmDialogProps) {
  const [armed, setArmed] = useState(armAfter === 0);
  useEffect(() => {
    if (!open || armAfter === 0) return;
    setArmed(false);
    const t = setTimeout(() => setArmed(true), armAfter);
    return () => clearTimeout(t);
  }, [open, armAfter]);
  return (
    <ModalOverlay className={cx(styles.overlay)} isOpen={open} isDismissable onOpenChange={(o) => !o && onCancel()}>
      <Modal className={cx(styles.modal)}>
        <Dialog className={cx(styles.dialog)}>
          <GateRegion>
            <Heading slot="title" className={cx(styles.dialogTitle)}>
              {title}
            </Heading>
            <div className={cx(styles.dialogBody)}>{children}</div>
            <ButtonRow>
              <Button tone="quiet" size="md" onPress={onCancel}>
                Cancel
              </Button>
              <Button tone={warn ? 'warn' : 'gray'} size="md" changesLights={changesLights || sends} busy={busy} error={error} disabled={armed ? held : ARMING} offer={confirmOffer} onPress={onConfirm}>
                {confirm}
              </Button>
            </ButtonRow>
          </GateRegion>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

export function TaskTop({ title, sub, close = 'x', onClose, end }: { title: ReactNode; sub?: ReactNode; close?: 'x' | 'down'; onClose: () => void; end?: ReactNode }) {
  return (
    <div className={cx(styles.taskTop)}>
      <IconButton icon={close} label={close === 'x' ? 'Leave' : 'Close'} filled onPress={onClose} />
      <div className={cx(styles.taskTitle)}>
        <div className={cx(styles.taskName)}>{title}</div>
        {sub && <div className={cx(styles.taskSub)}>{sub}</div>}
      </div>
      <div className={cx(styles.taskEnd)}>{end}</div>
    </div>
  );
}
