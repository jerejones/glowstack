// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Looks as a page (/looks, /looks/manage): its heading, then the one
// Presets list, at every width, with the search and the raw patterns
// (Build your own). A look pressed opens the try-on with it
// (/try?look=…): from a try-on's look (?swap=) it takes that sentence's
// look, from "Try another look with it" (?add=1) it is added as a
// sentence of its own. A show's row opens it in the show editor. Opened
// from a place (?for=), the heading says so and one tap clears it.
// Manage looks is a task screen with no tab bar: its close goes back to
// Looks.

import { useMemo } from 'react';
import { useMine } from '../api/client.ts';
import type { LibraryLook, Pattern } from '../api/model.ts';
import { WORDS } from '../app/deskWords.ts';
import { Link } from '../app/Link.tsx';
import { useLights } from '../app/LightsGate.tsx';
import { lookRef } from '../app/lookRef.ts';
import { nameOf } from '../app/placeAddress.ts';
import { Presets } from '../app/Presets.tsx';
import { closeTo, navigate } from '../app/router.ts';
import { pathTo } from '../app/routes.ts';
import { Heading } from '../app/Screens.tsx';
import { cameFrom, NEW_SHOW, showPath } from '../app/showRoute.ts';
import { useSite } from '../app/useSite.ts';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { WORDS as SAY } from '../words.ts';
import styles from './LooksPage.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function LooksPage({ forPlace, add = false, swap, manage = false, only }: { forPlace: string | undefined; add?: boolean; swap?: string | undefined; manage?: boolean; only?: 'shows' | undefined }) {
  const site = useSite();
  const lights = useLights();
  const tried = useMine()?.tryon?.looks ?? [];
  const adding = add && tried.length > 0;
  const into: Record<string, string> = adding ? { add: '1' } : tried.length > 0 ? { swap: swap ?? '1' } : {};
  const on = forPlace ? { on: forPlace } : {};
  const onTry = (look: LibraryLook) => navigate(pathTo('try', {}, { ...lookRef(look), ...on, ...into }));
  const onTryPattern = (p: Pattern) => navigate(pathTo('try', {}, { pattern: p.id, ...on, ...into }));
  // The raw patterns, for Build your own: a show is a look of its own, never a raw pattern.
  const patterns = useMemo(() => (site?.patterns ?? []).filter((p) => !p.show), [site]);
  const place = forPlace ? (nameOf(forPlace, site) ?? forPlace) : null;
  const title = adding ? WORDS.tryAnother : manage ? WORDS.manageLooks : place ? WORDS.looksFor(place) : WORDS.looks;
  const openShow = (show: string) => {
    cameFrom.looks = true;
    navigate(showPath(show));
  };
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <Heading className={cx(text.d1, styles.title)}>{title}</Heading>
        {manage && <IconButton icon="x" label={WORDS.close} onPress={() => closeTo(pathTo('looks'))} />}
        {adding && <IconButton icon="x" label={WORDS.close} onPress={() => navigate(pathTo('try'))} />}
        {place && forPlace && (
          <Link to={pathTo('looks', {}, adding ? { add: '1' } : {})} className={cx(text.m, styles.for)} aria-label={SAY.clearFor(place)}>
            {SAY.forPlace(place)}
            <Icon name="x" size={18} />
          </Link>
        )}
      </header>
      <Presets
        forName={place}
        manage={manage}
        title={false}
        search
        patterns={patterns}
        onTryPattern={onTryPattern}
        onTry={onTry}
        disabled={lights.live ? null : lights.reason}
        adding={adding}
        onEdit={(l) => openShow(l.pattern || l.id)}
        onNew={() => openShow(NEW_SHOW)}
        only={only}
      />
    </div>
  );
}

