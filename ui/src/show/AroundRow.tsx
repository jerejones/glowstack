// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The row "The show around" (d-show-nested): above the ruler of a show
// opened from inside another, the show directly around it on its own time
// scale, the whole of it across the row, said by the two times at its
// ends. The cue the editor was opened from (the trail's, by its key) is at
// full strength with when it plays and a notch pointing down at the
// timeline; the cues beside it are quiet. Nothing in it is dragged; a click
// on another show in it opens that one instead (navigation: nothing is
// sent). Where everything goes is around.ts's.

import { useLayoutEffect, useRef, useState } from 'react';
import type { ShowViewCue } from '../api/types.gen.ts';
import { cueLight } from './light.ts';
import { aroundRow } from './around.ts';
import { clockText } from './timeline.ts';
import { useMeasure } from './useMeasure.ts';
import { SHOW_WORDS as W } from './words.ts';
import { vars } from '../styles/vars.ts';
import { cx } from '../styles/cx.ts';
import text from '../styles/type.module.css';
import styles from './AroundRow.module.css';

export interface AroundRowProps {
  /** The show directly around: its name, its length, and its cues in the row the opened cue plays in (around.ts, inRowOf). */
  name: string;
  /** That row's name. */
  rowName: string;
  length: number;
  cues: readonly ShowViewCue[];
  /** The key of the cue the editor was opened from. */
  opened: string;
  /** The inner show's own length (0: it never ends). */
  innerLength: number;
  /** A show in the row clicked: open it from that cue instead. */
  openOther: (cue: ShowViewCue) => void;
}

export function AroundRow({ name, rowName, length, cues, opened, innerLength, openOther }: AroundRowProps) {
  const box = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const measure = useMeasure(probe);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(el.clientWidth, 1)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const row = aroundRow({ cues: cues.map((c) => ({ key: c.key, name: c.name, at: c.at, end: c.end, isShow: c.is_show })), outerLength: length, opened, innerLength, width, measure, aShow: W.aShow });
  const byKey = new Map(cues.map((c) => [c.key, c]));
  return (
    <div className={styles.around} data-around>
      <span ref={probe} className={cx(text.m, styles.plate, styles.probe)} aria-hidden="true">
        x
      </span>
      <div className={styles.label}>
        <span className={cx(text.m, styles.title)}>{W.aroundTitle}</span>
        <span className={cx(text.m, styles.name)} data-around-row>
          {W.aroundIn(rowName, name)}
        </span>
        {row.movesOnAt !== null && (
          <span className={cx(text.m, styles.name)} data-around-moves-on>
            {W.movesOnAt(clockText(row.movesOnAt))}
          </span>
        )}
      </div>
      <div className={styles.track}>
        <div ref={box} className={styles.blocks}>
          {row.blocks.map((b) => {
            const c = byKey.get(b.key);
            const other = !b.opened && b.isShow && c;
            const body = (
              <>
                <span className={styles.light} style={vars({ '--light': cueLight(c?.light ?? []) })} aria-hidden="true" />
                {b.label.text !== null && <span className={cx(text.m, styles.plate)}>{b.label.text}</span>}
              </>
            );
            return other ? (
              <button key={b.key} type="button" className={cx(styles.block, styles.quiet, styles.openable)} style={vars({ '--x': `${b.x}px`, '--w': `${b.w}px` })} aria-label={W.openShow(c.name)} onClick={() => openOther(c)} data-around-cue={b.key}>
                {body}
              </button>
            ) : (
              <span key={b.key} className={cx(styles.block, b.opened ? styles.opened : styles.quiet)} style={vars({ '--x': `${b.x}px`, '--w': `${b.w}px` })} data-around-cue={b.key} data-opened={b.opened || undefined}>
                {body}
              </span>
            );
          })}
          {row.opened && (
            <span className={cx(text.m, styles.when)} style={vars({ '--x': `${row.opened.notch}px` })} data-around-when>
              {row.opened.text}
              <span className={styles.notch} aria-hidden="true" />
            </span>
          )}
          {row.seams.map((x) => (
            <span key={x} className={styles.seam} style={vars({ '--x': `${x}px` })} aria-hidden="true" />
          ))}
        </div>
        <div className={cx(text.m, styles.ends)}>
          <span>{row.start}</span>
          <span>{row.end}</span>
        </div>
      </div>
    </div>
  );
}
