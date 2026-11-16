// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Why is it dark? at a desk (D3b; p-why in the studio's left column, FX10):
// the same six steps as the phone's screen (app/WhyPath.tsx), from the same
// answer (app/claim.ts, given by the studio, which outlines the strips in
// question on its house). Its address is the phone's: /why/look/{id} or
// /why/strip/{id}. It opens from the amber line of a chosen row's panel
// ("Why?"), and closes back to the studio.
//
// Every claim it makes is the server's for the house as it is now: between
// a change and its answer it says it is checking. Its one button sets the
// dimmers it names; it is never a power command, and it leaves what this
// screen tries on alone.

import { useRef, useEffect } from 'react';
import type { Claim } from '../app/claim.ts';
import { CHECKING } from '../app/claim.ts';
import { LOOK_GONE } from '../app/page.ts';
import { whyHeading } from '../app/why.ts';
import { WhyPath } from '../app/WhyPath.tsx';
import { Shape } from '../app/Shape.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { WORDS } from './words.ts';
import styles from './WhyPanel.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function WhyPanel({ claim, onClose }: { claim: Claim; onClose: () => void }) {
  const w = claim.kind === 'ok' ? claim.why : null;
  // The heading follows the state (FX1's whyHeading: lit, part, dark, not known), as the phone's does (S43).
  const title = claim.kind === 'gone' ? LOOK_GONE : w ? whyHeading(w.name, w) : WORDS.whyTitle;
  // The keyboard goes to the panel's title as it opens, as a sheet's does: what it says is read first.
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current?.focus({ preventScroll: true }), []);
  // The step that stops the light in view as the answer comes (FX2b, SB9): the path keeps its order of six, and the
  // panel's window brings that step in when it is too short for all of them. Once for each answer it shows.
  const scroll = useRef<HTMLDivElement>(null);
  const shown = w ? `${w.name}|${w.first}` : null;
  useEffect(() => {
    const el = scroll.current;
    const step = el?.querySelector<HTMLElement>('[data-break]');
    if (!el || !step) return;
    const a = step.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) el.scrollTop += a.bottom > b.bottom ? Math.min(a.bottom - b.bottom + 12, a.top - b.top) : a.top - b.top;
  }, [shown]);
  return (
    <section className={styles.panel} aria-labelledby="why-title" data-panel="why">
      <div className={styles.top}>
        <h2 id="why-title" ref={head} tabIndex={-1} className={cx(text.h, styles.title)}>
          {title}
        </h2>
        <IconButton icon="x" label={WORDS.close} onPress={onClose} />
      </div>
      <div ref={scroll} className={styles.scroll}>
        {claim.kind === 'gone' ? (
          <p className={cx(text.m, styles.sub)}>{WORDS.whyGone}</p>
        ) : claim.kind === 'failed' ? (
          <p className={cx(text.m, styles.sub)}>{WORDS.whyFailed}</p>
        ) : !w ? (
          <div aria-busy="true">
            <p className={cx(text.m, styles.sub)} data-claim="checking">
              {CHECKING}
            </p>
            <Shape kind="list" />
          </div>
        ) : (
          <>
            <p className={cx(text.m, styles.sub)} data-claim={w.shows} data-version={w.version}>
              {w.says}
            </p>
            <WhyPath why={w} dense />
          </>
        )}
      </div>
    </section>
  );
}
