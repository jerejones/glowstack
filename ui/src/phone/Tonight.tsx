// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tonight, the phone's home screen: what is the house wearing?
//
// The house has its space to itself, with the key one line beneath it.
// Then what is on, read top down as a short paragraph: each look a card
// (its name, where it is, the time it has left and its brightness), the
// cards joined by the words "on top of". Beyond three looks the newest two
// stay whole and the rest fold to one line each, under "on top of N more";
// nothing is cut off and a long place wraps. With nothing on, the screen
// says the house is dark and offers the favorites. The favorites (or, with
// none, the first looks) sit at the end in thumb reach; tapping one starts
// a try-on, which changes no lights. Undo stays until the next change.
//
// Everything here is read from the topics (house, dimmers, looks, server)
// and follows them live, whoever made the change. While the topics have
// not come, the screen is its own shape in gray.

import { createContext, Suspense, useContext, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { later } from './later.ts';
import { useLink } from '../api/connection.ts';
import { act, useUndo } from '../api/client.ts';
import type { HouseLook, LibraryLook } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { LazyHouse as HouseStage } from './LazyHouse.tsx';
import { Link } from '../app/Link.tsx';
import { navigate } from '../app/router.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LookRibbon, LookThumb } from '../app/Thumb.tsx';
import { placeLine } from '../app/placeLine.ts';
import { Button } from '../kit/Button.tsx';
import { Card, collapseMs } from '../kit/Card.tsx';
import { useGated } from '../kit/control.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { Icon } from '../kit/Icon.tsx';
import type { ThumbOf } from '../api/thumbs.ts';
import { pathTo } from '../app/routes.ts';
import { storedTryFirst } from '../app/deviceStore.ts';
import { clock, WORDS } from '../words.ts';
import { useSite } from './useSite.ts';
import { cardForm, favoritesRow, fold, onTheHouse, percent, timeLeft } from './tonight.ts';
import { tagText } from './others.ts';
import { useMark } from './useOthers.ts';
import { vars } from '../styles/vars.ts';
import styles from './Tonight.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

// The dialog Undo asks with loads only when it is needed: Tonight is the first load.
// A card's strip and menu load after the first paint; meanwhile the card shows its still picture.
// If their code cannot be fetched, the card keeps its still picture and its "more" button stays off.
const CardStrip = later(() => import('./CardControls.tsx').then((m) => m.CardStrip), ({ look, of }: { look: HouseLook; of: ThumbOf | null }) => <Level of={of} value={look.brightness} off />);
const CardMenu = later(() => import('./CardControls.tsx').then((m) => m.CardMenu), ({ look }: { look: HouseLook; onTakeOff: () => void; inCard?: boolean }) => <MoreLoading name={look.name} />);
// Undo is drawn only once there is something to undo, so it loads then: Tonight is the first load.
const UndoButton = later(() => import('./UndoButton.tsx').then((m) => m.UndoButton), () => null);

/**
 * InCard says these cards are the dashboard card's (/card, phone/DashCard.tsx):
 * everything but a look's brightness, Take off and Undo opens Glowstack
 * itself, in a window of its own, and says so with the arrow that points
 * up and out (the design's "Embedded in a home-automation dashboard").
 */
export const InCard = createContext(false);

/** outward is what a link inside the dashboard card adds: it opens Glowstack in its own window. */
export const outward = { target: '_blank', rel: 'noopener' } as const;

/** useNow is the time of day, again every 15 s: enough for "9 min left". */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** thumbFor is the picture of a look on the house: its saved look's thumbnail when it has one. */
export function thumbFor(l: Pick<HouseLook, 'look'>, library: readonly LibraryLook[] | null | undefined): ThumbOf | null {
  const saved = l.look ? library?.find((x) => x.id === l.look) : undefined;
  if (saved) return { url: saved.thumb };
  return l.look ? { look: l.look } : null;
}

/** The look's brightness as a still picture: its dots, lit up to the level. The card's strip (CardControls) takes its place once loaded. */
function Level({ of, value, off }: { of: ThumbOf | null; value: number; off: boolean }) {
  return (
    <p className={cx(styles.bright)}>
      <span className={cx(styles.level)} aria-hidden="true">
        <Icon name="sun" size={18} className={cx(styles.sun)} />
        <span className={cx(styles.trough)}>
          <span className={cx(styles.fill)} style={vars({ '--at': String(Math.max(0, Math.min(1, value))) })}>
            <LookRibbon of={of} width={400} height={20} round off={off} />
          </span>
        </span>
      </span>
      <span className={cx(text.h, styles.pct)} role="img" aria-label={`Brightness ${percent(value)}`}>
        {percent(value)}
      </span>
    </p>
  );
}

/** The card's "more" button while its menu loads: the same button, not yet working. */
function MoreLoading({ name }: { name: string }) {
  return <IconButton icon="more" label={`More for ${name}`} filled disabled="Loading…" />;
}

/** What a card needs from Tonight to act on its look. */
export interface Acts {
  takeOff: (id: string) => void;
  /** Taking it off was refused or not confirmed: the words, at the card. */
  errors: ReadonlyMap<string, string>;
}

/** The swipe that takes a look off: leftward, from anywhere on the card but its controls and the screen's left edge (Safari's Back). */
/**
 * useSwipe is the swipe that takes a look off, as the kit's controls are
 * gestures (F6.11, F6.12; WP4 review 1, M1 and M2):
 *
 * - One touch is one thing, decided once. A touch that starts on a part
 *   that owns its own touches (the card's brightness strip, its buttons
 *   and links: `[data-own-touch]`) is never a swipe; one that starts on
 *   the rest of the card is a swipe only once it has gone left, and is
 *   given up for good as soon as it goes up or down (a scroll).
 * - It needs a permit from its own gesture (useGated): a touch that starts
 *   while the link is not live gets none, and losing the link voids the
 *   permit of a swipe under way and cancels it; lifting the finger after
 *   the link is back takes nothing off.
 */
function useSwipe(onAway: () => void) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ id: number; x: number; y: number; on: boolean } | null>(null);
  // The kit's guard (F6): the swipe's right to take the look off is its
  // gesture's, decided when the finger goes down and judged at the lift
  // (report); inert is the kit's one test of whether it may act.
  const { inert, report, guard } = useGated({ changesLights: true });
  // Inert while a swipe is under way: it is over, and nothing comes of it.
  useEffect(() => {
    if (!inert) return;
    start.current = null;
    setDx(0);
  }, [inert]);
  const handlers = {
    onPointerDownCapture: guard.onPointerDownCapture,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      start.current = null;
      if (e.pointerType === 'mouse' || e.clientX < EDGE_PX || inert) return;
      if ((e.target as Element).closest('[data-own-touch], button, a, input, [role="button"], [role="slider"]')) return;
      start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const s = start.current;
      if (!s || s.id !== e.pointerId) return;
      const x = e.clientX - s.x;
      if (!s.on) {
        if (Math.abs(e.clientY - s.y) > 10) {
          start.current = null; // a scroll
          return;
        }
        if (x > -12) return;
        s.on = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      setDx(Math.min(0, x));
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      const s = start.current;
      start.current = null;
      if (!s?.on || s.id !== e.pointerId) return;
      const w = e.currentTarget.getBoundingClientRect().width;
      setDx(0);
      if (e.clientX - s.x < -w * SWIPE_SHARE) report(onAway)();
    },
    onPointerCancel: () => {
      start.current = null;
      setDx(0);
    },
  };
  return { dx, handlers };
}

