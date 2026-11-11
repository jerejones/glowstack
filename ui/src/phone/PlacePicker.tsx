// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The list of places in its first form (p-places): opened from the place
// in a try-on's sentence. Titled "Put {look} on", with the try-on above it
// in the cool frame and the cool line "Trying on · this screen only".
// Everything first, then each zone with its places; a place made of more
// than one strip opens to show them, so one strip can be chosen. Choosing
// a row changes the try-on's place, on this screen only: nothing reaches
// the house. The chosen place is the server's, filled with a check; a row
// being chosen says so until the server holds it, and a refusal is said
// under the list (app/edits.ts). The down arrow closes it.
//
// Choosing by tapping the house is P5's (the ladder); until then the
// list is the way, and the screen does not offer the picture.

import { useEffect, useRef, useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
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
import { changeTryOn, useLock } from '../app/lock.ts';
import { useShownTryOn } from '../app/putting.ts';
import { useEdits } from '../app/edits.ts';
import { WORDS } from '../app/tryWords.ts';
import { CONDITION_WORDS, placeRows, placeSub, type PlaceRow } from '../app/places.ts';
import { useSite } from '../app/useSite.ts';
import styles from './PlacePicker.module.css';
import tryStyles from './TryOn.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** The words of a strip's own condition, when it cannot light. */
const STRIP_WORDS = { working: null, not_wired: CONDITION_WORDS.not_wired, repair: CONDITION_WORDS.repair, replace: CONDITION_WORDS.replace } as const;

export function PlacePicker() {
  const mine = useMine();
  const site = useSite();
  const house = useTopic('house');
  const library = useTopic('looks');
  const lights = useLights();
  const lock = useLock();
  const edits = useEdits();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const opened = useRef(false);
  const chosenRow = useRef<HTMLLIElement | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const look = useShownTryOn()?.looks?.[0] ?? null;
  const close = () => closeTo(pathTo('try'));
  const chosen = look && (look.place.targets?.length ?? 0) === 1 && (look.place.except?.length ?? 0) === 0 ? look.place.targets?.[0]?.id : null;
  const rows = site ? placeRows(site, house?.looks, query) : [];

  // Reopened on a strip: its place opens and the list scrolls to it, once, on arrival (never on a later update).
  // The place that holds it with the fewest strips: the nearest, not Everything.
  const parentOfChosen = chosen?.startsWith('run:')
    ? (rows.filter((r) => r.strips.some((st) => `run:${st.id}` === chosen)).sort((a, b) => a.strips.length - b.strips.length)[0]?.id ?? null)
    : null;
  useEffect(() => {
    if (opened.current || !look || rows.length === 0) return;
    opened.current = true;
    if (parentOfChosen) setOpen(parentOfChosen);
    requestAnimationFrame(() => chosenRow.current?.scrollIntoView({ block: 'center' }));
  }, [look, rows.length, parentOfChosen]);
  const busy = edits.busy('place');
  const why = !lights.live ? lights.reason : lock;

  const choose = (id: string) => {
    if (!look || id === chosen) return;
    setAsked(id);
    changeTryOn('place', { item: look.item, place: { targets: [id], except: [] } });
  };

  const row = (id: string, name: string, sub: string, depth: number, extra?: { r: PlaceRow }) => {
    const on = id === chosen;
    const waiting = busy && asked === id;
    const r = extra?.r;
    const pic = r?.showing && !r.condition ? thumbFor({ look: r.showing.look }, library?.looks) : null;
    return (
      <div className={styles.rowLine}>
        <AriaButton
          className={cx(styles.row, on && styles.chosen)}
          data-depth={depth}
          isDisabled={why !== null}
          aria-pressed={on}
          aria-busy={waiting || undefined}
          onPress={() => choose(id)}
        >
          <span className={styles.check}>{on ? <Icon name="check" size={18} /> : waiting ? <span className={styles.spin} aria-hidden="true" /> : null}</span>
          <span className={styles.words}>
            <span className={cx(text.b, styles.name)}>{name}</span>
            <span className={cx(text.m, styles.rowSub)}>
              {(r?.condition || sub.startsWith(CONDITION_WORDS.not_wired)) && <span className={styles.dash} aria-hidden="true" />}
              {waiting ? WORDS.choosing : sub}
            </span>
          </span>
          {pic && <LookRibbon of={pic} width={40} height={22} round />}
        </AriaButton>
        {r && r.strips.length > 0 && (
          <IconButton
            icon={open === r.id ? 'up' : 'down'}
            label={open === r.id ? WORDS.hideStrips(r.name) : WORDS.showStrips(r.name)}
            on={open === r.id}
            onPress={() => setOpen(open === r.id ? null : r.id)}
          />
        )}
      </div>
    );
  };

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
      {edits.error('place') && (
        <p className={cx(text.m, tryStyles.partError, styles.error)} role="alert">
          {edits.error('place')}
        </p>
      )}
      {!site || !mine ? (
        <Shape kind="list" />
      ) : !look ? (
        <p className={cx(text.b, styles.none)}>{WORDS.nothingTriedOn}</p>
      ) : (
        <ul className={styles.list} aria-label={WORDS.places}>
          {rows.map((r) => (
            <li key={r.id} ref={r.id === chosen ? chosenRow : undefined}>
              {row(r.id, r.name, placeSub(r, query.trim() !== ''), r.depth, { r })}
              {open === r.id && (
                <ul className={styles.strips} aria-label={WORDS.stripsOf(r.name)}>
                  {r.strips.map((s) => {
                    const cond = STRIP_WORDS[s.condition];
                    const sub = cond ? `${cond} · ${WORDS.lights(s.lights)}` : WORDS.lights(s.lights);
                    return (
                      <li key={s.id} ref={`run:${s.id}` === chosen ? chosenRow : undefined}>
                        {row(`run:${s.id}`, s.name, sub, 2)}
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {why && <p className={cx(text.m, styles.reason)}>{why}</p>}
    </div>
  );
}
