// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Buttons: pills, with React Aria's Button for press, hover and keyboard.
//
//   primary  warm ivory with a glow: the one button on a screen that makes
//            real light ("Put on the house"). One per screen.
//   gray     filled: an action that is not the main one
//   quiet    an outline: a second action ("Take off", "Undo")
//   cool     on this screen only (practice, a try-on's own actions)
//   warn     amber: it needs you
//   pill     the small outlined pill with an icon and an arrow (Dimmers ·
//            100%); `warn` turns its outline and words amber
//
// Sizes are the mockups' heights: lg 52, md 44, sm 36. On the phone sm is
// 44, the least a thumb must hit. The label may wrap at large text sizes
// rather than be cut; the button grows.
//
// Loading (`busy`) keeps the shape and the words (the words may change to
// say what is happening: "Putting on…"), shows a turning ring, and drops
// the glow; React Aria's pending state keeps it focusable and says it is
// busy. An error is a line under the button in the red line's color, with
// the outline turned red, and says what to do.
//
// A Space or Enter on a focused button does what the button says and
// nothing else (plan 3.4, keys rule 2): React Aria's press handling stops
// the key there.

import type { ReactNode, Ref } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { Icon, type IconName } from './Icon.tsx';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import styles from './Button.module.css';
import { cx } from '../styles/cx.ts';

export type Tone = 'primary' | 'gray' | 'quiet' | 'cool' | 'warn' | 'pill';

export interface ButtonProps extends Gated {
  tone?: Tone;
  size?: 'lg' | 'md' | 'sm';
  /** An icon before the words. */
  icon?: IconName | undefined;
  /** An icon after the words: the pill's arrow. */
  trail?: IconName | undefined;
  /** Waiting for the house: the turning ring, no glow. */
  busy?: boolean | undefined;
  /** The pill's amber form: something here needs you. */
  warn?: boolean;
  /** What went wrong and what to do, under the button. */
  error?: string | null | undefined;
  /** Fill the line it is on. */
  block?: boolean;
  /** It submits the form it is in (a typed number's Apply). */
  submit?: boolean;
  /** It opens something: a dialog (a sheet, a question; aria-haspopup) or an editor in its place. */
  opens?: 'dialog' | 'editor' | undefined;
  /** The spoken name, when the words alone do not say it. */
  label?: string | undefined;
  /**
   * What a press does, as a plain value drawn with the button (decision 34): the handler is given the one kept at the
   * press's down, so a button relabeled under a held press does what it showed when pressed (FX2 review 2, B4: a
   * held Redo released after Ctrl Z offered another step).
   */
  offer?: unknown;
  onPress?: (offer?: unknown) => void;
  demo?: Demo | undefined;
  className?: string | undefined;
  buttonRef?: Ref<HTMLButtonElement> | undefined;
  children: ReactNode;
}

export function Button({
  tone = 'gray',
  size = 'lg',
  icon,
  trail,
  busy = false,
  warn = false,
  error,
  block = false,
  label,
  submit = false,
  opens,
  onPress,
  offer,
  demo,
  className,
  buttonRef,
  children,
  ...gate
}: ButtonProps) {
  // Busy is inert: a press begun while it waits, or held when it starts waiting, never acts (F6 review 6, M12).
  const { isDisabled, reason, report, guard } = useGated({ ...gate, busy, pressAdapter: true });
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} error={error} block={block}>
      {(describedBy) => (
        <AriaButton
          className={cx(styles.btn, styles[tone], styles[size], block && styles.block, busy && styles.busy, warn && styles.warn, error && styles.error, className)}
          isDisabled={isDisabled}
          isPending={busy}
          {...(submit ? { type: 'submit' as const } : {})}
          {...(opens === 'dialog' ? { 'aria-haspopup': 'dialog' as const } : opens === 'editor' ? { 'data-opens': 'editor' } : {})}
          {...defined({ ref: buttonRef, 'aria-label': label, 'aria-describedby': describedBy, onPress: onPress && report<unknown[]>('press', onPress, ...((offer === undefined ? [] : [offer]) as [])) })}
          {...demoAttrs(demo)}
        >
          {busy ? <span className={styles.spin} aria-hidden="true" /> : error ? <Icon name="alert" size={18} /> : icon && <Icon name={icon} size={18} />}
          <span className={styles.words}>{children}</span>
          {trail && <Icon name={trail} size={18} className={styles.trail} />}
        </AriaButton>
      )}
    </Reasoned>
  );
}

/** A line of buttons. Each takes its width from its words and the room left is shared, so no label touches its edge. */
export function ButtonRow({ children, className }: { children: ReactNode; className?: string | undefined }) {
  return <div className={cx(styles.row, className)}>{children}</div>;
}
