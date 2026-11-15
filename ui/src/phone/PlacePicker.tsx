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
//            refusal is said under the list (app/edits.ts).
//   look     opened from a card's "Change where it is" (slice P4a). "{look}
//            is on", the live house with no frame and the warm line: one
//            tap moves real light. Never the cool frame or the cool line.
//   tonight  opened from "Places" under Tonight's house (slice P5).
//            "Places", the live house, no line. A row opens that place's
//            screen and changes nothing.
//
// The chosen place is the server's, filled with a check. The down arrow
// closes it and loses nothing.

import { useSubjectIn } from '../kit/subject.ts';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { useMine } from '../api/mine.ts';
import { useTopic } from '../api/useTopic.ts';
import { LazyHouse as HouseStage } from './LazyHouse.tsx';
import { changedIn, visitGroup } from './settings/visit.ts';
import { useLights } from '../app/LightsGate.tsx';
import { closeTo, navigate } from '../app/router.ts';
import { act } from '../api/client.ts';
import { pathTo } from '../app/routes.ts';
import type { PickEvent } from '../house/house.ts';
import { tapped } from './place.ts';
import { Heading, useTitle } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LookRibbon } from '../app/Thumb.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { Ladder } from '../kit/Ladder.tsx';
import { ContextLine } from '../kit/Notes.tsx';
import { TextField } from '../kit/TextField.tsx';
import { thumbFor } from './Tonight.tsx';
import { changeTryOn, useLock } from '../app/lock.ts';
import { useShownTryOn } from '../app/putting.ts';
import { useEdits, partOf } from '../app/edits.ts';
import { WORDS } from '../app/tryWords.ts';
import { Link } from '../app/Link.tsx';
import { CONDITION_WORDS, chosenPlace, holders, parentOfChosen, placeRows, placeSub, type PlaceRow } from '../app/places.ts';
import { useSite } from '../app/useSite.ts';
import { LOOK_GONE, lookIsOn } from '../app/page.ts';
import { holdOpen, openScroll } from '../app/listOpen.ts';
import styles from './PlacePicker.module.css';
import tryStyles from './TryOn.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** The words of a strip's own condition, when it cannot light. */
const STRIP_WORDS = { working: null, not_wired: CONDITION_WORDS.not_wired, repair: CONDITION_WORDS.repair, replace: CONDITION_WORDS.replace } as const;

export type PickerForm = 'try' | 'look' | 'tonight';

const SAY = {
  noLookWhy: 'It ended or was taken off. Tonight shows what is on now.',
  unconfirmed: "We couldn't confirm it moved. The house shows where it is now.",
};

/** The ladder's name over a look's list of places (FX1c, PT12), as a place's sheet names its own. */
const HOW_WIDE = 'How wide';

