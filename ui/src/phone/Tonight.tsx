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

import type { UndoButtonProps } from '../app/UndoButton.tsx';
import { createContext, Suspense, useContext, useEffect, useRef, useState, type PointerEvent, type ReactNode, useLayoutEffect } from 'react';
import { later } from '../app/later.ts';
import { lookRef } from '../app/lookRef.ts';
import { useLink } from '../api/connection.ts';
import { pressAct } from '../api/client.ts';
import { useUndoRow } from '../app/undoRow.ts';
import { createSender, under, type Sender } from '../api/sender.ts';
import type { Outcome } from '../api/commands.ts';
import type { HouseLook, LibraryLook } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { LazyHouse as HouseStage } from './LazyHouse.tsx';
import { KeyMark } from '../app/KeyMark.tsx';
import { Link } from '../app/Link.tsx';
import { navigate } from '../app/router.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape, Waiting } from '../app/Shape.tsx';
import { LookRibbon, LookThumb } from '../app/Thumb.tsx';
import { placeLine } from '../app/placeLine.ts';
import { Button } from '../kit/Button.tsx';
import { Notice } from '../kit/Notes.tsx';
import { Card } from '../kit/Card.tsx';
import { collapseMs } from '../styles/motion.ts';
import { Guarded, useGated } from '../kit/control.tsx';
import { useSetting } from '../kit/useSetting.ts';
import { Subject } from '../kit/subject.ts';
import { IconButton } from '../kit/IconButton.tsx';
import { Icon } from '../kit/Icon.tsx';
import type { ThumbOf } from '../api/thumbs.ts';
import { pathTo } from '../app/routes.ts';
import { storedTryFirst } from '../app/deviceStore.ts';
import { forgetHidden, undoHideTools, useJustHid } from '../app/device.ts';
import { clock, WORDS } from '../words.ts';
import { onServerClock, serverNow } from '../api/serverClock.ts';
import { endWords, phoneZone } from '../app/wallEnd.ts';
import { useSite } from '../app/useSite.ts';
import { FULL, cardForm, houseDark, pictureSays, spansMeet, favoritesRow, onTheHouse, onTheHouseShort, percent, stack, timeLeft } from '../app/tonight.ts';
import { swipeAdapter, type SwipeView } from './swipe.ts';
import { CardMenu, CardStrip } from './CardControls.tsx';
import { tapped } from './place.ts';
import { useFitStage } from './useFitStage.ts';
import { useHeld } from '../app/pressHold.ts';
import { houseKinds, kindStrips } from '../app/keyKinds.ts';
import { usePinnedHeight } from './pinned.ts';
import { tagText } from '../app/others.ts';
import { useMark } from '../app/useOthers.ts';
import { vars } from '../styles/vars.ts';
import styles from './Tonight.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

// Undo is drawn only once there is something to undo, so it loads then: Tonight is the first load.
const UndoButton = later<UndoButtonProps>(() => import('../app/UndoButton.tsx').then((m) => m.UndoButton), () => null);

/**
 * InCard says these cards are the dashboard card's (/card, phone/DashCard.tsx):
 * everything but a look's brightness, Take off and Undo opens Glowstack
 * itself, in a window of its own, and says so with the arrow that points
 * up and out (the design's "Embedded in a home-automation dashboard").
 */
export const InCard = createContext(false);

/** outward is what a link inside the dashboard card adds: it opens Glowstack in its own window. */
export const outward = { target: '_blank', rel: 'noopener' } as const;

/** useNow is the server's time of day (api/serverClock.ts), again every 15 s and when the estimate moves: enough for "9 min left". */
export function useNow(): number {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 15_000);
    const off = onServerClock(() => setNow(serverNow()));
    return () => {
      clearInterval(t);
      off();
    };
  }, []);
  return now;
}

/** thumbFor is the picture of a look on the house: its saved look's thumbnail when it has one. */
export function thumbFor(l: Pick<HouseLook, 'look'>, library: readonly LibraryLook[] | null | undefined): ThumbOf | null {
  const saved = l.look ? library?.find((x) => x.id === l.look) : undefined;
  if (saved) return { url: saved.thumb };
  return l.look ? { look: l.look } : null;
}

