// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The list of places (p-places): the house in words, which does
// everything tapping the house does. Everything first, then each zone with
// its places; a place made of more than one strip opens to show them, so
// one strip can be chosen. Three forms of the one list (the design's
// table):
//
//   try      opened from the place in a try-on's sentence. "Put {look}
//            on", the try-on above in the cool frame with the cool line
//            "Trying on · this screen only". Choosing changes the try-on's
//            place, on this screen only: nothing reaches the house. A row
//            being chosen says so until the server holds it, and a
//            refusal is said under the list (phone/edits.ts).
//   look     opened from a card's "Change where it is" (slice P4a). "{look}
//            is on", the live house with no frame and the warm line: one
//            tap moves real light. Never the cool frame or the cool line.
//   tonight  opened from "Places" under Tonight's house (slice P5).
//            "Places", the live house, no line. A row opens that place's
//            screen and changes nothing.
//
// The chosen place is the server's, filled with a check. The down arrow
// closes it and loses nothing.

import { useEffect, useRef, useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { useMine } from '../api/mine.ts';
import { useTopic } from '../api/useTopic.ts';
import { LazyHouse as HouseStage } from './LazyHouse.tsx';
import { visitGroup } from './settings/visit.ts';
import { useLights } from '../app/LightsGate.tsx';
import { closeTo, navigate } from '../app/router.ts';
import { act } from '../api/client.ts';
import { pathTo } from '../app/routes.ts';
import { Heading, useTitle } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LookRibbon } from '../app/Thumb.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { ContextLine } from '../kit/Notes.tsx';
import { TextField } from '../kit/TextField.tsx';
import { thumbFor } from './Tonight.tsx';
import { changeTryOn, useLock } from './lock.ts';
import { useShownTryOn } from './putting.ts';
import { useEdits, partOf } from './edits.ts';
import { WORDS } from './tryWords.ts';
import { CONDITION_WORDS, placeRows, placeSub, type PlaceRow } from './places.ts';
import { useSite } from './useSite.ts';
import styles from './PlacePicker.module.css';
import tryStyles from './TryOn.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** The words of a strip's own condition, when it cannot light. */
const STRIP_WORDS = { working: null, not_wired: CONDITION_WORDS.not_wired, repair: CONDITION_WORDS.repair, replace: CONDITION_WORDS.replace } as const;

export type PickerForm = 'try' | 'look' | 'tonight';

const SAY = {
  lookIsOn: (name: string) => `${name} is on`,
  noLook: 'That look is no longer on',
  noLookWhy: 'It ended or was taken off. Tonight shows what is on now.',
  unconfirmed: "We couldn't confirm it moved. The house shows where it is now.",
};

export function PlacePicker({ form = 'try', look: lookId, item }: { form?: PickerForm; look?: string | undefined; item?: string | undefined }) {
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
  const [moving, setMoving] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  // The try-on as shown (WP3's putting.ts: the sentence at the press while Put on is answered).
  const shownTryOn = useShownTryOn();
  // Which sentence of the try-on (?item=; the first without it).
  const tried = shownTryOn?.looks ?? [];
  const look = form === 'try' ? (tried.find((l) => l.item === item) ?? tried[0] ?? null) : null;
  const onHouse = form === 'look' ? (house?.looks?.find((l) => l.id === lookId) ?? null) : null;
  const subject = look ?? onHouse;
  const close = () => closeTo(form === 'try' ? pathTo('try') : '');
  const chosen = form !== 'tonight' && subject && (subject.place.targets?.length ?? 0) === 1 && (subject.place.except?.length ?? 0) === 0 ? subject.place.targets?.[0]?.id : null;
  const rows = site ? placeRows(site, house?.looks, query) : [];

  // Reopened on a strip: its place opens and the list scrolls to it, once, on arrival (never on a later update).
  // The place that holds it with the fewest strips: the nearest, not Everything.
  const parentOfChosen = chosen?.startsWith('run:')
    ? (rows.filter((r) => r.strips.some((st) => `run:${st.id}` === chosen)).sort((a, b) => a.strips.length - b.strips.length)[0]?.id ?? null)
    : null;
  useEffect(() => {
    if (opened.current || !subject || rows.length === 0) return;
    opened.current = true;
    if (parentOfChosen) setOpen(parentOfChosen);
    requestAnimationFrame(() => chosenRow.current?.scrollIntoView({ block: 'center' }));
  }, [subject, rows.length, parentOfChosen]);
  const busy = form === 'try' ? edits.busy(partOf('place', look?.item ?? '')) : moving.busy;
  // The try-on's lock (phone/lock.ts) for its form. From Tonight a row only
  // opens a screen: it changes no lights, so it stays live.
  const why = form === 'tonight' ? null : !lights.live ? lights.reason : form === 'try' ? lock : null;
  const error = form === 'try' ? edits.error(partOf('place', look?.item ?? '')) : moving.error;

  const choose = (id: string) => {
    if (form === 'tonight') {
      navigate(pathTo('place', { place: id }));
      return;
    }
    if (!subject || id === chosen) return;
    setAsked(id);
    if (look) {
      changeTryOn(partOf('place', look.item), { item: look.item, place: { targets: [id], except: [] } });
      return;
    }
    if (onHouse) {
      setMoving({ busy: true, error: null });
      // Part of the visit to the look's screens: one step for Undo with Adjust's other changes (settings/visit.ts).
      const sent = act('look.change', { look: onHouse.id, place: { targets: [id], except: [] } }, { group: visitGroup(onHouse.id) });
      void sent.outcome.then((out) => {
        const words = out.kind === 'done' ? null : out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : out.text) : SAY.unconfirmed;
        setMoving({ busy: false, error: words });
      });
    }
  };
  const heading: string = form === 'tonight' ? WORDS.places : form === 'look' ? (onHouse ? SAY.lookIsOn(onHouse.name) : WORDS.choosePlace) : look ? WORDS.putLookOn(look.name) : WORDS.choosePlace;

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
          {...(form === 'tonight' ? {} : { 'aria-pressed': on })}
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
  useTitle(form === 'look' ? heading : null);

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
      {look && (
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
          <HouseStage shell="phone" chosen={onHouse?.place.spans ?? null} />
        </div>
      )}
      <div className={styles.search}>
        <TextField label={WORDS.searchPlaces} placeholder={WORDS.searchPlaces} icon="search" value={query} onChange={setQuery} />
      </div>
      {error && (
        <p className={cx(text.m, tryStyles.partError, styles.error)} role="alert">
          {error}
        </p>
      )}
      {!site || (form === 'try' ? !mine : form === 'look' ? !house : false) ? (
        <Shape kind="list" />
      ) : form === 'try' && !look ? (
        <p className={cx(text.b, styles.none)}>{WORDS.nothingTriedOn}</p>
      ) : form === 'look' && !onHouse ? (
        <div className={styles.none}>
          <p className={cx(text.h)}>{SAY.noLook}</p>
          <p className={cx(text.b, styles.sub)}>{SAY.noLookWhy}</p>
        </div>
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