export function PlacePicker({ form = 'try' }: { form?: PickerForm }) {
  // What it moves is the subject open here (decision 31's addendum): the try-on's sentence its screen resolved
  // (TryItem), or the look on the house; from Tonight, nothing (a row only opens a place).
  const moves = useSubjectIn(form === 'try' ? ['item'] : form === 'look' ? ['look'] : []);
  const item = form === 'try' ? (moves?.id ?? '') : '';
  const lookId = form === 'look' ? (moves?.id ?? '') : '';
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
  // Its sentence, as resolved above it: one named and gone is gone, never another (decision 31's addendum, item 2).
  const tried = shownTryOn?.looks ?? [];
  const look = form === 'try' ? (tried.find((l) => l.item === item) ?? null) : null;
  const onHouse = form === 'look' ? (house?.looks?.find((l) => l.id === lookId) ?? null) : null;
  const subject = look ?? onHouse;
  const close = () => closeTo(form === 'try' ? pathTo('try') : form === 'look' ? pathTo('look', { look: lookId }) : '');
  // Whether this list is still the screen: an answer that comes after leaving moves nothing.
  const here = useRef(true);
  useEffect(() => () => {
    here.current = false;
  }, []);
  const chosen = form !== 'tonight' && subject ? chosenPlace(subject.place) : null;
  const rows = site ? placeRows(site, house, query) : [];
  const wider = site && form !== 'tonight' ? holders(site, chosen) : [];
  const nameOf = (id: string) => (id.startsWith('run:') ? site?.strips?.find((st) => st.id === id.slice(4))?.name : site?.places?.find((p) => p.id === id)?.name) ?? id;

  // Reopened on a strip: its place opens and the list scrolls to it, once, on arrival (never on a later update).
  // The place that holds it with the fewest strips: the nearest, not Everything (places.ts).
  const parent = parentOfChosen(rows, chosen);
  // Where it opens (FX1c, PT10, PT12; app/listOpen.ts): a whole row at the pinned head's lower edge, never the picture
  // half under the head, and the places that hold the chosen one above it, in view.
  const listRef = useRef<HTMLUListElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const tailRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (opened.current || !subject || rows.length === 0) return;
    opened.current = true;
    if (parent) setOpen(parent);
    requestAnimationFrame(() => {
      const list = listRef.current;
      const head = headRef.current;
      const screen = list?.closest<HTMLElement>('[data-sheet]');
      if (!list || !head || !screen || !here.current) return;
      holding.current = holdOpen(() => opening(list, head, screen, tailRef.current), [screen, head, document.body], list);
    });
  }, [subject, rows.length, parent]);
  // The hold ends with the screen (a later update of the house leaves it be).
  const holding = useRef<(() => void) | null>(null);
  useEffect(() => () => holding.current?.(), []);
  const busy = form === 'try' ? edits.busy(partOf('place', look?.item ?? '')) : moving.busy;
  // The try-on's lock (app/lock.ts) for its form. From Tonight a row only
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
    // Choosing completes the choice (FX1, D8): back at the screen that asked, which shows the place chosen,
    // its change waiting or answered there (the sentence's place part says a refusal). A change the lock
    // refuses keeps the list open, with its reason.
    if (look) {
      if (changeTryOn(partOf('place', item), { item, place: { targets: [id], except: [] } })) close();
      return;
    }
    if (onHouse) {
      setMoving({ busy: true, error: null });
      // Part of the visit to the look's screens: one step for Undo with Adjust's other changes (settings/visit.ts).
      const sent = act('look.change', { look: lookId, place: { targets: [id], except: [] } }, { group: visitGroup(lookId) });
      // The house moves at once: back at the look's screen once the house has it; a refusal stays here, said.
      void sent.outcome.then((out) => {
        const words = out.kind === 'done' ? null : out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : out.text) : SAY.unconfirmed;
        setMoving({ busy: false, error: words });
        // Adjust, where this lands, offers the visit's Undo (FX1c, PT18, PT37).
        if (out.kind === 'done') changedIn(lookId);
        if (out.kind === 'done' && here.current) close();
      });
    }
  };
  // The house above the list is tapped as Tonight's is (FX1c, PT21: "or tap the house", and the screen says so): a
  // strip's place, then a tap on it again the next rung out; from Tonight that place opens, here it is chosen as its
  // row would be.
  const lastPicked = useRef<{ strip: string; place: string } | null>(null);
  const pick = (e: PickEvent) => {
    if (!site || e.hold) return;
    const t = tapped(site.strips ?? [], e.strip, lastPicked.current ?? { strip: null, place: null });
    if (!t) return;
    lastPicked.current = t;
    if (form === 'tonight') {
      navigate(pathTo('place', { place: t.place }, { strip: t.strip }));
      return;
    }
    choose((site.places ?? []).some((p) => p.id === t.place) ? t.place : `run:${t.strip}`);
  };
  const heading: string = form === 'tonight' ? WORDS.places : form === 'look' ? (onHouse ? lookIsOn(onHouse.name) : WORDS.choosePlace) : look ? WORDS.putLookOn(look.name) : WORDS.choosePlace;

  // One Tab stop for the whole list (FX1c, PT38): the row last focused, at first the chosen one, else the first; the
  // arrow keys move among the rows shown (a place's strips too, once opened), right opens a place's strips, left
  // closes them or goes from a strip back to its place.
  const [focusAt, setFocusAt] = useState<string | null>(null);
  const shown = rows.flatMap((r) => [r.id, ...(open === r.id ? r.strips.map((st) => `run:${st.id}`) : [])]);
  const stop = [focusAt, chosen].find((id): id is string => id !== null && shown.includes(id)) ?? shown[0] ?? null;
  const arrows = (e: KeyboardEvent<HTMLUListElement>) => {
    const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-row]')];
    const at = buttons.findIndex((b) => b === document.activeElement);
    if (at < 0) return;
    const id = buttons[at]?.dataset.row ?? '';
    const r = rows.find((x) => x.id === id);
    const go = (i: number) => buttons[Math.max(0, Math.min(buttons.length - 1, i))]?.focus();
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(buttons.length - 1);
    else if (e.key === 'ArrowRight' && r && r.strips.length > 0) setOpen(r.id);
    else if (e.key === 'ArrowLeft' && r && open === r.id) setOpen(null);
    else if (e.key === 'ArrowLeft' && id.startsWith('run:') && open) buttons.find((b) => b.dataset.row === open)?.focus();
    else return;
    e.preventDefault();
  };

  const row = (id: string, name: string, sub: string, depth: number, extra?: { r: PlaceRow }) => {
    const on = id === chosen;
    const waiting = busy && asked === id;
    const r = extra?.r;
    // Every swatch is a look's dots, what the row names (FX1c, PT32): the look on all of it or on part of it, or with
    // several, the top one's (its second line counts them). Never a hatch the key does not name.
    const shown = r?.showing && !r.condition ? (r.showing.kind === 'mixed' ? r.showing.top : r.showing.look) : null;
    const pic = shown ? thumbFor({ look: shown }, library?.looks) : null;
    return (
      <div className={styles.rowLine} data-row-line>
        <AriaButton
          className={cx(styles.row, on && styles.chosen)}
          // The list is one Tab stop; the arrow keys move among its rows (FX1c, PT38).
          excludeFromTabOrder={id !== stop}
          onFocus={() => setFocusAt(id)}
          data-row={id}
          data-depth={depth}
          data-everything={id === site?.everything || undefined}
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
            // A chevron to the side while closed, down while open (FX1c, PT7): not "add", and not the sheet's Close,
            // which is a down arrow in a filled disc (FX1b, P39): no disc when open either; its name says which.
            icon={open === r.id ? 'down' : 'right'}
            label={open === r.id ? WORDS.hideStrips(r.name) : WORDS.showStrips(r.name)}
            onPress={() => setOpen(open === r.id ? null : r.id)}
            // Not a Tab stop of its own: the arrow keys open and close a place's strips from its row (FX1c, PT38).
            tabStop={false}
          />
        )}
      </div>
    );
  };
  useTitle(form === 'look' ? heading : null);

  // A sentence named and gone (put on, dropped): said so, with the way back, never another sentence's place.
  if (form === 'try' && item && !look && tried.length > 0)
    return (
      <div className={styles.screen}>
        <div className={styles.top}>
          <IconButton icon="down" label={WORDS.close} filled onPress={close} />
          <div className={styles.title}>
            <Heading className={cx(text.h, styles.heading)}>{WORDS.choosePlace}</Heading>
          </div>
          <span />
        </div>
        <p className={cx(text.b)} role="status">
          {WORDS.tryOnGone}
        </p>
        <Link to="try" className={cx(text.b)}>
          {WORDS.backToTryOn}
        </Link>
      </div>
    );

  return (
    <div className={styles.screen} data-sheet>
      <div className={styles.top} ref={headRef}>
        <IconButton icon="down" label={WORDS.close} filled onPress={close} />
        <div className={styles.title}>
          <Heading className={cx(text.h, styles.heading)}>{heading}</Heading>
          {form !== 'tonight' && <p className={cx(text.m, styles.sub)}>{WORDS.choosePlaceSub}</p>}
        </div>
        {/* Search, in view wherever the list is (FX1c, PT21): one tap brings the field into view with the keyboard in it. */}
        <IconButton
          icon="search"
          label={WORDS.searchPlaces}
          onPress={() => {
            const field = searchRef.current;
            field?.scrollIntoView({ block: 'center' });
            field?.querySelector('input')?.focus({ preventScroll: true });
          }}
        />
        {/* Which form this is, kept in view with the title and Close wherever the list is scrolled (FX1b, P7): the
            cool line where a tap changes only this screen's try-on, the warm one where a tap moves real light. */}
        {form !== 'tonight' && (
          <div className={cx(styles.formLine, form === 'look' && styles.warm)}>
            <ContextLine cool={form === 'try'} />
          </div>
        )}
        {/* The places that hold the chosen one, nearest to Everything, in view as the list opens and wherever it is
            scrolled, each one tap as a row is (FX1c, PT12): the ladder a place's sheet has. */}
        {wider.length > 0 && chosen && (
          <div className={cx(styles.wider)}>
            <Ladder showChosen label={HOW_WIDE} rungs={[{ id: chosen, label: nameOf(chosen) }, ...wider.map((p) => ({ id: p.id, label: p.name }))]} value={chosen} disabled={why} onChange={(id) => choose(id)} />
          </div>
        )}
      </div>
      {look && (
        <div className={cx(tryStyles.frame, styles.frame)}>
          <HouseStage shell="phone" show="mine" onPick={pick} />
        </div>
      )}
      {form !== 'try' && (
        <div className={styles.frame}>
          <HouseStage shell="phone" chosen={onHouse?.place.spans ?? null} onPick={pick} />
        </div>
      )}
      <div className={styles.search} hidden={form === 'try' && mine !== undefined && !look} ref={searchRef}>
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
        // The try-on's one empty state, with the way to the looks (FX1b, P15).
        <div className={styles.none}>
          <p className={cx(text.b)}>{WORDS.nothingTriedOn}</p>
          <Link to={pathTo('looks')} className={cx(text.b, tryStyles.seeAll)}>
            {WORDS.seeAllLooks}
          </Link>
        </div>
      ) : form === 'look' && !onHouse ? (
        <div className={styles.none}>
          <p className={cx(text.h)}>{LOOK_GONE}</p>
          <p className={cx(text.b, styles.sub)}>{SAY.noLookWhy}</p>
        </div>
      ) : (
        <ul className={styles.list} aria-label={WORDS.places} ref={listRef} onKeyDown={arrows}>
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
      <div ref={tailRef} className={styles.tail} aria-hidden="true" />
    </div>
  );
}