/** What a card needs from Tonight to act on its look. */
export interface Acts {
  takeOff: (id: string) => void;
  /** Taking it off was refused or not confirmed: the words, at the card. */
  errors: ReadonlyMap<string, string>;
}

/**
 * Swipeable is a card (or a line) a swipe to the left takes off, as the
 * kit's controls are gestures (F6.11, F6.12; WP4 review 1, M1 and M2; the
 * rule is swipe.ts's):
 *
 * - One touch is one thing, decided once. A touch that starts on a part
 *   that owns its own touches (the card's brightness strip, its buttons
 *   and links: `[data-own-touch]`) is never a swipe; one that starts on
 *   the rest of the card is a swipe only once it has gone left, and is
 *   given up for good as soon as it goes up or down (a scroll).
 * - The touch is a press (kit/press.ts, decision 29), claimed with the
 *   card's permit (useGated, placed on the Guarded around the card): a
 *   touch that starts while the link is not live is not claimed, and
 *   losing the link ends a press under way; lifting the finger after the
 *   link is back takes nothing off. The controls inside claim their own
 *   touches first, and keep their own gates and clicks (data-stays-live).
 */
function Swipeable({ name, onAway, pulse, children }: { name: string; onAway: () => void; pulse: boolean; children: ReactNode }) {
  const [dx, setDx] = useState(0);
  const { report, claim, guard } = useGated({ changesLights: true });
  const takeOff = report('away', onAway);
  // The swipe's setting, release-only (decision 27): it sends nothing until the finger lifts, and then its
  // one value takes the look off only when away. The touch is a press (press.ts, decision 29), the card's
  // from its pointerdown, before it has become a swipe: every other ending (a system cancel, the window
  // blurred, the link lost or the card inert, the card gone) ends it and its setting at once, and a later
  // move or lift of that touch reaches nothing. The strip and the controls inside claim their own touches
  // first; the card claims what is left.
  const swipe = useSetting<boolean>(false, {
    things: [], // a gesture's own: nothing is ever completed here
    release: true,
    send: (gone, phase) => {
      // The swipe's end is a completed press of Take off, as the menu's is: sent with no Lease (api/sender.ts), so the
      // take-off sender, whose key this gesture never claimed, takes it (review 7, M1: a gesture's value goes only
      // from the Lease that claimed its key).
      if (phase === true && gone) under(null, () => takeOff());
    },
  });
  return (
    <Guarded guard={guard}>
      <div
        className={cx(styles.swipe)}
        data-swiping={dx < 0 || undefined}
        data-pulse={pulse || undefined}
        onPointerDown={(e: PointerEvent<HTMLElement>) => {
          const el = e.currentTarget;
          const owned = !!(e.target as Element).closest('[data-own-touch], button, a, input, [role="button"], [role="slider"]');
          claim(e, {
            adapter: swipeAdapter,
            ctx: { owned, width: () => el.getBoundingClientRect().width },
            settings: [swipe],
            view: (v) => setDx((v as SwipeView).dx),
            ended: () => setDx(0),
          });
        }}
      >
        {dx < 0 && (
          <span className={cx(text.m, styles.swipeOff)} aria-hidden="true">
            Take off {name}
          </span>
        )}
        <div className={cx(styles.swipeBody)} style={vars({ '--dx': `${dx}px` })}>
          {children}
        </div>
      </div>
    </Guarded>
  );
}

