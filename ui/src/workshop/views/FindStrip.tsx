// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The phone views' field that finds a strip by its name (FX5a, WR12). One
// Tab stop, named; its matches are under it, reached by the arrows (Enter
// takes the first), and a match chosen does what a tap on that strip on the
// house does (onChoose). It sends nothing. At a desk (FX6a, WT10) it sits
// over the view's lists and does what a click on the strip does; there it
// does not lift itself to the top on focus (lift), there being no on-screen
// keyboard to make room for.

import { useRef, useState, type KeyboardEvent } from 'react';
import { Button } from 'react-aria-components';
import type { Site } from '../../api/types.gen.ts';
import { TextField } from '../../kit/TextField.tsx';
import { FIND, findStrips } from './find.ts';
import styles from './Views.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';

export function FindStrip({ site, onChoose, lift = true, className }: { site: Site; onChoose: (strip: number) => void; lift?: boolean; className?: string | undefined }) {
  const [typed, setTyped] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const { found, all } = findStrips(site, typed);
  const choose = (strip: number) => {
    setTyped('');
    onChoose(strip);
  };
  const options = () => [...(list.current?.querySelectorAll<HTMLElement>('[data-found]') ?? [])];
  // The arrows from the field into its matches, and among them; Escape back to the field.
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    const all = options();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' && all.length) {
      e.preventDefault();
      all[Math.min(at + 1, all.length - 1)]?.focus();
    } else if (e.key === 'ArrowUp' && at >= 0) {
      e.preventDefault();
      (at === 0 ? field.current : all[at - 1])?.focus();
    } else if (e.key === 'Escape' && at >= 0) {
      e.preventDefault();
      field.current?.focus();
    }
  };
  const first = found[0];
  return (
    // Focused, the field goes to the top of the screen, so its matches have the room under it that an on-screen keyboard
    // leaves (FX5a review 1, N1).
    <div className={cx(styles.find, className)} onKeyDown={keys} data-find-strip
      onFocus={(e) => {
        if (lift && e.target === field.current) {
          const el = e.currentTarget;
          requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
        }
      }}>
      <TextField label={FIND.label} placeholder={FIND.label} icon="search" value={typed} onChange={setTyped} inputRef={field}
        {...(first ? { onEnter: () => choose(first.strip), enterOffer: first.strip } : {})} />
      {typed.trim() !== '' && (
        <ul ref={list} className={styles.found} aria-label={`${FIND.label}: what it found`}>
          {found.map((f) => (
            <li key={f.strip}>
              <Button className={cx(text.b, styles.foundRow)} excludeFromTabOrder onPress={() => choose(f.strip)} data-found={site.strips?.[f.strip]?.id}>
                {f.name}
              </Button>
            </li>
          ))}
          {found.length === 0 && <li className={cx(text.m, styles.foundNote)}>{FIND.none(typed)}</li>}
          {all > found.length && <li className={cx(text.m, styles.foundNote)}>{FIND.more(found.length, all)}</li>}
        </ul>
      )}
    </div>
  );
}
