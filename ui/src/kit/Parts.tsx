// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Small parts of the kit:
//
//   AddRow        a dashed row that adds one more of something ("Add a
//                 band", "Try another look with it")
//   Skeleton      the gray shape a control takes while it loads: loading
//                 keeps the shape (chip, pill, row, line, tile, strip, the
//                 wheel's disc, the dial)
//   Tile          a number with its name, which opens its detail (Health):
//                 last known while reconnecting, "?" and a red line when
//                 it cannot be read
//   ProgressRing  how much of something is done, as a ring (Calibrate's
//                 progress); a picture beside words that say the same

import type { ReactNode } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { Icon } from './Icon.tsx';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { vars } from '../styles/vars.ts';
import styles from './Parts.module.css';
import { cx } from '../styles/cx.ts';

export function AddRow({ children, onPress, demo, ...gate }: Gated & { children: ReactNode; onPress?: () => void; demo?: Demo | undefined }) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <AriaButton className={cx(styles.add)} isDisabled={isDisabled} {...defined({ 'aria-describedby': describedBy, onPress: onPress && report('press', onPress) })} {...demoAttrs(demo)}>
          <Icon name="plus" />
          <span>{children}</span>
        </AriaButton>
      )}
    </Reasoned>
  );
}

export type SkeletonShape = 'chip' | 'pill' | 'row' | 'line' | 'tile' | 'strip' | 'choice' | 'disc' | 'dial';

/** Skeleton draws one shape in gray. A group of them is one loading thing: give the group its words ("Loading"). */
export function Skeleton({ shape, width }: { shape: SkeletonShape; width?: number }) {
  return <span className={cx(styles.sk, styles[`sk_${shape}`])} aria-hidden="true" style={vars(width ? { '--w': `${width}px` } : {})} />;
}

export interface TileProps extends Gated {
  name: string;
  /** The number, large; null when it cannot be read now. */
  value: string | null;
  /** The rest of the sentence after the number: "of 6 lighting". */
  of: string;
  /** Why the number cannot be read, in the red line's color. */
  error?: string | null | undefined;
  /** Last known: the number is kept, its words step down, and the reason says how old it is. */
  stale?: string | null | undefined;
  onPress?: () => void;
  demo?: Demo | undefined;
}

export function Tile({ name, value, of, error, stale, onPress, demo, ...gate }: TileProps) {
  const { isDisabled, reason, report, guard } = useGated({ ...gate, disabled: gate.disabled ?? stale });
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} error={error}>
      {(describedBy) => (
        <AriaButton className={cx(styles.tile, error && styles.tileBad)} isDisabled={isDisabled} {...defined({ 'aria-describedby': describedBy, onPress: onPress && report('press', onPress) })} {...demoAttrs(demo)}>
          <span className={cx(styles.tileName)}>{name}</span>
          <span className={cx(styles.tileValue)}>
            <span className={cx(styles.tileNum)}>{value ?? '?'}</span>
            <span className={cx(styles.tileOf)}>{value === null ? 'can’t tell right now' : of}</span>
          </span>
        </AriaButton>
      )}
    </Reasoned>
  );
}

/** ProgressRing: a share from 0 to 1, drawn as a ring. It is a picture; the words beside it say the number. */
export function ProgressRing({ share, on = 'bg' }: { share: number; on?: 'bg' | 's2' }) {
  const v = Math.round(Math.min(1, Math.max(0, share)) * 100);
  return <span className={cx(styles.ring, on === 's2' && styles.ringOnS2)} aria-hidden="true" style={vars({ '--v': v })} />;
}