/**
 * opening measures a list of places as laid out now and says where it opens (app/listOpen.ts's openScroll): the
 * chosen row (aria-pressed), the places that hold it, the pinned head, and where the screen stops showing.
 */
function opening(list: HTMLElement, head: HTMLElement, screen: HTMLElement, tail: HTMLElement | null): number {
  const lines = [...list.querySelectorAll<HTMLElement>('[data-row-line]')];
  const chosenAt = lines.findIndex((e) => e.querySelector('[aria-pressed="true"]'));
  if (chosenAt < 0) return window.scrollY;
  const depth = (e: HTMLElement | undefined) => Number(e?.querySelector('[data-depth]')?.getAttribute('data-depth') ?? 0);
  // The places that hold it: each row above it of a lesser depth, nearest first; Everything holds every row.
  let above = chosenAt;
  for (let j = chosenAt - 1, d = depth(lines[chosenAt]); j >= 0 && d > 0; j--) {
    if (depth(lines[j]) < d && !lines[j]?.querySelector('[data-everything]')) {
      above = j;
      d = depth(lines[j]);
    }
  }
  // The sheet may still be sliding up (a transform): its rows are measured where it comes to rest.
  const t = getComputedStyle(screen).transform;
  const y0 = window.scrollY - (t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0);
  const boxes = lines.map((e) => {
    const r = e.getBoundingClientRect();
    return { top: r.top + y0, bottom: r.bottom + y0 };
  });
  const view = document.querySelector('nav[data-tabs]')?.getBoundingClientRect().top ?? window.innerHeight;
  const most = (document.scrollingElement?.scrollHeight ?? 0) - (tail?.offsetHeight ?? 0) - window.innerHeight;
  const y = openScroll({ head: head.getBoundingClientRect().height, view, rows: boxes, chosen: chosenAt, above, most });
  // A row near the list's end can start at the head's edge only if the page scrolls that far: room under it (less than a row).
  tail?.style.setProperty('--tail', y > most ? `${Math.ceil(y - most)}px` : '0px');
  return y;
}
