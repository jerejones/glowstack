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
// 44, the least a thumb must hit.
//
// A label longer than its room (WR9), the kit's rule for every button: a
// button is never wider than its container and its label never draws outside
// it. By default the label wraps, whole, onto as many lines as it needs, and
// the button grows; a screen's white-space does not change that. Where a
// button must keep one or two lines (a row that may not grow), `cut` keeps it
// to them: the label is cut in its middle (kit/cut.ts), its start and end
// kept, and its whole words are the button's spoken name and its tip, drawn
// under it while the pointer is over it or the keyboard is on it (as the
// studio's Undo and Redo do).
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

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { Icon, type IconName } from './Icon.tsx';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import styles from './Button.module.css';
import { cx } from '../styles/cx.ts';
import { CUT_LEAST, middleCut } from './cut.ts';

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
  /**
   * Keep the label to one or two lines (WR9): longer, it is cut in its middle, its whole words its spoken name and
   * its tip. Its words must be text. Without it the label wraps, whole.
   */
  cut?: 1 | 2 | undefined;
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
  cut,
  children,
  ...gate
}: ButtonProps) {
  // Busy is inert: a press begun while it waits, or held when it starts waiting, never acts (F6 review 6, M12).
  const { isDisabled, reason, report, guard } = useGated({ ...gate, busy });
  const whole = cut && typeof children === 'string' ? children : null;
  const fitted = useCut(whole, cut);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} error={error} block={block}>
      {(describedBy) => (
        <AriaButton
          className={cx(styles.btn, styles[tone], styles[size], block && styles.block, busy && styles.busy, warn && styles.warn, error && styles.error, className)}
          isDisabled={isDisabled}
          isPending={busy}
          {...(submit ? { type: 'submit' as const } : {})}
          {...(opens === 'dialog' ? { 'aria-haspopup': 'dialog' as const } : opens === 'editor' ? { 'data-opens': 'editor' } : {})}
          {...defined({ ref: buttonRef, 'aria-label': label ?? (fitted.cut ? whole ?? undefined : undefined), 'data-cut': fitted.cut ? cut : undefined, 'aria-describedby': describedBy, onPress: onPress && report<unknown[]>('press', onPress, ...((offer === undefined ? [] : [offer]) as [])) })}
          {...demoAttrs(demo)}
        >
          {busy ? <span className={styles.spin} aria-hidden="true" /> : error ? <Icon name="alert" size={18} /> : icon && <Icon name={icon} size={18} />}
          {whole !== null ? (
            <span ref={fitted.ref} className={cx(styles.words, cut === 1 ? styles.cut1 : styles.cut2)}>
              {fitted.shown}
            </span>
          ) : (
            <span className={styles.words}>{children}</span>
          )}
          {trail && <Icon name={trail} size={18} className={styles.trail} />}
          {whole !== null && <span ref={fitted.em} className={styles.em} aria-hidden="true" />}
          {fitted.cut && (
            <span className={styles.tip} aria-hidden="true" data-cut-tip>
              {whole}
            </span>
          )}
        </AriaButton>
      )}
    </Reasoned>
  );
}

/**
 * useCut fits a label to `lines` lines, measured as the cascade lays it out: it starts whole and, while its words take
 * more lines than that, keeps fewer characters (an estimate from how far over it is, then one at a time), never under
 * CUT_LEAST. A new label, line count, page width or text size starts again whole (a ResizeObserver on the page and on
 * a probe one em tall in the button; never on the button or its container, whose size follows the cut).
 */
function useCut(text: string | null, lines: 1 | 2 | undefined) {
  const ref = useRef<HTMLSpanElement>(null);
  const em = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState(0);
  const key = `${lines}:${room}:${text}`;
  const [fit, setFit] = useState<{ key: string; keep: number }>({ key, keep: Infinity });
  const keep = fit.key === key ? fit.keep : Infinity;
  const shown = text === null ? null : middleCut(text, keep);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e || text === null || !lines) return;
    const line = parseFloat(getComputedStyle(e).lineHeight) || 20;
    const over = lines === 1 ? e.scrollWidth / Math.max(1, e.clientWidth) : e.scrollHeight / (line * lines);
    if (over <= 1.01) return;
    const now = Math.min(keep, text.length);
    if (now <= CUT_LEAST) return; // as short as it goes: its box clips it
    const next = keep === Infinity ? Math.min(now - 1, Math.floor(text.length / over) - 1) : now - 1;
    setFit({ key, keep: Math.max(CUT_LEAST, next) });
  });
  useEffect(() => {
    const probe = em.current;
    if (!probe || typeof ResizeObserver === 'undefined') return;
    let width = document.documentElement.clientWidth;
    let size = probe.offsetHeight;
    const o = new ResizeObserver(() => {
      if (document.documentElement.clientWidth === width && probe.offsetHeight === size) return;
      width = document.documentElement.clientWidth;
      size = probe.offsetHeight;
      setRoom((r) => r + 1);
    });
    o.observe(document.documentElement);
    o.observe(probe);
    return () => o.disconnect();
  }, [text === null]);
  return { ref, em, shown, cut: text !== null && shown !== text };
}

/** A line of buttons. Each takes its width from its words and the room left is shared, so no label touches its edge. */
export function ButtonRow({ children, className }: { children: ReactNode; className?: string | undefined }) {
  return <div className={cx(styles.row, className)}>{children}</div>;
}