export function LookCard({ look, of, place, now, stale, acts, leaving, keep = false }: { look: HouseLook; of: ThumbOf | null; place: string; now: number; stale: boolean; acts: Acts; leaving: boolean; /** The newest card: what the fit keeps whole (FX1c, M4). */ keep?: boolean }) {
  // An end past the next hours is said on the house's clock (app/wallEnd.ts), never the phone's.
  const left = timeLeft(look.until, now, (ms) => (look.ends ? endWords(look.ends, phoneZone(), now) : clock(ms)));
  const form = cardForm(look);
  const mark = useMark('look', look.id);
  const inCard = useContext(InCard);
  const takeOff = () => acts.takeOff(look.id);
  const error = acts.errors.get(look.id);
  return (
    <Swipeable name={look.name} onAway={takeOff} pulse={mark.pulse}>
      {/* With the amber line in place of its place, the card's own name still says where it is. */}
      <Card className={cx(styles.card)} pulse={mark.pulse} leaving={leaving} label={form.kind === 'amber' ? `${look.name} on ${place}` : undefined}>
        {/* The newest card's name and its top row of controls, kept whole on the first screen at any size; its strip
            too where the screen is 360 px wide or more (FX1c, M4: data-fit-keep, useFitStage). */}
        <div className={cx(styles.top)} data-fit-keep={keep || undefined}>
          <p className={cx(styles.title)}>
            <span className={cx(text.h, styles.name)}>{look.name}</span>{' '}
            {form.kind !== 'amber' && <span className={cx(text.b, styles.on)}>on {place}</span>}
            {left && (
              <>
                {' '}
                <span className={cx(text.b, styles.left)}>{left}</span>
              </>
            )}
            {look.see_through.mode !== 'off' && (
              <>
                {' '}
                <span className={cx(text.m, styles.left, styles.seeThrough)}>See-through</span>
              </>
            )}
          </p>
          <span className={cx(styles.own)} data-own-touch data-stays-live>
            <CardMenu look={look} of={of} onTakeOff={takeOff} inCard={inCard} />
            <ToAdjust look={look} />
          </span>
        </div>
        {mark.tag && (
          <p className={cx(styles.tagLine)}>
            <span className={cx(text.b, styles.left)}>{tagText({ label: mark.tag })}</span>
          </p>
        )}
        {form.kind === 'amber' && (
          <Link to={pathTo('why-look', { look: look.id })} className={cx(text.b, styles.amber)} data-stays-live {...(inCard ? outward : {})}>
            <Icon name="alert" size={18} />
            {WORDS.notShowing(form.text)}
          </Link>
        )}
        {/* The strip owns every touch that starts on it: a brightness drag is never a swipe. */}
        <div className={cx(styles.own)} data-own-touch data-stays-live data-fit-keep={keep ? 'wide' : undefined}>
          <CardStrip look={look} of={of} quiet={Boolean(error)} />
        </div>
        {error && <TakeOffFailed error={error} onRetry={takeOff} />}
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

const SAY_TRY_AGAIN = 'Try again';

/** A failed take-off's line, with Try again beside it, as a failed Put on has (FX1b, P42). */
function TakeOffFailed({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className={cx(styles.failed)}>
      <p className={cx(text.m, styles.error)} role="alert">
        {error}
      </p>
      <Button tone="quiet" size="sm" changesLights onPress={onRetry}>
        {SAY_TRY_AGAIN}
      </Button>
    </div>
  );
}

/** A look in one line: folded under "on top of N more", or one that cannot show (not wired yet, hidden under newer looks). */
export function LookLine({ look, of, place, now, stale, acts, leaving, keep = false }: { look: HouseLook; of: ThumbOf | null; place: string; now: number; stale: boolean; acts: Acts; leaving: boolean; /** The newest look: what the fit keeps whole (FX1c, M4). */ keep?: boolean }) {
  // An end past the next hours is said on the house's clock (app/wallEnd.ts), never the phone's.
  const left = timeLeft(look.until, now, (ms) => (look.ends ? endWords(look.ends, phoneZone(), now) : clock(ms)));
  const form = cardForm(look);
  const mark = useMark('look', look.id);
  const inCard = useContext(InCard);
  const takeOff = () => acts.takeOff(look.id);
  const error = acts.errors.get(look.id);
  return (
    <Swipeable name={look.name} onAway={takeOff} pulse={mark.pulse}>
      <div className={cx(styles.line, form.kind === 'unwired' && styles.unwired, mark.pulse && styles.linePulse, leaving && styles.lineLeaving)} data-fit-keep={keep || undefined}>
        <LookRibbon of={of} width={28} height={20} round={false} off={stale || form.kind === 'unwired'} />
        <p className={cx(text.b, styles.lineWords)}>
          <span className={cx(styles.lineName)}>{look.name}</span> on {place}
        </p>
        {form.kind === 'unwired' || form.kind === 'amber' ? (
          <Link to={pathTo('why-look', { look: look.id })} className={cx(text.b, styles.lineAct)} aria-label={WORDS.whyDark(look.name)} data-stays-live {...(inCard ? outward : {})}>
            {WORDS.why}
          </Link>
        ) : form.kind === 'hidden' ? null : (
          <span className={cx(text.b, styles.linePct)} role="img" aria-label={`Brightness ${percent(look.brightness)}`}>
            {percent(look.brightness)}
          </span>
        )}
        {/* Take off is in "…" on every card, covered or showing (FX1, D25). */}
        <span className={cx(styles.own)} data-own-touch data-stays-live>
          <CardMenu look={look} of={of} onTakeOff={takeOff} inCard={inCard} />
          <ToAdjust look={look} />
        </span>
        {/* Its state on a full-width row under its name, never squeezed beside its buttons (FX1, D10). */}
        {(form.kind !== 'card' || left || mark.tag) && (
          <p className={cx(text.b, styles.lineState)} data-line-state>
            {/* A line that carries state: the ordinary small body size, not the smallest (FX1c, PT23). */}
            {[form.kind === 'unwired' ? WORDS.notWiredYet : form.kind === 'hidden' ? capital(form.text) : null, left].filter(Boolean).join(' · ')}
            {form.kind === 'amber' && <span className={cx(styles.amberWords)}>{WORDS.notShowing(form.text)}</span>}
            {mark.tag && (
              <>
                {' '}
                <span className={cx(text.b, styles.left)}>{tagText({ label: mark.tag })}</span>
              </>
            )}
          </p>
        )}
      </div>
      {error && <TakeOffFailed error={error} onRetry={takeOff} />}
    </Swipeable>
  );
}

/** Over is the words between two cards: the stack's order, said in place (stack). */
export function Over({ words }: { words: string }) {
  return <p className={cx(text.m, styles.over)}>{words}</p>;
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
        <Button tone="pill" size="sm" icon="dimmer" trail="right" warn={anyOff} onPress={() => navigate(pathTo('dimmers'))}>
          {WORDS.dimmersPill(percent(house))}
        </Button>
      </span>
      {/* Who changed the whole house, for a minute; it waits while a thumb is down (useMark), so nothing moves under it. */}
      {mark.tag && <span className={cx(text.m, styles.left)}>{tagText({ label: mark.tag })}</span>}
    </span>
  );
}

/**
 * The stack's caption and Dimmers on one line, as the design draws them (FX1c, M4): the caption's whole words while
 * they fit beside the pill, measured on a copy nobody sees, else its short form ("5 looks"); they wrap only where even
 * that does not fit.
 */
function StackHead({ n }: { n: number }) {
  const line = useRef<HTMLDivElement>(null);
  const long = useRef<HTMLSpanElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const el = line.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
      const room = el.clientWidth - pad;
      const need = (long.current?.getBoundingClientRect().width ?? 0) + gap + (pill.current?.getBoundingClientRect().width ?? 0);
      setShort(need > room + 0.5);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    if (long.current) watch.observe(long.current);
    if (pill.current) watch.observe(pill.current);
    return () => watch.disconnect();
  }, [n]);
  return (
    <div ref={line} className={cx(styles.between)}>
      <h2 id="tonight-on" className={cx(text.cap, styles.cap)} aria-label={onTheHouse(n)}>
        {short ? onTheHouseShort(n) : onTheHouse(n)}
      </h2>
      <span ref={long} className={cx(text.cap, styles.measure)} aria-hidden="true">
        {onTheHouse(n)}
      </span>
      <div ref={pill} className={cx(styles.pillSlot)}>
        <DimmersButton />
      </div>
    </div>
  );
}