/** How far a card is swiped before it is taken off: a share of its width. */
const SWIPE_SHARE = 0.4;
/** A touch this close to the screen's left edge is the browser's Back, not a swipe. */
const EDGE_PX = 24;

function Swipeable({ name, onAway, pulse, children }: { name: string; onAway: () => void; pulse: boolean; children: ReactNode }) {
  const { dx, handlers } = useSwipe(onAway);
  return (
    <div className={cx(styles.swipe)} data-swiping={dx < 0 || undefined} data-pulse={pulse || undefined} {...handlers}>
      {dx < 0 && (
        <span className={cx(text.m, styles.swipeOff)} aria-hidden="true">
          Take off {name}
        </span>
      )}
      <div className={cx(styles.swipeBody)} style={vars({ '--dx': `${dx}px` })}>
        {children}
      </div>
    </div>
  );
}

export function LookCard({ look, of, place, now, stale, acts, leaving }: { look: HouseLook; of: ThumbOf | null; place: string; now: number; stale: boolean; acts: Acts; leaving: boolean }) {
  const left = timeLeft(look.until, now, clock);
  const form = cardForm(look);
  const mark = useMark('look', look.id);
  const inCard = useContext(InCard);
  const takeOff = () => acts.takeOff(look.id);
  const error = acts.errors.get(look.id);
  return (
    <Swipeable name={look.name} onAway={takeOff} pulse={mark.pulse}>
      {/* With the amber line in place of its place, the card's own name still says where it is. */}
      <Card className={cx(styles.card)} pulse={mark.pulse} leaving={leaving} label={form.kind === 'amber' ? `${look.name} on ${place}` : undefined}>
        <div className={cx(styles.top)}>
          <p className={cx(styles.title)}>
            <span className={cx(text.h, styles.name)}>{look.name}</span>{' '}
            {form.kind !== 'amber' && <span className={cx(text.b, styles.on)}>on {place}</span>}
            {left && (
              <>
                {' '}
                <span className={cx(text.m, styles.left)}>{left}</span>
              </>
            )}
            {look.see_through.mode !== 'off' && (
              <>
                {' '}
                <span className={cx(text.m, styles.left, styles.seeThrough)}>See-through</span>
              </>
            )}
          </p>
          <span className={cx(styles.own)} data-own-touch>
            <Suspense fallback={<MoreLoading name={look.name} />}>
              <CardMenu look={look} onTakeOff={takeOff} inCard={inCard} />
            </Suspense>
            <ToAdjust look={look} />
          </span>
        </div>
        {mark.tag && (
          <p className={cx(styles.tagLine)}>
            <span className={cx(text.m, styles.left)}>{tagText({ label: mark.tag })}</span>
          </p>
        )}
        {form.kind === 'amber' && (
          <Link to={pathTo('why-look', { look: look.id })} className={cx(text.b, styles.amber)} {...(inCard ? outward : {})}>
            <Icon name="alert" size={18} />
            {WORDS.notShowing(form.text)}
          </Link>
        )}
        {/* The strip owns every touch that starts on it: a brightness drag is never a swipe. */}
        <div className={cx(styles.own)} data-own-touch>
          <Suspense fallback={<Level of={of} value={look.brightness} off={stale} />}>
            <CardStrip look={look} of={of} />
          </Suspense>
        </div>
        {error && (
          <p className={cx(text.m, styles.error)} role="alert">
            {error}
          </p>
        )}
      </Card>
    </Swipeable>
  );
}

