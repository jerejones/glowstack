// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// "That light works after all" outside the walk (the design's Can't see
// it: "The same button is in that strip's row of the Strips detail, so a
// wrong tap can be put right after the Undo line has gone"; review 2, N2):
// the lights Calibrate recorded as out, each with the button that takes
// the record back. It sends cal.restore for that one light, naming the
// session's revision shown; it lights nothing and is one of Calibrate's
// steps, which its Undo can take back.

import { act } from '../../api/client.ts';
import { Button } from '../../kit/Button.tsx';
import { Subject, useSubjectOf } from '../../kit/subject.ts';
import { lightsOut, outsMore, retryWords } from './cal.ts';
import { useOutcome } from './Parts.tsx';
import { useWaiting } from './readback.ts';
import { useCal } from './useCal.ts';
import styles from './Calibrate.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';

/** One light recorded as out: its words and its button. Under its subject, "controller:index". */
function WorksAfterAll({ says, rev, shell }: { says: string; rev: number; shell: 'phone' | 'desktop' }) {
  const { id } = useSubjectOf(['callight'], 'WorksAfterAll');
  const { busy, error, refused, run } = useOutcome();
  const waiting = useWaiting(); // a save's outcome not known: what acts on the session as it was waits (FX3b review 2, M1)
  const works = () => act('cal.restore', { out: id, expect: { rev } });
  return (
    <div className={styles.outRow}>
      <p className={cx(text.b, styles.outWords)}>{says}</p>
      {/* Calibrate's own button: on the phone, 56 px at every text size, as all of Calibrate's are (W3a; review 5, S4). */}
      <Button tone="quiet" size="md" className={cx(shell === 'phone' && styles.big)} busy={busy || waiting} error={error} onPress={() => run(works(), undefined, { kind: 'works', entered: says.toLowerCase(), ref: { kind: 'works', controller: id.split(':')[0] ?? '', index: Number(id.split(':')[1]) } })}>
        {retryWords(refused, 'That light works after all')}
      </Button>
    </div>
  );
}

/** The Strips detail's lights recorded as out by Calibrate, on the phone and at a desk; nothing when there are none. */
export function LightsOut({ shell }: { shell: 'phone' | 'desktop' }) {
  const s = useCal().s; // the one source every Calibrate screen reads (FX3b review 2, M1)
  const rows = s ? lightsOut(s) : [];
  const more = s ? outsMore(s) : [];
  if (!s || rows.length === 0) return null;
  return (
    <section className={styles.outs} aria-labelledby="lights-out" data-lights-out>
      <h2 id="lights-out" className={cx(text.cap, styles.label)}>
        Recorded as out by Calibrate
      </h2>
      <ul className={styles.rows}>
        {rows.map((r) => (
          <li key={r.key}>
            <Subject kind="callight" id={r.key}>
              <WorksAfterAll says={r.says} rev={s.rev} shell={shell} />
            </Subject>
          </li>
        ))}
      </ul>
      {/* The list stops at twenty a strip: how many more, never a silent stop (review 5, N1). */}
      {more.map((line) => (
        <p key={line} className={cx(text.b, styles.outWords)} data-outs-more>
          {line}
        </p>
      ))}
    </section>
  );
}
