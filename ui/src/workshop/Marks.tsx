// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A controller's state as a mark (the design's "Workshop on the phone"):
// four shapes, so they part in grayscale and for every kind of color
// vision, not by hue alone. Lighting strips is a glowing warm dot,
// answering and idle a gray dot, powered off a hollow ring, not answering
// a dashed amber ring. The key names only the marks on the screen.

import { keyWords, type State } from './health.ts';
import styles from './Marks.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function StateMark({ state, size = 22 }: { state: State; size?: number }) {
  return (
    <svg className={cx(styles.mark, styles[state])} data-state={state} width={size} height={size} viewBox="0 0 22 22" aria-hidden="true" focusable="false">
      {state === 'lighting' && <circle cx={11} cy={11} r={7} />}
      {state === 'idle' && <circle cx={11} cy={11} r={7} />}
      {state === 'powered_off' && <circle cx={11} cy={11} r={6.5} />}
      {state === 'not_answering' && <circle cx={11} cy={11} r={6.5} pathLength={16} />}
    </svg>
  );
}

/** The key: each state on the screen, its mark and its words. */
export function StateKey({ states, className, notLately = false }: { states: readonly State[]; className?: string | undefined; notLately?: boolean }) {
  if (states.length === 0) return null;
  return (
    <ul className={cx(styles.key, className)} aria-label="Key">
      {states.map((s) => (
        <li key={s} className={cx(text.b, styles.entry)}>
          <StateMark state={s} size={20} />
          {keyWords(s, notLately)}
        </li>
      ))}
    </ul>
  );
}