/**
 * ToAdjust is the card's arrow: the look's own screen, Adjust (p-tonight's
 * ">"), where changes go to the house as they are made; or, on a phone set
 * to try changes on screen first (This phone), a try-on of the look.
 */
function ToAdjust({ look }: { look: HouseLook }) {
  // Read as the arrow is drawn: This phone is another screen, and Tonight is drawn anew on coming back.
  const first = storedTryFirst();
  if (useContext(InCard)) {
    return (
      <Link to={pathTo('look', { look: look.id })} className={cx(styles.toAdjust)} aria-label={`Open ${look.name} in Glowstack`} {...outward}>
        <Icon name="ext" size={22} />
      </Link>
    );
  }
  return (
    <Link
      to={first ? pathTo('try', {}, { edit: look.id }) : pathTo('look', { look: look.id })}
      className={cx(styles.toAdjust)}
      aria-label={first ? WORDS.tryFirstLook(look.name) : WORDS.adjust(look.name)}
    >
      <Icon name="right" size={22} />
    </Link>
  );
}

/** A look in one line: folded under "on top of N more", or one that cannot show (not wired yet, hidden under newer looks). */
export function LookLine({ look, of, place, now, stale, acts, leaving }: { look: HouseLook; of: ThumbOf | null; place: string; now: number; stale: boolean; acts: Acts; leaving: boolean }) {
  const left = timeLeft(look.until, now, clock);
  const form = cardForm(look);
  const mark = useMark('look', look.id);
  const inCard = useContext(InCard);
  const takeOff = () => acts.takeOff(look.id);
  const error = acts.errors.get(look.id);
  return (
    <Swipeable name={look.name} onAway={takeOff} pulse={mark.pulse}>
      <div className={cx(styles.line, form.kind === 'unwired' && styles.unwired, mark.pulse && styles.linePulse, leaving && styles.lineLeaving)}>
        <LookRibbon of={of} width={28} height={20} round={false} off={stale || form.kind === 'unwired'} />
        <p className={cx(text.b, styles.lineWords)}>
          <span className={cx(styles.lineName)}>{look.name}</span> on {place}
          {form.kind === 'unwired' && ` · ${WORDS.notWiredYet}`}
          {form.kind === 'hidden' && ` · ${form.text}`}
          {form.kind === 'amber' && <span className={cx(styles.amberWords)}> · {WORDS.notShowing(form.text)}</span>}
          {left && ` · ${left}`}
          {mark.tag && (
            <>
              {' '}
              <span className={cx(text.m, styles.left)}>{tagText({ label: mark.tag })}</span>
            </>
          )}
        </p>
        {form.kind === 'unwired' || form.kind === 'amber' ? (
          <Link to={pathTo('why-look', { look: look.id })} className={cx(text.b, styles.lineAct)} aria-label={WORDS.whyDark(look.name)} {...(inCard ? outward : {})}>
            {WORDS.why}
          </Link>
        ) : form.kind === 'hidden' ? (
          <Button tone="quiet" size="sm" changesLights onPress={takeOff}>
            {WORDS.takeOff}
          </Button>
        ) : (
          <span className={cx(text.b, styles.linePct)} role="img" aria-label={`Brightness ${percent(look.brightness)}`}>
            {percent(look.brightness)}
          </span>
        )}
        <span className={cx(styles.own)} data-own-touch>
          <Suspense fallback={<MoreLoading name={look.name} />}>
            <CardMenu look={look} onTakeOff={takeOff} inCard={inCard} />
          </Suspense>
          <ToAdjust look={look} />
        </span>
      </div>
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
    </Swipeable>
  );
}

