// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The list of places in its first form (p-places): opened from the place
// in a try-on's sentence. Titled "Put {look} on", with the try-on above it
// in the cool frame and the cool line "Trying on · this screen only".
// Choosing a row changes the try-on's place at once, on this screen only:
// nothing reaches the house. The chosen place is filled, with a check. The
// down arrow closes it and loses nothing.

import { useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { send } from '../api/client.ts';
import { useMine } from '../api/mine.ts';
import { useTopic } from '../api/useTopic.ts';
import { HouseStage } from '../app/HouseStage.tsx';
import { useLights } from '../app/LightsGate.tsx';
import { closeTo } from '../app/router.ts';
import { pathTo } from '../app/routes.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LookRibbon } from '../app/Thumb.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { ContextLine } from '../kit/Notes.tsx';
import { TextField } from '../kit/TextField.tsx';
import { thumbFor } from './Tonight.tsx';
import { WORDS } from '../words.ts';
import { placeRows, placeSub } from './places.ts';
import { useSite } from './useSite.ts';
import styles from './PlacePicker.module.css';
import tryStyles from './TryOn.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function PlacePicker() {
  const mine = useMine();
  const site = useSite();
  const house = useTopic('house');
  const library = useTopic('looks');
  const lights = useLights();
  const [query, setQuery] = useState('');
  const look = mine?.tryon?.looks?.[0] ?? null;
  const close = () => closeTo(pathTo('try'));
  const chosen = look && (look.place.targets?.length ?? 0) === 1 && (look.place.except?.length ?? 0) === 0 ? look.place.targets?.[0]?.id : null;
  const rows = site ? placeRows(site, house?.looks, query) : [];

  return (
    <div className={styles.screen}>
      <div className={styles.top}>
        <IconButton icon="down" label={WORDS.close} filled onPress={close} />
        <div className={styles.title}>
          <Heading className={cx(text.h, styles.heading)}>{look ? WORDS.putLookOn(look.name) : WORDS.choosePlace}</Heading>
          <p className={cx(text.m, styles.sub)}>{WORDS.choosePlaceSub}</p>
        </div>
        <span />
      </div>
      {look && (
        <div className={cx(tryStyles.frame, styles.frame)}>
          <div className={tryStyles.label}>
            <ContextLine cool />
          </div>
          <HouseStage shell="phone" show="mine" />
        </div>
      )}
      <div className={styles.search}>
        <TextField label={WORDS.searchPlaces} placeholder={WORDS.searchPlaces} icon="search" value={query} onChange={setQuery} />
      </div>
      {!site || !mine ? (
        <Shape kind="list" />
      ) : !look ? (
        <p className={cx(text.b, styles.none)}>{WORDS.nothingTriedOn}</p>
      ) : (
        <ul className={styles.list} aria-label={WORDS.places}>
          {rows.map((r) => {
            const on = r.id === chosen;
            const pic = r.showing ? thumbFor({ look: r.showing.look }, library?.looks) : null;
            return (
              <li key={r.id}>
                <AriaButton
                  className={cx(styles.row, on && styles.chosen)}
                  data-depth={r.depth}
                  isDisabled={!lights.live}
                  aria-pressed={on}
                  onPress={() => void send('tryon.change', { item: look.item, place: { targets: [r.id], except: [] } })}
                >
                  <span className={styles.check}>{on && <Icon name="check" size={18} />}</span>
                  <span className={styles.words}>
                    <span className={cx(text.b, styles.name)}>{r.name}</span>
                    <span className={cx(text.m, styles.rowSub)}>
                      {r.unwired && <span className={styles.dash} aria-hidden="true" />}
                      {placeSub(r, query.trim() !== '')}
                    </span>
                  </span>
                  {pic && !r.unwired && <LookRibbon of={pic} width={40} height={22} round />}
                </AriaButton>
              </li>
            );
          })}
        </ul>
      )}
      {!lights.live && lights.reason && <p className={cx(text.m, styles.reason)}>{lights.reason}</p>}
    </div>
  );
}
