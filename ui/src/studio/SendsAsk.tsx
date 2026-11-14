// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Put on's question (FX2 review 1, M2): Put on puts on everything waiting
// (decision 30), and a person sees all of it before it goes. A press by any
// route (its button, Enter, Ctrl Enter, the command bar's Enter) while no
// list of it is wholly in view (sendsSeen.ts) opens this, the list whole,
// and only its own Put on sends: the try-on it shows, the version Put on
// names, so what it lists is what goes. Cancel sends nothing.
//
// The question fits the window whatever the list (review 2, B2: ten looks
// with names at their limits made it taller than the window, its buttons
// below it): the list scrolls inside it, its buttons always in view. Its
// Put on is held, with a line that says so, until the list is
// acknowledged: all of it in view at once, or brought to its end by
// scrolling or End (seenToEnd), a deliberate act on the whole list, not
// proof that every row was read. Enter and a click are the same press.
// Keyed by the list by its caller, so a list that changes is seen again.

import { useLayoutEffect, useRef, useState } from 'react';
import type { Site, TryOn } from '../api/types.gen.ts';
import { ConfirmDialog } from '../kit/Overlays.tsx';
import { Sends } from './Sends.tsx';
import { seenToEnd } from './sendsSeen.ts';
import { WORDS } from './words.ts';
import styles from './SendsAsk.module.css';

export function SendsAsk({ tryon, site, held, putOnWords, onPutOn, onCancel }: {
  tryon: TryOn;
  site: Site;
  /** Why Put on cannot be pressed now (its one rule, putOnReady), or null. */
  held: string | null;
  /** Put on's own words ("Put on the house"). */
  putOnWords: string;
  onPutOn: () => void;
  onCancel: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  // Read where it changes: the list's size (a ResizeObserver) and its scroll.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setSeen((was) => seenToEnd(was, el));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener('scroll', read, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', read);
    };
  }, []);
  return (
    <ConfirmDialog open title={WORDS.sendsAskTitle} confirm={putOnWords} sends held={held ?? (seen ? null : WORDS.sendsAskScroll)} onConfirm={onPutOn} onCancel={onCancel}>
      {/* The list's own scroll, a stop of its own so the keyboard can read to its end. */}
      <div ref={box} className={styles.list} data-sends-ask data-seen={seen || undefined} tabIndex={0} role="region" aria-label={WORDS.sendsAskList}>
        <Sends tryon={tryon} site={site} />
      </div>
    </ConfirmDialog>
  );
}
