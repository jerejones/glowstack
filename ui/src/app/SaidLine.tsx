// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The keys' one-line status display (FX11): shared by the desktop studio's
// HouseSteps (studio/StepLine.tsx) and the Show Editor's undo line
// (show/ShowEditor.tsx).

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fitLabel } from './undoing.ts';
import styles from './SaidLine.module.css';

/**
 * SaidLine is the keys' line in its box (className gives the box its size): its words on one line, whole while they
 * fit, else cut in the middle of a name they hold (fitLabel, given `names`), a tenth at a time as the cascade lays it
 * out; past the names' shortest, the line's own ellipsis. The whole of it is on its tip and in its live region; `n`
 * makes a new saying of the same words heard again. Nothing in it can be pressed.
 */
export function SaidLine({ text, n, names, className, ...data }: { text: string | null; n: number; names: readonly string[]; className?: string | undefined; [data: `data-${string}`]: unknown }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [budget, setBudget] = useState(Infinity);
  const [tip, setTip] = useState(false);
  // Whether the words as drawn run past the box (the line's own ellipsis): cut there too, so the tip says them whole
  // (FX11 review 1, M2: words with no name to shorten were cut by the ellipsis alone, with no tip).
  const [over, setOver] = useState(false);
  useLayoutEffect(() => setBudget(Infinity), [text]);
  useLayoutEffect(() => {
    const e = ref.current;
    const cut = !!e && !!text && e.scrollWidth > e.clientWidth + 1;
    if (cut !== over) setOver(cut);
    if (!e || !text || !cut) return;
    if (fitLabel(text, names, budget) !== fitLabel(text, names, 0)) setBudget((b) => Math.floor(Math.min(b, text.length) * 0.92));
  });
  useEffect(() => {
    const e = ref.current;
    if (!e || typeof ResizeObserver === 'undefined') return;
    let w = e.clientWidth;
    const o = new ResizeObserver(() => {
      if (e.clientWidth !== w) {
        w = e.clientWidth;
        setBudget(Infinity);
      }
    });
    o.observe(e);
    return () => o.disconnect();
  }, []);
  const fitted = text ? fitLabel(text, names, budget) : '';
  return (
    <div className={[styles.box, className].filter(Boolean).join(' ')} data-step-line data-tip={(tip && text) || undefined} onPointerEnter={() => setTip(true)} onPointerLeave={() => setTip(false)} {...data}>
      {/* Seen: one line, cut to the box. Heard: the whole, once each time it is said. */}
      <span ref={ref} className={styles.words} aria-hidden="true" data-step-words>
        {fitted}
      </span>
      <span className={styles.heard} role="status" data-step-said={text ?? undefined}>
        {text && <span key={n}>{text}</span>}
      </span>
      {text && (fitted !== text || over) && (
        <span className={styles.full} aria-hidden="true" data-step-full>
          {text}
        </span>
      )}
    </div>
  );
}
