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

import type { ReactNode } from 'react';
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

export interface MenuAction {
  id: string;
  label: string;
  says?: string | undefined;
  icon?: IconName | undefined;
  /** Why it cannot be done now; the action is then left out of the arrows' path. */
  disabled?: string | undefined;
}

export function Menu({ label, title, actions, onAction, trigger = 'more', ...gate }: Gated & { label: string; title?: string; actions: readonly MenuAction[]; onAction: (id: string) => void; trigger?: IconName }) {
  const disabled = actions.filter((a) => a.disabled).map((a) => a.id);
  // An action goes through the menu's guard: it needs the permit of the press or key that chose it (control.tsx).
  const { report, guard } = useGated(gate);
  return (
    <Guarded guard={guard}>
    <MenuTrigger>
      <IconButton icon={trigger} label={label} filled />
      <Popover className={cx(styles.popover)} placement="bottom end" offset={6}>
        <GateRegion>
          {title && <p className={cx(styles.menuTitle)}>{title}</p>}
          <AriaMenu className={cx(styles.menu)} aria-label={label} disabledKeys={disabled} onAction={(k) => report(onAction)(String(k))}>
            {actions.map((a) => (
              <MenuItem key={a.id} id={a.id} className={cx(styles.item)} textValue={a.label}>
                {a.icon && <Icon name={a.icon} size={18} className={cx(styles.itemIcon)} />}
                <span className={cx(styles.itemWords)}>
                  <span className={cx(styles.itemName)}>{a.label}</span>
                  {(a.disabled ?? a.says) && <span className={cx(styles.itemSays)}>{a.disabled ?? a.says}</span>}
                </span>
              </MenuItem>
            ))}
          </AriaMenu>
        </GateRegion>
      </Popover>
    </MenuTrigger>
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
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ open, title, children, confirm, warn = false, sends = false, busy = false, error, onConfirm, onCancel }: ConfirmDialogProps) {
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
              <Button tone={warn ? 'warn' : 'gray'} size="md" changesLights={sends} busy={busy} error={error} onPress={onConfirm}>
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