/** Over is the words between two cards: the stack's order, said in place. */
export function Over({ more }: { more?: number }) {
  return <p className={cx(text.m, styles.over)}>{more ? `on top of ${more} more` : 'on top of'}</p>;
}

/**
 * The dimmers' level, beside the heading: the whole house's, amber when a
 * dimmer is at 0%. It opens nothing yet: the dimmers sheet is P4b's, so
 * until then it is words, not a button that leads to an unbuilt screen.
 */
function DimmersButton() {
  const dimmers = useTopic('dimmers');
  const mark = useMark('dimmer', '');
  const house = dimmers?.house.level ?? 1;
  const anyOff = house === 0 || (dimmers?.zones ?? []).some((z) => z.level === 0);
  return (
    <span className={cx(styles.pillWith)}>
      <span className={cx(mark.pulse && styles.pillPulse)} data-pulse={mark.pulse || undefined}>
        <Button tone="pill" size="sm" icon="sun" trail="right" warn={anyOff} onPress={() => navigate(pathTo('dimmers'))}>
          {WORDS.dimmersPill(percent(house))}
        </Button>
      </span>
      {/* Who changed the whole house, for a minute; it waits while a thumb is down (useMark), so nothing moves under it. */}
      {mark.tag && <span className={cx(text.m, styles.left)}>{tagText({ label: mark.tag })}</span>}
    </span>
  );
}

