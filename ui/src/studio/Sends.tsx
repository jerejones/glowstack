// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Put on will send, beside the button that sends it (sends.ts; S5,
// S7): in the settings panel's foot and the command bar's, and whole in
// Put on's question when neither is wholly in view (sendsSeen.ts; FX2
// review 1, M2). It is written from the try-on the screen shows, the
// version Put on names.

import { useRef, type ReactNode } from 'react';
import type { Site, TryOn, TryOnLook } from '../api/types.gen.ts';
import { placeLine } from '../app/placeLine.ts';
import { timeWords } from '../app/tryon.ts';
import { clock } from '../words.ts';
import { sends } from './sends.ts';
import { useSendsSeen } from './sendsSeen.ts';
import { WORDS } from './words.ts';
import styles from './Sends.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const timeOf = (l: TryOnLook) => (l.lifetime && (l.lifetime.for || l.lifetime.until) ? timeWords(l.lifetime, clock) : null);

/** The list under its head, or nothing when nothing waits to be put on. */
export function Sends({ tryon, site, add = null }: { tryon: TryOn | null; site: Site; /** A control on the head's line (the panel's "Try another look with it"). */ add?: ReactNode }) {
  const s = sends(tryon?.looks, WORDS.sends, (l) => placeLine(l.place, { places: site.places }), timeOf);
  if (!s) return null;
  return <SendsList s={s} add={add} />;
}

/** The list drawn, saying whether it is wholly in view (sendsSeen.ts): a press of Put on asks first when none is. */
function SendsList({ s, add }: { s: NonNullable<ReturnType<typeof sends>>; add: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useSendsSeen(ref, `${s.head}\u0000${s.rows.map((r) => r.words).join('\u0000')}`);
  const [only] = s.rows;
  // One thing is one line with its label (FX2d, SC6, N1): "Put on sends this: Lantern walk on Everything".
  if (s.rows.length === 1 && only)
    return (
      <div className={styles.sends} data-sends={1} ref={ref}>
        <div className={styles.headLine}>
          <p className={cx(text.m, styles.head, styles.one)} data-sends-head>
            {s.head}{' '}
            <span className={styles.oneWords} data-sends-item={only.item}>
              {only.words}
            </span>
          </p>
          {add}
        </div>
      </div>
    );
  return (
    <div className={styles.sends} data-sends={s.rows.length} ref={ref}>
      <div className={styles.headLine}>
        <p className={cx(text.m, styles.head)} data-sends-head>{s.head}</p>
        {add}
      </div>
      <ul className={styles.list}>
        {s.rows.map((r) => (
          <li key={r.item} className={cx(text.m, styles.row)} data-sends-item={r.item}>
            {r.words}
          </li>
        ))}
      </ul>
    </div>
  );
}
