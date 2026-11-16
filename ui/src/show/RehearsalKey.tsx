// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rehearsal's one key, on one line over the pictures' foot (FX4b
// review 1, S1; TB6, TB32): the entries the line has room for, the
// commonest first, and the rest with the note on how often the pictures
// update behind one control, whose tip says them. Its widths come from a
// copy no one sees, so what the line draws never decides its own room.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Key } from '../app/HouseStage.tsx';
import { KeyMark } from '../app/KeyMark.tsx';
import type { KeyEntry } from '../house/states.ts';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';
import text from '../styles/type.module.css';
import { WORDS } from '../words.ts';
import { keyFit, wholeKey, type KeyFit } from './keyfit.ts';
import { SHOW_WORDS as W } from './words.ts';
import styles from './ShowEditor.module.css';

/** The space between two entries, and between the key, the note and the control (`.keyLine`, `.keyLine .key`). */
const GAP = 16;
/** The key's own pill: its padding at each side (`.key`). */
const PILL = 10;

/** keyFor is what a fit of the line is made at: its width and the text size. */
function keyFor(el: HTMLElement): string {
  return `${el.clientWidth}|${getComputedStyle(document.documentElement).fontSize}`;
}

export function RehearsalKey({ entries, words }: { entries: readonly KeyEntry[]; words: Partial<Record<KeyEntry, string>> }) {
  const line = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLUListElement>(null);
  // for: the line's width and the text size the fit was made at, for a reader (data-key-for): until it is the line's
  // own, a resize or a change of text size has not yet been measured, and what the line shows is the fit before it.
  const [fit, setFit] = useState<KeyFit & { basis: number; for: string }>({ shown: entries.length, note: true, more: false, basis: 0, for: '' });
  const tipId = useId();
  const said = (k: KeyEntry) => words[k] ?? WORDS.keys[k];
  useLayoutEffect(() => {
    const el = line.current;
    const m = measure.current;
    if (!el || !m) return undefined;
    const read = () => {
      const w = (sel: string) => [...m.querySelectorAll<HTMLElement>(sel)].map((e) => e.getBoundingClientRect().width);
      const each = w('[data-measure-entry]');
      const [note = 0] = w('[data-measure-note]');
      const [more = 0] = w('[data-measure-more]');
      const got = keyFit(each, el.clientWidth - 2 * PILL, GAP, note, more);
      // Beside the transport only with every entry and the control (there whenever the note is not on the line).
      const basis = Math.ceil(wholeKey(each, GAP) + 2 * PILL + GAP + more);
      const at = keyFor(el);
      setFit((f) => (f.shown === got.shown && f.note === got.note && f.more === got.more && f.basis === basis && f.for === at ? f : { ...got, basis, for: at }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    ro.observe(m);
    return () => ro.disconnect();
  }, [entries]);
  const shown = entries.slice(0, fit.shown);
  const rest = entries.slice(fit.shown);
  return (
    <div ref={line} className={styles.keyLine} style={vars({ '--key-basis': fit.basis ? `${fit.basis}px` : '280px' })} data-key-line data-key-for={fit.for} data-key-shown={fit.shown} data-key-rest={rest.length}>
      <Key entries={shown} shell="desktop" words={words} className={styles.key} hidden={shown.length === 0} />
      {fit.note && <p className={cx(text.m, styles.note)}>{W.about20}</p>}
      {fit.more && (
        <span className={cx(text.m, styles.keyMore)} tabIndex={0} aria-describedby={tipId} data-key-more>
          {rest.length ? W.keyMore(rest.length) : W.keyAbout}
          <span id={tipId} role="tooltip" className={styles.keyTip}>
            {rest.length > 0 && (
              <span className={styles.keyTipEntries}>
                {rest.map((k) => (
                  <span key={k} className={styles.keyTipEntry}>
                    <KeyMark entry={k} />
                    {said(k)}
                  </span>
                ))}
              </span>
            )}
            <span>{W.about20}</span>
          </span>
        </span>
      )}
      {/* The widths, drawn by no one: each entry, the note and the control at its widest. */}
      <ul ref={measure} className={styles.keyMeasure} aria-hidden="true">
        {entries.map((k) => (
          <li key={k} className={cx(text.m, styles.keyTipEntry)} data-measure-entry>
            <KeyMark entry={k} />
            {said(k)}
          </li>
        ))}
        <li className={cx(text.m, styles.note)} data-measure-note>
          {W.about20}
        </li>
        <li className={cx(text.m, styles.keyMore)} data-measure-more>
          {entries.length ? W.keyMore(entries.length) : W.keyAbout}
        </li>
      </ul>
    </div>
  );
}
