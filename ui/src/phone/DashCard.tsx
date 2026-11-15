// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The dashboard card (/card, p-card): Glowstack embedded in a
// home-automation dashboard is the lower half of Tonight, the cards for
// what is on and the favorites, with no house. So it has no try-on.
//
// Three things work in place: a look's brightness, Take off (a swipe, or
// the card's menu, which is the way inside a dashboard that swipes between
// its own pages) and Undo. Everything else opens Glowstack itself, in a
// window of its own, and says so with the arrow that points up and out:
// "Open", each look's arrow, the Dimmers pill and the favorites (whose
// heading says "try on in Glowstack"; a favorite opens the try-on with
// that look in the sentence). Nothing on the card puts new light on the
// house, so it has no warm button.
//
// Its other states are Tonight's, without the house: nothing on ("The
// house is dark. Nothing is on.", then the favorites); more than three
// looks (the newest two as cards, the rest one line each, the card growing
// rather than scrolling inside itself); reconnecting (the stale treatment
// over the whole card, "Reconnecting…" at the top, Undo and the strips
// off, Open still live); practice mode (the cool bar under its first
// line). No three.js: this module and what it imports draw no house.

import { Subject } from '../kit/subject.ts';
import { Suspense } from 'react';
import { useLink } from '../api/connection.ts';
import { useUndoRow } from '../app/undoRow.ts';
import { lookRef } from '../app/lookRef.ts';
import type { HouseLook } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { Link } from '../app/Link.tsx';
import { PracticeBar } from '../app/PracticeBar.tsx';
import { placeLine } from '../app/placeLine.ts';
import { pathTo } from '../app/routes.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape, Waiting } from '../app/Shape.tsx';
import { LookRibbon } from '../app/Thumb.tsx';
import { Icon } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import { InCard, LookCard, LookLine, outward, Over, thumbFor, useNow, useTakeOff, withLeaving, type Acts } from './Tonight.tsx';
import { cardForm, favoritesRow, onTheHouse, percent, stack } from '../app/tonight.ts';
import { UndoButton } from '../app/UndoButton.tsx';
import { useSite } from '../app/useSite.ts';
import styles from './DashCard.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const SAY = {
  open: 'Open',
  dark: 'The house is dark.',
  nothing: 'Nothing is on.',
  openWhole: 'Open Glowstack',
  // How many, so a row that scrolls says it has more than it shows (FX1, D32).
  // No count (FX1c, PT26): the row fades at its right edge as the design has it, so a count would promise more than is in view.
  favorites: 'Favorites · try on in Glowstack',
  looks: 'Looks · try on in Glowstack',
  tryOn: (name: string) => `Try ${name} on in Glowstack`,
  dimmers: (pct: string) => `Dimmers · ${pct}`,
  dimmersOpen: (pct: string) => `Dimmers, the whole house at ${pct}: open them in Glowstack`,
  reconnecting: 'Reconnecting…',
  reconnectingWhy: 'This is how the house looked last. Nothing here can change the lights until Glowstack answers.',
};

export function DashCard() {
  const house = useTopic('house');
  const library = useTopic('looks');
  const dimmers = useTopic('dimmers');
  const link = useLink();
  const undoRow = useUndoRow();
  const site = useSite();
  const now = useNow();
  const stale = link.kind === 'lost';
  const looks = house?.looks ?? null;
  const { leaving, errors, takeOff } = useTakeOff(looks);
  const level = dimmers?.house.level ?? 1;
  const anyOff = level === 0 || (dimmers?.zones ?? []).some((z) => z.level === 0);
  const row = favoritesRow(library?.looks);

  let body;
  if (!house) {
    body = <Shape kind="card" />;
  } else if (!looks || looks.length === 0) {
    body = (
      <p className={cx(text.b, styles.dark)}>
        <strong>{SAY.dark}</strong> {SAY.nothing}
      </p>
    );
  } else {
    const acts: Acts = { takeOff, errors };
    const one = (l: HouseLook, line: boolean) => {
      const props = { look: l, of: thumbFor(l, library?.looks), place: placeLine(l.place, { places: site?.places ?? null }), now, stale, acts, leaving: leaving.has(l.id) };
      const k = cardForm(l).kind;
      return line || k === 'unwired' || k === 'hidden' ? <LookLine {...props} /> : <LookCard {...props} />;
    };
    body = (
      <ol className={cx(styles.cards)} aria-label={WORDS.topFirst}>
        {stack(withLeaving(looks, leaving)).map(({ look: l, kind, over }) => (
          <li key={l.id} data-look={l.id}>
            {over && <Over words={over} />}
            {/* The card's look is its subject (decision 31), as on Tonight. */}
            <Subject kind="look" id={l.id}>
              {one(l, kind === 'line')}
            </Subject>
          </li>
        ))}
      </ol>
    );
  }

  return (
    <InCard.Provider value={true}>
      <div className={styles.card} data-card data-stale={stale || undefined}>
        {stale && (
          <p className={cx(text.b, styles.reconnecting)} role="status">
            <Icon name="retry" size={18} />
            <span>
              <strong>{SAY.reconnecting}</strong> {SAY.reconnectingWhy}
            </span>
          </p>
        )}
        <header className={styles.head}>
          <span className={styles.brand}>
            <span className={styles.mark} aria-hidden="true" />
            <Heading className={cx(text.h, styles.name)}>{WORDS.product}</Heading>
          </span>
          <span className={styles.headEnd}>
            {/* Open stays live while reconnecting: it changes no lights. */}
            <Link to="" className={cx(text.b, styles.pill)} aria-label={SAY.openWhole} {...outward}>
              {SAY.open}
              <Icon name="ext" size={18} />
            </Link>
          </span>
        </header>
        {/* The first row is the name and Open, always; Undo is the row under it (FX1b, P1). */}
        {/* Kept from its first word on, so after the only step is undone it still says "Undone" and offers Redo (M4). */}
        {undoRow && (
          <Suspense fallback={<Waiting />}>
            <UndoButton layout="row" className={styles.undo} />
          </Suspense>
        )}
        <PracticeBar />
        {house && looks && looks.length > 0 && (
          <div className={styles.between}>
            <h2 className={cx(text.cap, styles.cap)}>{onTheHouse(looks.length)}</h2>
            <Link to={pathTo('dimmers')} className={cx(text.b, styles.pill, anyOff && styles.warn)} aria-label={SAY.dimmersOpen(percent(level))} {...outward}>
              <Icon name="dimmer" size={18} />
              {SAY.dimmers(percent(level))}
              <Icon name="ext" size={18} />
            </Link>
          </div>
        )}
        {body}
        {house && row.looks.length > 0 && (
          <section className={styles.favs} aria-labelledby="card-favs">
            <h2 id="card-favs" className={cx(text.cap, styles.cap)}>
              {row.title === 'Favorites' ? SAY.favorites : SAY.looks}
            </h2>
            <div className={styles.favRow} role="group" aria-labelledby="card-favs">
              {row.looks.map((l) => (
                <Link key={l.id} to={pathTo('try', {}, lookRef(l))} className={cx(text.m, styles.fv)} aria-label={SAY.tryOn(l.name)} {...outward}>
                  <LookRibbon of={{ url: l.thumb }} width={32} height={32} />
                  {l.name}
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </InCard.Provider>
  );
}
