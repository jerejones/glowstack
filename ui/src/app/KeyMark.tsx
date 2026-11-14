// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The key's marks, one per state of a strip (the house's key, HouseStage),
// in a module of their own so a screen can say a state with its own mark
// without loading the house (Tonight's line: FX1b, P18).

import type { KeyEntry } from '../house/states.ts';
import styles from './KeyMark.module.css';

/** KeyMark is the key's mark for one state, drawn where the same state is said elsewhere (Tonight's line: FX1b, P18). */
export function KeyMark({ entry }: { entry: KeyEntry }) {
  const dots = [3, 9, 15, 21].map((x) => <circle key={x} cx={x} cy={6} r={1.6} />);
  const dash = <path d="M1 6h4M9 6h4M17 6h4" />;
  return (
    <svg className={styles.mark} data-entry={entry} viewBox="0 0 24 12" aria-hidden="true" focusable="false">
      {entry === 'lit' && <g className={styles.lit}>{dots}</g>}
      {entry === 'off' && <g className={styles.off}>{dots}</g>}
      {entry === 'not_wired' && <g className={styles.dash}>{dash}</g>}
      {entry === 'tried_on' && (
        <>
          <g className={styles.dash}>{dash}</g>
          <g className={styles.tried}>{dots}</g>
        </>
      )}
      {(entry === 'repair' || entry === 'replace') && (
        <>
          <g className={styles.dash}>{dash}</g>
          <path className={entry === 'repair' ? styles.tickWarn : styles.tickBad} d="M12 1v10" />
        </>
      )}
      {entry === 'unanswered' && (
        <>
          <rect className={styles.ring} x={1} y={2} width={22} height={8} rx={4} />
          <g className={styles.off}>{[7, 12, 17].map((x) => <circle key={x} cx={x} cy={6} r={1.4} />)}</g>
        </>
      )}
    </svg>
  );
}
