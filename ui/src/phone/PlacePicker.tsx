// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The list of places (p-places): the house in words, which does everything
// tapping the house does. Three forms of the one list (the design's table):
//
//   try      opened from the place in a try-on's sentence. "Put {look} on",
//            the try-on above in the cool frame with the cool line.
//            Choosing changes the try-on's place, on this screen only.
//   look     opened from a card's "Change where it is". "{look} is on",
//            the live house with no frame and the warm line: one tap moves
//            real light. Never the cool frame or the cool line.
//   tonight  opened from "Places" under Tonight's house. "Places", the live
//            house, no line. A row opens that place's screen and changes
//            nothing.
//
// The chosen place is filled, with a check. A place made of more than one
// strip opens to show them, so a single strip can be reached without the
// house. The down arrow closes it and loses nothing.

import { useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { send } from '../api/client.ts';
import { useMine } from '../api/mine.ts';
import { useTopic } from '../api/useTopic.ts';
import { HouseStage } from '../app/HouseStage.tsx';
import { useLights } from '../app/LightsGate.tsx';
import { closeTo, navigate } from '../app/router.ts';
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
import { placeRows, placeSub, stripRows, type PlaceRow } from './places.ts';
import { useSite } from './useSite.ts';
import styles from './PlacePicker.module.css';
import tryStyles from './TryOn.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export type PickerForm = 'try' | 'look' | 'tonight';

const SAY = {
  lookIsOn: (name: string) => `${name} is on`,
  open: (name: string) => `Show the strips of ${name}`,
  shut: (name: string) => `Hide the strips of ${name}`,
  noLook: 'That look is no longer on',
  noLookWhy: 'It ended or was taken off. Tonight shows what is on now.',
  unconfirmed: "We couldn't confirm it moved. The house shows where it is now.",
};

export function PlacePicker({ form = 'try', look: lookId }: { form?: PickerForm; look?: string | undefined }) {
  const mine = useMine();
  const site = useSite();
  const house = useTopic('house');
  const library = useTopic('looks');
  const lights = useLights();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const tried = mine?.tryon?.looks?.[0] ?? null;
  const onHouse = form === 'look' ? (house?.looks?.find((l) => l.id === lookId) ?? null) : null;
  const subject = form === 'try' ? tried : onHouse;
  const close = () => closeTo(form === 'try' ? pathTo('try') : '');
  const chosen = subject && (subject.place.targets?.length ?? 0) === 1 && (subject.place.except?.length ?? 0) === 0 ? subject.place.targets?.[0]?.id : null;
  const flat = query.trim() !== '';
  const rows: PlaceRow[] = [];
  if (site) {
    for (const r of placeRows(site, house?.looks, query)) {
      rows.push(r);
      if (!flat && r.strips > 1 && open.has(r.id)) rows.push(...stripRows(site, r.id, house?.looks));
    }
  }
  const ready = site && (form === 'tonight' || (form === 'try' ? mine : house));

  const choose = (id: string) => {
    if (form === 'tonight') {
      navigate(pathTo('place', { place: id }));
      return;
    }
    if (form === 'try' && tried) {
      void send('tryon.change', { item: tried.item, place: { targets: [id], except: [] } });
      return;
    }
    if (form === 'look' && onHouse) {
      setError(null);
      void send('look.change', { look: onHouse.id, place: { targets: [id], except: [] } }).outcome.then((out) => {
        if (out.kind === 'refused') setError(out.fix ? `${out.text} ${out.fix}` : out.text);
        else if (out.kind !== 'done') setError(SAY.unconfirmed);
      });
    }
  };

  const heading = form === 'tonight' ? WORDS.places : form === 'try' ? (tried ? WORDS.putLookOn(tried.name) : WORDS.choosePlace) : onHouse ? SAY.lookIsOn(onHouse.name) : WORDS.choosePlace;

  return (
    <div className={styles.screen}>
      <div className={styles.top}>
        <IconButton icon="down" label={WORDS.close} filled onPress={close} />
        <div className={styles.title}>
          <Heading className={cx(text.h, styles.heading)}>{heading}</Heading>
          {form !== 'tonight' && <p className={cx(text.m, styles.sub)}>{WORDS.choosePlaceSub}</p>}
        </div>
        <span />
      </div>
      {form === 'try' && tried && (
        <div className={cx(tryStyles.frame, styles.frame)}>
          <div className={tryStyles.label}>
            <ContextLine cool />
          </div>
          <HouseStage shell="phone" show="mine" />
        </div>
      )}
      {form !== 'try' && (
        <div className={styles.frame}>
          {form === 'look' && (
            <div className={styles.warm}>
              <ContextLine />
            </div>
          )}
          <HouseStage shell="phone" chosen={form === 'look' ? (onHouse?.place.spans ?? null) : null} />
        </div>
      )}
      <div className={styles.search}>
        <TextField label={WORDS.searchPlaces} placeholder={WORDS.searchPlaces} icon="search" value={query} onChange={setQuery} />
      </div>
      {error && (
        <p className={cx(text.m, styles.reason, styles.bad)} role="alert">
          {error}
        </p>
      )}
      {!ready ? (
        <Shape kind="list" />
      ) : form === 'try' && !tried ? (
        <p className={cx(text.b, styles.none)}>{WORDS.nothingTriedOn}</p>
      ) : form === 'look' && !onHouse ? (
        <div className={styles.none}>
          <p className={cx(text.h)}>{SAY.noLook}</p>
          <p className={cx(text.b, styles.sub)}>{SAY.noLookWhy}</p>
        </div>
      ) : (
        <ul className={styles.list} aria-label={WORDS.places}>
          {rows.map((r) => {
            const on = form !== 'tonight' && r.id === chosen;
            const pic = r.showing ? thumbFor({ look: r.showing.look }, library?.looks) : null;
            const opens = !flat && r.depth < 2 && r.strips > 1;
            const isOpen = open.has(r.id);
            return (
              <li key={`${r.depth}:${r.id}`} className={styles.item}>
                <AriaButton
                  className={cx(styles.row, on && styles.chosen)}
                  data-depth={r.depth}
                  isDisabled={form !== 'tonight' && !lights.live}
                  {...(form === 'tonight' ? {} : { 'aria-pressed': on })}
                  onPress={() => choose(r.id)}
                >
                  <span className={styles.check}>{on && <Icon name="check" size={18} />}</span>
                  <span className={styles.words}>
                    <span className={cx(text.b, styles.name)}>{r.name}</span>
                    <span className={cx(text.m, styles.rowSub)}>
                      {r.unwired && <span className={styles.dash} aria-hidden="true" />}
                      {placeSub(r, flat)}
                    </span>
                  </span>
                  {pic && !r.unwired && <LookRibbon of={pic} width={40} height={22} round />}
                </AriaButton>
                {opens && (
                  <IconButton
                    icon={isOpen ? 'up' : 'down'}
                    label={isOpen ? SAY.shut(r.name) : SAY.open(r.name)}
                    className={styles.opener}
                    onPress={() =>
                      setOpen((s) => {
                        const n = new Set(s);
                        if (n.has(r.id)) n.delete(r.id);
                        else n.add(r.id);
                        return n;
                      })
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {form !== 'tonight' && !lights.live && lights.reason && <p className={cx(text.m, styles.reason)}>{lights.reason}</p>}
    </div>
  );
}