function Favorites({ looks, onHouse }: { looks: readonly LibraryLook[] | null | undefined; onHouse: boolean }) {
  const row = favoritesRow(looks);
  const tryOn = (l: LibraryLook) => pathTo('try', {}, { look: l.id });
  if (!onHouse) {
    // Nothing on: the favorites large, then every look.
    return (
      <section className={cx(styles.dark)} aria-labelledby="tonight-favs">
        <h2 id="tonight-favs" className={cx(text.cap, styles.cap)}>
          {row.title}
        </h2>
        <ul className={cx(styles.tiles)}>
          {row.looks.slice(0, 3).map((l) => (
            <li key={l.id}>
              <Link to={tryOn(l)} className={cx(styles.tile)} aria-label={WORDS.tryOnLook(l.name)}>
                <span className={cx(styles.tileThumb)}>
                  <LookThumb of={{ url: l.thumb }} />
                </span>
                <span className={cx(text.b, styles.tileName)}>{l.name}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Link to={pathTo('looks')} className={cx(text.b, styles.seeAll)}>
          <Icon name="looks" size={22} />
          {WORDS.seeAllLooks}
        </Link>
        {row.choose && (
          <Link to={pathTo('looks-manage')} className={cx(text.b, styles.seeAll)}>
            <Icon name="star" size={22} />
            {WORDS.chooseFavorites}
          </Link>
        )}
      </section>
    );
  }
  return (
    <section className={cx(styles.favs)} aria-label={row.title}>
      <div className={styles.favRow} role="group" aria-label={row.title}>
        <Link to={pathTo('looks')} className={cx(text.m, styles.fv, styles.fvAll)}>
          <Icon name="plus" size={18} />
          {WORDS.putOnChip}
        </Link>
        {row.looks.map((l) => (
          <Link key={l.id} to={tryOn(l)} className={cx(text.m, styles.fv)} aria-label={WORDS.tryOnLook(l.name)}>
            <LookRibbon of={{ url: l.thumb }} width={32} height={32} />
            {l.name}
          </Link>
        ))}
        {/* With no favorites the row is the first looks, and ends with the way to choose some (plan 3.7). */}
        {row.choose && (
          <Link to={pathTo('looks-manage')} className={cx(text.m, styles.fv, styles.fvAll)}>
            <Icon name="star" size={18} />
            {WORDS.chooseFavorites}
          </Link>
        )}
      </div>
    </section>
  );
}

/** Said at a card when Glowstack restarted before it answered its take-off (tryWords' sentence, kept here for the first load). */
const RESTARTED_PENDING = "Glowstack restarted before it answered. This is what's on now.";

/** A look being taken off here, kept on screen while its card collapses. */
interface Leaving {
  look: HouseLook;
  index: number;
}

/** withLeaving puts back, where they were, the looks whose cards are still collapsing. */
export function withLeaving(looks: readonly HouseLook[], leaving: ReadonlyMap<string, Leaving>): HouseLook[] {
  const out = [...looks];
  for (const [id, l] of leaving) if (!out.some((x) => x.id === id)) out.splice(Math.min(l.index, out.length), 0, l.look);
  return out;
}

/**
 * useTakeOff takes a look off from its card: the card collapses at once,
 * and stays collapsed until the house no longer has it; a refusal (or no
 * answer) brings it back with the words at the card.
 */
export function useTakeOff(looks: readonly HouseLook[] | null) {
  const [leaving, setLeaving] = useState<ReadonlyMap<string, Leaving>>(new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const looksRef = useRef(looks);
  looksRef.current = looks;
  const drop = (id: string) =>
    setLeaving((m) => {
      const n = new Map(m);
      n.delete(id);
      return n;
    });
  const takeOff = (id: string) => {
    // Built from the card pressed: its look, and nothing read later.
    const all = looksRef.current ?? [];
    const index = all.findIndex((l) => l.id === id);
    const look = all[index];
    if (!look) return;
    setErrors((m) => {
      const n = new Map(m);
      n.delete(id);
      return n;
    });
    setLeaving((m) => new Map(m).set(id, { look, index }));
    const at = Date.now();
    const sent = act('look.take_off', { look: id });
    void sent.outcome.then((out) => {
      if (out.kind === 'done') {
        setTimeout(() => drop(id), Math.max(0, collapseMs() - (Date.now() - at)));
        return;
      }
      drop(id);
      const words = out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : out.text) : out.kind === 'unconfirmed' ? WORDS.takeOffUnconfirmed : RESTARTED_PENDING;
      setErrors((m) => new Map(m).set(id, words));
    });
  };
  return { leaving, errors, takeOff };
}

export function Tonight() {
  const undo = useUndo();
  const house = useTopic('house');
  const library = useTopic('looks');
  const link = useLink();
  const site = useSite();
  const now = useNow();
  const stale = link.kind === 'lost';
  const looks = house?.looks ?? null;
  const places = site?.places ?? null;
  const where = (l: HouseLook) => placeLine(l.place, { places });
  const { leaving, errors, takeOff } = useTakeOff(looks);

  let body;
  if (!house) {
    body = <Shape kind="tonight" picture={<></>} />;
  } else if (!looks || looks.length === 0) {
    body = (
      <div className={cx(styles.empty)}>
        <h2 className={cx(text.d2, styles.darkTitle)}>{WORDS.houseDark}</h2>
        <p className={cx(text.b, styles.darkLine)}>{WORDS.nothingOn}</p>
      </div>
    );
  } else {
    const { full, folded } = fold(withLeaving(looks, leaving));
    const acts: Acts = { takeOff, errors };
    const one = (l: HouseLook, line: boolean) => {
      const props = { look: l, of: thumbFor(l, library?.looks), place: where(l), now, stale, acts, leaving: leaving.has(l.id) };
      const k = cardForm(l).kind;
      return line || k === 'unwired' || k === 'hidden' ? <LookLine {...props} /> : <LookCard {...props} />;
    };
    body = (
      <section className={cx(styles.stack)} aria-labelledby="tonight-on">
        <div className={cx(styles.between)}>
          <h2 id="tonight-on" className={cx(text.cap, styles.cap)}>
            {onTheHouse(looks.length)}
          </h2>
          <DimmersButton />
        </div>
        <ol className={cx(styles.cards)} aria-label={WORDS.topFirst}>
          {full.map((l, i) => (
            <li key={l.id} data-look={l.id}>
              {i > 0 && <Over />}
              {one(l, false)}
            </li>
          ))}
          {folded.map((l, i) => (
            <li key={l.id} data-look={l.id}>
              {i === 0 && <Over more={folded.length} />}
              {one(l, true)}
            </li>
          ))}
        </ol>
      </section>
    );
  }

  return (
    <div className={cx(styles.screen)}>
      <header className={cx(styles.head)}>
        <Heading className={text.d1}>{WORDS.tonight}</Heading>
        <span className={cx(styles.headEnd)}>
          {undo.text || undo.restarted ? (
            <Suspense fallback={null}>
              <UndoButton />
            </Suspense>
          ) : null}
          {/* This phone's own settings: here whether or not the Workshop's tab is shown (decision O1). */}
          <Link to={pathTo('device')} className={cx(styles.device)} aria-label={WORDS.thisPhone}>
            <Icon name="screens" size={22} />
          </Link>
        </span>
      </header>
      <HouseStage
        shell="phone"
        onPick={(e) => {
          if (e.hold) {
            navigate(pathTo('light', { pixel: String(e.pixel) }));
            return;
          }
          // The ladder's rule loads with the place's screen, which this opens.
          if (!site) return;
          void import('./place.ts').then(({ tapped }) => {
            const t = tapped(site.strips ?? [], e.strip, { strip: null, place: null });
            if (t) navigate(pathTo('place', { place: t.place }, { strip: t.strip }));
          });
        }}
        end={
          <Button tone="quiet" size="sm" icon="places" onPress={() => navigate(pathTo('house-places'))}>
            {WORDS.places}
          </Button>
        }
      />
      {body}
      {house && <Favorites looks={library?.looks} onHouse={(looks?.length ?? 0) > 0} />}
    </div>
  );
}