function Favorites({ looks, onHouse }: { looks: readonly LibraryLook[] | null | undefined; onHouse: boolean }) {
  const row = favoritesRow(looks);
  // Pinned above the tab bar: its height is what the screen's dock for a failure stands on (pinned.ts).
  const favsRef = useRef<HTMLElement>(null);
  usePinnedHeight(favsRef, '--pinned-h');
  const tryOn = (l: LibraryLook) => pathTo('try', {}, lookRef(l));
  if (!onHouse) {
    // Nothing on: the favorites large, then every look.
    return (
      <section className={cx(styles.dark)} aria-labelledby="tonight-favs">
        {/* The way to every look heads the row, so it is on the first screen whatever stands above it (FX1b, P9). */}
        <div className={cx(styles.between)}>
          <h2 id="tonight-favs" className={cx(text.cap, styles.cap)}>
            {row.title}
          </h2>
          <Link to={pathTo('looks')} className={cx(text.b, styles.seeAllHead)} data-see-all>
            <Icon name="looks" size={18} />
            {WORDS.seeAllLooks}
          </Link>
        </div>
        {/* Every favorite in one row that scrolls sideways and fades at its right edge (the design's row; FX1b, P9, P22). */}
        <ul className={cx(styles.tiles)} data-tiles>
          {row.looks.map((l) => (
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
    <section ref={favsRef} className={cx(styles.favs)} aria-label={row.title} data-favs>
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
/**
 * pressedByKeys says whether the press being handled came from the keyboard (or a screen reader's keyboard mode): the
 * control it is on is focused and :focus-visible, which a pointer's press leaves false. Read once, when a take-off is
 * pressed, from the browser's own focus modality: no listener of the page's own on any pointer (decision 29).
 */
function pressedByKeys(doc: Document = document): boolean {
  const at = doc.activeElement;
  return at instanceof HTMLElement && at !== doc.body && at.matches(':focus-visible');
}

/**
 * keepFocus keeps the keyboard on the screen when a look's card it was on goes (WP21): left inside the card, or fallen
 * to the page when the last card's list gave way to "The house is dark", a screen reader would start again from the top
 * and say nothing of what changed. It goes where the desk's stack sends it, the next look's card (else the one before),
 * and with no other card to the Undo button, whose name says what was taken off. Only for a take-off pressed from the
 * keyboard (keys): a pointer's focus is left where it is.
 */
export function keepFocus(id: string, keys: boolean, doc: Document = document) {
  if (!keys) return;
  const card = doc.querySelector(`[data-look="${CSS.escape(id)}"]`);
  const at = doc.activeElement;
  if (!(at === null || at === doc.body || card?.contains(at))) return;
  const first = (el: Element | null | undefined) => el?.querySelector<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), [tabindex="0"]') ?? null;
  const undo = () => doc.querySelector<HTMLElement>('[data-undo] button:not([disabled])');
  const to = first(card?.nextElementSibling) ?? first(card?.previousElementSibling) ?? undo();
  if (to) {
    to.focus();
    return;
  }
  // The last card: its list has given way to "The house is dark" and Undo comes with the next state. Focus waits for it,
  // and stops waiting when the keyboard is put anywhere first.
  const view = doc.defaultView;
  if (!view) return;
  const wait = new view.MutationObserver(() => {
    const u = undo();
    if (!u) return;
    stop();
    if (doc.activeElement === null || doc.activeElement === doc.body) u.focus();
  });
  const stop = () => {
    wait.disconnect();
    doc.removeEventListener('focusin', stop, true);
  };
  wait.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  doc.addEventListener('focusin', stop, true);
}

export function useTakeOff(looks: readonly HouseLook[] | null) {
  const [leaving, setLeaving] = useState<ReadonlyMap<string, Leaving>>(new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  // A take-off's failure line goes when the look next changes, by anyone: it is said until a change is done (FX1, D40).
  const seenAt = useRef(new Map<string, string>());
  useEffect(() => {
    for (const l of looks ?? []) {
      const at = `${l.changed_at ?? ''}|${l.brightness}`;
      const was = seenAt.current.get(l.id);
      seenAt.current.set(l.id, at);
      if (was !== undefined && was !== at)
        setErrors((m) => {
          if (!m.has(l.id)) return m;
          const n = new Map(m);
          n.delete(l.id);
          return n;
        });
    }
  }, [looks]);
  const looksRef = useRef(looks);
  useLayoutEffect(() => {
    looksRef.current = looks;
  });
  const drop = (id: string, keys = false) => {
    keepFocus(id, keys);
    setLeaving((m) => {
      const n = new Map(m);
      n.delete(id);
      return n;
    });
  };
  // Each look's take-off goes through the one sender (decision 27), in a queue of its own (its key is
  // the look's id): the swipe's, at the end of its gesture, and the menu's or the line's button, a
  // completed press, alike. Its answer is settled as act's is.
  const started = useRef(new Map<string, number>());
  const byKeys = useRef(new Set<string>());
  const settle = (id: string, out: Outcome) => {
    const at = started.current.get(id) ?? Date.now();
    started.current.delete(id);
    if (out.kind === 'done') {
      const keys = byKeys.current.has(id);
      byKeys.current.delete(id);
      setTimeout(() => drop(id, keys), Math.max(0, collapseMs() - (Date.now() - at)));
      return;
    }
    byKeys.current.delete(id);
    drop(id);
    const words = out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : out.text) : out.kind === 'unconfirmed' ? WORDS.takeOffUnconfirmed : RESTARTED_PENDING;
    setErrors((m) => new Map(m).set(id, words));
  };
  const sender = useRef<Sender | null>(null);
  sender.current ??= createSender((v, id) => pressAct('look.take_off', { look: id }), { outcome: (id, _v, out) => settle(id, out) });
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
    started.current.set(id, Date.now());
    if (pressedByKeys()) byKeys.current.add(id);
    sender.current?.set({ [id]: true }, true);
  };
  return { leaving, errors, takeOff };
}

export function Tonight() {
  // The Undo row, from its first word on, kept so it can say "Undone" and offer Redo (app/undoRow.ts).
  const undoSeen = useUndoRow();
  // The row's code, once it has come (a lazy part): the row arrives then, and, like every arrival that changes a
  // height, waits for the lift while a pointer is down (FX1c, review 2, R2-M2; app/pressHold.ts).
  const [undoReady, setUndoReady] = useState(false);
  useEffect(() => {
    if (!undoSeen || undoReady) return;
    let live = true;
    const load = async () => {
      try {
        await import('../app/UndoButton.tsx');
      } finally {
        // Come, or failed (its own fallback is drawn in the row's place).
        if (live) setUndoReady(true);
      }
    };
    void load().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [undoSeen, undoReady]);
  const undoRow = useHeld(undoSeen && undoReady);
  // Owner tools hidden from the Workshop a moment ago: said for this visit to Tonight (app/device.ts).
  const justHid = useJustHid();
  useEffect(() => () => forgetHidden(), []);
  const undoHide = (
    <Button tone="quiet" size="sm" icon="undo" onPress={undoHideTools}>
      {WORDS.undo}
    </Button>
  );
  const house = useTopic('house');
  const library = useTopic('looks');
  const link = useLink();
  const site = useSite();
  const now = useNow();
  const stale = link.kind === 'lost';
  // The looks as they were when a press began, until the lift (R2-M2): which are on, in what order, where and in
  // which form (a card or a line) is structure; each one's values (its brightness, its time) stay live.
  const liveLooks = house?.looks ?? null;
  const heldLooks = useHeld(liveLooks);
  const looks =
    heldLooks === liveLooks
      ? liveLooks
      : (heldLooks?.map((h) => {
          const l = liveLooks?.find((x) => x.id === h.id);
          return l ? { ...l, place: h.place, showing: h.showing, not_showing: h.not_showing, cant_light: h.cant_light, hidden_by: h.hidden_by } : h;
        }) ?? null);
  const places = site?.places ?? null;
  const where = (l: HouseLook) => placeLine(l.place, { places });
  const { leaving, errors, takeOff } = useTakeOff(looks);
  const stripStates = useTopic('strips');
  // The one line under the house speaks for all that is on (FX1c, PT13), leading to the light path of the whole house.
  const dark = useHeld(houseDark(looks, site?.strips, stripStates?.strips, site?.places?.find((p) => p.everything)?.id));
  // The newest two cards whole above the favorites, pinned above the tab bar (FX1c, PT8): the second card (or the only
  // one) is what must end above them.
  // The cards as drawn (those still collapsing too), in order; the fit's question is the newest of them, up to its end
  // (data-fit-end), so the fit runs when those change, never for a card's words alone (T-house: the card under the
  // newest growing a line when the server says why it is not showing moved the picture under the thumb), nor for an
  // older card below the end taken off (T-frame: scrolled, nothing moves under the thumb for a change below the end).
  const cards = looks ? stack(withLeaving(looks, leaving), (a, b) => spansMeet(a.place.spans, b.place.spans)) : [];
  const drawn = cards.slice(0, FULL).map((c) => c.look.id).join(' ');
  const { ref: screenRef, height: stageHeight } = useFitStage('[data-fit-end]', undefined, '[data-favs]', { set: drawn });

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
    const acts: Acts = { takeOff, errors };
    const one = (l: HouseLook, line: boolean, keep: boolean) => {
      const props = { look: l, of: thumbFor(l, library?.looks), place: where(l), now, stale, acts, leaving: leaving.has(l.id), keep };
      const k = cardForm(l).kind;
      return line || k === 'unwired' || k === 'hidden' ? <LookLine {...props} /> : <LookCard {...props} />;
    };
    body = (
      <section className={cx(styles.stack)} aria-labelledby="tonight-on">
        <StackHead n={looks.length} />
        <ol className={cx(styles.cards)} aria-label={WORDS.topFirst}>
          {cards.map(({ look: l, kind, over }, i, all) => (
            <li key={l.id} data-look={l.id} data-fit-end={i === Math.min(FULL, all.length) - 1 || undefined}>
              {over && <Over words={over} />}
              {/* The card's look is its subject (decision 31): its strip, its swipe and its controls send to it. */}
              <Subject kind="look" id={l.id}>
                {one(l, kind === 'line', i === 0)}
              </Subject>
            </li>
          ))}
        </ol>
      </section>
    );
  }

  return (
    <div className={cx(styles.screen)} ref={screenRef} data-undo-ready={undoReady || undefined}>
      <header className={cx(styles.head)}>
        <Heading className={text.d1}>{WORDS.tonight}</Heading>
        <span className={cx(styles.headEnd)}>
          {/* This phone's own settings: here whether or not the Workshop's tab is shown (decision O1). Here, at the top
              of Tonight: WORDS.thisPhoneWhere says so wherever a sentence names its place (FX1b, WS47). */}
          <Link to={pathTo('device')} className={cx(text.b, styles.device)}>
            <Icon name="screens" size={22} />
            {/* Its name in words, as every header control has (FX1, D35); at 320 px wide its icon alone, its name still
                spoken, so "Tonight" is whole beside it (FX1c, M4). */}
            <span className={cx(styles.deviceWords)}>{WORDS.thisPhone}</span>
          </Link>
        </span>
      </header>
      {/* Undo's own row, directly under the title, above everything else (FX1c, PT34), there only while it has something to say (FX1b, P23): loaded once there is
          something to undo, then kept, to say "Undone: …" (D14) and the server's Redo after it (decision 33). */}
      {undoRow ? (
        <Suspense fallback={<Waiting />}>
          <UndoButton layout="row" />
        </Suspense>
      ) : null}
      {justHid && (
        // Owner tools just hidden here (FX1b, WS48): what happened, where to bring them back, and an Undo.
        <div className={cx(styles.toolsHidden)}>
          <Notice tone="cool" icon="eye" live>
            {WORDS.toolsHidden(WORDS.thisPhoneWhere)}
          </Notice>
          {undoHide}
        </div>
      )}
      <HouseStage
        shell="phone"
        stageHeight={stageHeight}
        // The house's kinds of mark, the commonest first, on one line (FX1c, M4).
        keyKinds={site ? houseKinds(kindStrips(site.strips ?? [], stripStates?.strips)) : undefined}
        label={house ? pictureSays(looks?.map((l) => ({ name: l.name, where: where(l) })), dark?.says) : undefined}
        onPick={(e) => {
          if (e.hold) {
            navigate(pathTo('light', { pixel: String(e.pixel) }));
            return;
          }
          if (!site) return;
          const t = tapped(site.strips ?? [], e.strip, { strip: null, place: null });
          if (t) navigate(pathTo('place', { place: t.place }, { strip: t.strip }));
        }}
        // With no picture, a row of the places listed in its stead opens that place, as a tap on it would (HS review 1, S1).
        place={{ to: (id) => pathTo('place', { place: id }) }}
        end={
          <Button tone="quiet" size="sm" icon="places" onPress={() => navigate(pathTo('house-places'))}>
            {WORDS.places}
          </Button>
        }
      />
      {/* What is on, part of which cannot show: said once, under the house, for the whole house, leading to its light path (FX1, D27; FX1c, PT13). */}
      {dark && (
        <Link to={pathTo('why-place', { place: dark.to })} className={cx(text.b, styles.partDark)} data-part-dark>
          <KeyMark entry={dark.mark} />
          <span>
            {dark.says} <span className={cx(styles.partDarkWhy)}>{WORDS.why}</span>
          </span>
        </Link>
      )}
      {body}
      {house && <Favorites looks={library?.looks} onHouse={(looks?.length ?? 0) > 0} />}
    </div>
  );
}

/** capital starts words with a capital letter, as a line of their own does. */
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
