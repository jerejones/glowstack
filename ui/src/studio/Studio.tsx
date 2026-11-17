// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio (d-studio, d-studio-1024, d-travel): at a desk the on-screen
// house is the only feedback, so it gets the room. One column on the left
// (FX10): Looks, or, while a look is being tried on or a row is chosen, its
// settings in Looks' place; the house and the stack along the bottom to its
// right, keeping their boxes whatever it holds.
//
// The same house, the same looks and the same commands as the phone, laid
// out for a pointer and a keyboard: a try-on is this screen's own until
// Put on (app/putting.ts), Ctrl Z takes back this screen's newest step
// and the top bar's line says so (StepLine.tsx), and an edit to a look that is on is tried on
// first (useTryEdit.ts). Keys go through one dispatcher (useKeys.ts) and
// one table (keys.ts).
//
// What it decides here (WP8):
//   - A pointer that starts a try-on (a click on a look, a look dropped
//     on the house) puts the keyboard on Put on, so "click it, Enter"
//     presses that button; holding Space there presses it too (rule 2),
//     so the hold chip shows no Space cap then (rule 4).
//   - The panel's look: the chosen row's (/look/{id}), its edit if one is
//     waiting; otherwise the newest look being tried on.

import { cameFrom, NEW_SHOW, showPath } from '../show/route.ts';
import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type RefObject, useLayoutEffect } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { discardTryOn, runCommand, startTryOn, takeOff } from './actions.ts';
import { lookRef } from '../app/lookRef.ts';
import { actOf, barModel, buttonWords, darkFor, namesOf, onTop, placeShows, sendOf, whyOf, type Item } from './bar.ts';
import { BarSlot } from './barSlot.ts';
import { BarField, BarPanel, closeBar, focusBar, setBarCloser } from './CommandBar.tsx';
import { barGate, desired, finishes } from './barTry.ts';
import { useBarTry } from './useBarTry.ts';
import { directionOf, step, wider } from './walk.ts';
import { useUndo } from '../api/client.ts';
import { overLine } from '../app/tryon.ts';
import { changing } from './tryEdit.ts';
import { useMine } from '../api/mine.ts';
import type { LibraryLook, TryOn } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { pressRedo, pressUndo } from './StepLine.tsx';
import { clearEdits, useEdits } from '../app/edits.ts';
import { HouseStage, type StageAPI } from '../app/HouseStage.tsx';
import { useLights } from '../app/LightsGate.tsx';
import { addTryOn, leave, lockedFor, useLock } from '../app/lock.ts';
import { forget, putOn, refusedText, usePutting, useShownTryOn } from '../app/putting.ts';
import { closeTo, hrefFor, navigate } from '../app/router.ts';
import { pathTo, type Match } from '../app/routes.ts';
import { Link } from '../app/Link.tsx';
import { serverNow } from '../api/serverClock.ts';
import { Heading, useTitle } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { useSeed } from '../app/useSeed.ts';
import { SeedQuestion } from '../app/SeedQuestion.tsx';
import { useSite } from '../app/useSite.ts';
import { HoldChip } from '../kit/HoldChip.tsx';
import { Notice } from '../kit/Notes.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { setDevice, useDevice } from '../app/device.ts';
import { collapseMs } from '../styles/motion.ts';
import { holdHint, putOnReady } from './keys.ts';
import { litCount, litWords, placeDark } from './lit.ts';
import { LOOK_DRAG, LooksPanel } from './LooksPanel.tsx';
import { Panel } from './Panel.tsx';
import { Stack } from './Stack.tsx';
import { columnOfStrip, model as stackModel, placeFor } from './stack.ts';
import { studio, useStudio } from './state.ts';
import { baseOf, pathOfSub, sameSub, subOf } from './subRoute.ts';
import { passOn, useKeys } from './useKeys.ts';
import { panelSubject, type Subject as PanelSubject } from './useTryEdit.ts';
import type { Outcome } from '../api/commands.ts';
import { Subject } from '../kit/subject.ts';
import { lightsOf, lookupOf, meets, setOf, whereOf } from './placeSet.ts';
import { choiceOf, click, forOf, miss, one, onlyOf, says, spansOf, toggle as toggleChoice, widen as widenChoice, type Choice } from './choice.ts';
import type { PlaceSet } from './placeSet.ts';
import { nameOf } from '../app/placeAddress.ts';
import { aroundOf, barOf, columnsIn, placeStep, rowMenu } from './row.ts';
import { placeLine as lineOf } from '../app/placeLine.ts';
import { DimmersPopover } from './DimmersPopover.tsx';
import { WhyPanel } from './WhyPanel.tsx';
import { useClaim } from '../app/claim.ts';
import { whyHeading } from '../app/why.ts';
import { outlineOf } from '../app/WhyPath.tsx';
import type { RowWork, StackNeed } from './Stack.tsx';
import { WORDS } from './words.ts';
import { afterFootRoom, sendsInView } from './sendsSeen.ts';
import { SendsAsk } from './SendsAsk.tsx';
import { afterTakeOff } from './tookOff.ts';
import { LightCard } from './LightCard.tsx';
import { Sends } from './Sends.tsx';
import styles from './Studio.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';

const NO_PLACES: readonly string[] = [];

/**
 * useShift follows the Shift key while the studio is up, so what the pointer says follows Shift going down and up with
 * the pointer still (FX7, F). Key events only (a pointer's later events are the press owner's, decision 29), never a
 * clock; any key says again whether Shift is down, and the page hidden lets go of it.
 */
function useShift(): boolean {
  const [down, setDown] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setDown(e.type === 'keydown');
      else setDown(e.shiftKey);
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') setDown(false);
    };
    addEventListener('keydown', key, true);
    addEventListener('keyup', key, true);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      removeEventListener('keydown', key, true);
      removeEventListener('keyup', key, true);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
  return down;
}

/** The routes that choose a look's row: its settings open in the panel. */
// A look's own addresses choose its row, so they show its panel and never another look's (S6).
const ROW_ROUTES = new Set(['look', 'look-more', 'look-setting', 'look-place', 'look-time', 'eyes-up']);


/** The full arrangement (from 1280 px), where the key is laid over the picture's top right corner. */
const WIDE = '(min-width: 1280px)';
function useWide(): boolean {
  return useSyncExternalStore(
    (fn) => {
      const m = matchMedia(WIDE);
      m.addEventListener('change', fn);
      return () => m.removeEventListener('change', fn);
    },
    () => matchMedia(WIDE).matches,
  );
}

/** The left column's id: its button in the top bar says it controls it. */
const COLUMN_ID = 'studio-left-column';

/** dropGhosts takes away what a slide out carried (Ghost). */
function dropGhosts(column: HTMLElement): void {
  for (const g of column.querySelectorAll(':scope > [data-column-ghost]')) g.remove();
}

/**
 * still says whether the column's slides take no time: motion reduced, its token at 0 s (styles/motion.ts). The token,
 * not the column's own transition: a slide's first frame holds that at 0 s too (--dur-slide), and a press then is no
 * press under reduced motion (review 1, M1: read so, a second press in that frame took no start, and the stack drew a
 * column to the right of where it was).
 */
function still(): boolean {
  return collapseMs() === 0;
}

/**
 * Ghost: as its part of the column laid over the picture unmounts, a copy of the part as drawn is kept (React runs a
 * layout effect's cleanup while the removed part is still in the document); the studio's own layout effect, later in
 * the same commit, puts it in the column for the column's slide out if the column is going away (hidden, and nothing
 * open any more), taking no press, no focus and no name, and the column's transform's end takes it away (FX10, point
 * 3b). With motion reduced there is no slide and no copy.
 */
function Ghost({ kept, column }: { kept: RefObject<HTMLElement | null>; column: RefObject<HTMLDivElement | null> }) {
  const at = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const part = at.current?.parentElement ?? null;
    return () => {
      const col = column.current;
      // Only from over the picture: shown, the column stays where it is when what it holds changes.
      if (!part || !col || part.hidden || !part.isConnected || col.getAttribute('data-left-column') !== 'over' || still()) return;
      const g = part.cloneNode(true) as HTMLElement;
      for (const e of [g, ...g.querySelectorAll('*')]) {
        for (const a of [...e.attributes]) if (a.name === 'id' || a.name.startsWith('data-') || a.name.startsWith('aria-')) e.removeAttribute(a.name);
      }
      g.setAttribute('aria-hidden', 'true');
      g.inert = true;
      g.setAttribute('data-column-ghost', '');
      kept.current = g;
    };
  }, []);
  return <span ref={at} hidden />;
}

/** underColumn says whether the left column is drawn at an element's middle, the element not its own (S1). */
function underColumn(e: HTMLElement | undefined): boolean {
  if (!e || !document.querySelector('[data-left-column="over"]')) return false;
  const b = e.getBoundingClientRect();
  const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
  return !!hit?.closest('[data-left-column]') && !e.closest('[data-left-column]');
}

/** LeftToggle hides and shows the studio's left column, always in the same place in the top bar (FX10, point 3a). */
function LeftToggle({ shown, onSlide }: { shown: boolean; onSlide: () => void }) {
  return (
    <IconButton
      icon="panel"
      label={shown ? WORDS.hideLeft : WORDS.showLeft}
      expanded={shown}
      controls={COLUMN_ID}
      className={styles.leftToggle}
      onPress={() => {
        onSlide();
        setDevice({ leftPanel: !shown });
      }}
    />
  );
}

/** keyboardHome puts the keyboard on the stack when it is on nothing (S55): a row (the look's, else the top), else the names. */
function keyboardHome(look: string | null): void {
  const a = document.activeElement;
  if (a && a !== document.body) return;
  const row =
    (look ? document.querySelector<HTMLElement>(`[data-stack] [data-row="${CSS.escape(look)}"]`) : null) ??
    document.querySelector<HTMLElement>('[data-stack] [data-row-line] [data-row]');
  (row ?? document.querySelector<HTMLElement>('[data-stack-names] [data-stop][tabindex="0"]'))?.focus();
}

export default function Studio({ match, title }: { match: Match; title: string }) {
  const mine = useMine();
  const house = useTopic('house');
  const library = useTopic('looks');
  const strips = useTopic('strips');
  const site = useSite();
  const lights = useLights();
  const put = usePutting();
  const edits = useEdits();
  const lock = useLock();
  const st = useStudio();
  const shown = useShownTryOn() ?? null;
  const seed = useSeed(match.route.name === 'try' ? match.query : {});
  const [hot, setHot] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [stackNeed, setStackNeed] = useState<StackNeed | null>(null);
  // What the command bar's panel needs while it is open (FX2d, R2-S2): the band is that, and no taller.
  const [barNeed, setBarNeed] = useState<number | null>(null);
  // The strip under the pointer on the picture: the place a click there chooses, its name, and where to say it (SB30).
  const houseArea = useRef<HTMLDivElement>(null);
  // Where the key laid over the picture's top (from 1280 px) ends, for what a try-on says under it at the left
  // (Studio.module.css, .tryOver): set on the house's box, kept as the key's line changes size.
  useLayoutEffect(() => {
    const area = houseArea.current;
    const line = area?.querySelector<HTMLElement>('[data-house-keyline]');
    if (!area || !line || typeof ResizeObserver === 'undefined') return;
    const say = () => {
      const over = getComputedStyle(line).position === 'absolute';
      area.style.setProperty('--key-over', over ? `${Math.ceil(line.getBoundingClientRect().bottom - area.getBoundingClientRect().top)}px` : '0px');
    };
    say();
    const o = new ResizeObserver(say);
    o.observe(line);
    o.observe(area);
    return () => o.disconnect();
  }, [house === undefined, site === null]);
  // The strip under the pointer and where its middle is drawn; what a click there would do is made from it and the choice
  // at each render (pointSays), so it follows Shift going down and up with the pointer still (FX7, F).
  const [pointing, setPointing] = useState<{ strip: number; x: number | null; y: number | null } | null>(null);
  const shiftDown = useShift();
  // Which hand moved last over the picture (review 1, M2): a key that walks to a strip, or the pointer moving. The
  // newest leads: its strip is the one marked, and the pointer's words show only while the pointer leads.
  const [walkLeads, setWalkLeads] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  // The strips the last frame of the house showed lit (S1's place line); none while a try-on is drawn instead.
  const [litIds, setLitIds] = useState<ReadonlySet<string> | null>(null);
  // The server's time, for what is left of a look's time (S14): ten seconds old at most, so it never says more than asked.
  const [now, setNow] = useState(() => serverNow());
  const dimmers = useTopic('dimmers');
  const undo = useUndo();
  const slot = useContext(BarSlot);
  const [barBusy, setBarBusy] = useState(false);
  const [barError, setBarError] = useState<string | null>(null);
  // Enter pressed on a tie, counted, so the bar says again what to press (S17).
  const [tieNudge, setTieNudge] = useState(0);
  const stage = useRef<StageAPI | null>(null);
  // The house's overlay and what the picture can be asked, for the panel's travel handles (D6): state, so the panel draws them once there is a picture.
  const [overlay, setOverlay] = useState<HTMLElement | null>(null);
  const [stageApi, setStageApi] = useState<StageAPI | null>(null);
  const putOnRef = useRef<HTMLButtonElement>(null);
  const wantPutOn = useRef(false);

  // A hold ends when the link is lost (the chip's own end goes through the kit's guard, which then reports nothing).
  useEffect(() => {
    if (!lights.live) studio.setHolding(false);
  }, [lights.live]);

  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 10_000);
    return () => clearInterval(t);
  }, []);

  // What waits to be put on: the try-on's looks, less one that is gone (an edit exists only once a change made it).
  const items = changing(shown?.looks);
  const waiting = items.length > 0;
  const chosenID = ROW_ROUTES.has(match.route.name) ? (match.params.look ?? null) : null;
  const chosen = chosenID ? (house?.looks?.find((l) => l.id === chosenID) ?? null) : null;
  // A link to a look that is no longer on the house (it ended, or was taken off): the studio says so.
  const gone = chosenID !== null && house !== undefined && chosen === null;
  let subject: PanelSubject | null = null;
  if (chosen) {
    // Its edit, once a change has made it (decision 28); until then the look as the house has it.
    const e = items.find((l) => l.edit === chosen.id);
    subject = e ? { kind: 'item', item: e } : { kind: 'house', look: chosen };
  } else if (waiting) {
    subject = { kind: 'item', item: items.find((l) => !l.edit) ?? (items[items.length - 1] as (typeof items)[number]) };
  }
  const onHouse = subject?.kind === 'house' ? subject.look : subject?.kind === 'item' && subject.item.edit ? (house?.looks?.find((l) => l.id === (subject.kind === 'item' ? subject.item.edit : '')) ?? null) : null;
  // What is chosen is the studio's own (D3a, state.ts): /looks?for= and /place/{id} choose it, /looks alone lets it go.
  // One place, or a set Shift and a click built (FX7, choice.ts): forPlace is the one place, null for a set of several.
  const chosenSet = st.places;
  const forPlace = onlyOf(chosenSet);
  const routeFor = match.route.name === 'looks' ? (match.query.for ?? null) : match.route.name === 'place' ? (match.params.place ?? null) : undefined;
  useEffect(() => {
    if (routeFor !== undefined && routeFor !== forOf(studio.get().places)) studio.setPlaces(choiceOf(routeFor));
  }, [routeFor]);

  const model = useMemo(
    () => (site && house ? stackModel({ site, strips: strips?.strips, house: house.looks ?? [], tryon: shown, now }) : null),
    [site, house, strips, shown, now],
  );
  const lookup = useMemo(() => (site ? lookupOf(site) : null), [site]);
  // What is chosen, named as the server names a look's place (placeLine: "Porch and Shed door"; "East fence, except Fence e5").
  // The same name the phone gives the same address (app/placeAddress.ts).
  const forName = nameOf(forOf(chosenSet), site);
  // Its lights, for the outline of a set on the picture and its columns in the stack.
  const chosenSpans = useMemo(() => (chosenSet && lookup ? spansOf(chosenSet, lookup) : []), [chosenSet, lookup]);
  // The light path (D3b): /why/look/{id} or /why/strip/{id} opens it in the left column, and the house outlines
  // the strips it names.
  const whyQuery =
    match.route.name === 'why-look'
      ? `look=${encodeURIComponent(match.params.look ?? '')}`
      : match.route.name === 'why-strip'
        ? `strip=${encodeURIComponent(match.params.strip ?? '')}`
        : match.route.name === 'why-place'
          ? `place=${encodeURIComponent(match.params.place ?? '')}`
          : null;
  const whyGone = match.route.name === 'why-look' && house !== undefined && !(house.looks ?? []).some((l) => l.id === match.params.look);
  const claimNow = useClaim(whyGone ? null : whyQuery);
  const claim = whyGone ? ({ kind: 'gone' } as const) : claimNow;
  const outline = whyQuery ? outlineOf(claim.kind === 'ok' ? claim.why : null, site?.strips) : [];
  const placeCols = useMemo(() => (model && lookup && chosenSet ? columnsIn(chosenSpans, model.cols, lookup) : []), [model, lookup, chosenSet, chosenSpans]);
  const [rowError, setRowError] = useState<string | null>(null);
  // What else a take-off did that the person is told (tookOff.ts's note): kept until another row is chosen.
  const [rowNote, setRowNote] = useState<string | null>(null);
  useEffect(() => setRowNote(null), [chosenID]);

  // What the panel has open is in the address (subRoute.ts; review 1, S3): a link, a reload or Back opens or
  // closes it, and opening or closing one in the panel moves the address. Each way is a no-op when they agree.
  const urlSub = subOf(match);
  const base = baseOf(match);
  const urlKey = JSON.stringify(urlSub);
  useEffect(() => {
    if (!sameSub(urlSub, studio.get().sub)) studio.open(urlSub);
  }, [urlKey]);
  useEffect(() => {
    // The store's own value, not this render's: the effect above may have just taken the address's.
    const now = studio.get().sub;
    if (sameSub(now, urlSub)) return;
    const to = base ? pathOfSub(now, base) : null;
    if (to !== null && hrefFor(to) !== location.href.split('#')[0]) navigate(to);
  }, [st.sub]);

  // S10: the phone's addresses that have no screen of their own at a desk open the studio where their work is done:
  // a try-on's More settings scrolls the panel to the look's settings; Places puts the keyboard on the stack's place
  // names (the stack's one stop); Manage looks titles Looks for managing (LooksPanel).
  const routeName = match.route.name;
  useEffect(() => {
    if (routeName === 'try-more') document.querySelector<HTMLElement>('[data-panel="settings"] [data-own-settings]')?.scrollIntoView({ block: 'start' });
    if (routeName === 'house-places') document.querySelector<HTMLElement>('[data-stack-names] [data-stop][tabindex="0"]')?.focus();
  }, [routeName, model !== null, subject !== null]);
  // A setting open in the panel belongs to its look: another look, and it closes (unless the address opens one). A look
  // that is on is the same subject before and after its first change makes its edit (decision 28): keyed by its id, so
  // an open setting stays open through that change.
  const subjectKey = subject?.kind === 'item' ? (subject.item.edit ?? subject.item.item) : (subject?.look.id ?? null);
  useEffect(() => {
    studio.open(urlSub);
  }, [subjectKey]);

  // The keyboard goes to Put on once the try-on a pointer started is in the panel, and its start answered (until then
  // Put on is held with every change, app/lock.ts, and a disabled button takes no focus).
  useEffect(() => {
    if (wantPutOn.current && waiting && lock === null && putOnRef.current) {
      wantPutOn.current = false;
      putOnRef.current.focus();
    }
  });

  // Put on's one rule (keys.ts, putOnReady): its key, its button and its Enter cap ask the same facts. A press
  // while it cannot be pressed does nothing, now or later (review 1, M1); if its cap was showing, the panel says so.
  const canPutOn = waiting && lights.live && lock === null && put.kind !== 'putting' && put.kind !== 'checking';
  // For the keys a change still unanswered is something waiting too (decision 28): Escape discards it (tryon.clear,
  // whose mark keeps it from making an edit when it lands) rather than letting the row go under it.
  // On the house, the keyboard on a strip (D5); a place chosen (Looks for it).
  const walking = st.walk !== null && st.where === 'house';
  // "Try another look with it" open counts as the panel's sub for Escape: the innermost thing, closed first.
  const context = { waiting: waiting || edits.pending, canPutOn, pending: edits.pending, sub: st.sub !== null || st.adding, chosen: chosenID !== null, walking, place: chosenSet !== null };
  // Put on by a key: everything waiting goes (decision 30), seen first, whole (M2): with no list of it wholly in view,
  // its question shows the list, and only its own Put on sends.
  const sendOrAsk = (t: TryOn) => afterFootRoom(() => (sendsInView() ? putOn(t, false) : studio.setAskSends(true)));
  // The question closes when nothing waits any more (put on from elsewhere, discarded).
  useEffect(() => {
    if (st.askSends && !waiting) studio.setAskSends(false);
  }, [st.askSends, waiting]);
  const [notDone, setNotDone] = useState(false);
  useEffect(() => setNotDone(false), [waiting, put.kind]);

  const onTry = useCallback(
    (look: LibraryLook, place: Choice = chosenSet, pointer = true, from?: 'shows') => {
      if (!lights.live) return;
      setStartError(null);
      // A look clicked while anything waits, or a change of it is unanswered, is added to it ("Try another look with
      // it", which the design's command bar does too): a click in Looks never discards waiting work (decision 28's
      // question left to WP9). Only with nothing waiting does it start a try-on, which then replaces nothing.
      if (waiting || edits.pending || studio.get().adding) {
        studio.setAdding(false);
        forget();
        wantPutOn.current = pointer;
        if (!addTryOn({ ...lookRef(look), ...(place ? { place: { targets: place.targets, except: place.except } } : {}) })) {
          wantPutOn.current = false;
          setStartError(lockedFor());
        }
        return;
      }
      forget();
      clearEdits();
      wantPutOn.current = pointer;
      // A show that is only a show is tried by its pattern (FX4, T19: one saved in this session has no look of its own).
      // Where it is begun goes with the try-on, not the address (FX2c, TB10; reviews 1 and 2: tryOrigin.ts, marked by
      // the start itself once admitted): Discard and Escape go back there (actions.ts).
      void startTryOn(lookRef(look), place, from ?? null).then((out) => {
        if (out.kind === 'refused') setStartError(out.fix ? `${out.text} ${out.fix}` : out.text);
        else if (out.kind !== 'done') setStartError(WORDS.tryOnNotStarted);
        if (out.kind === 'done' && (match.route.name !== 'try' || match.query.setting)) navigate(pathTo('try'));
        if (out.kind !== 'done') wantPutOn.current = false;
      });
    },
    [chosenSet, lights.live, match.route.name, waiting, edits.pending],
  );

  const onHot = useCallback((col: number | null, place: string | null) => {
    setHot(col);
    setHighlight(place);
    if (place !== null) setWalkLeads(false); // the pointer moved onto a column: it leads (review 1, M2)
  }, []);
  const onChoose = useCallback((r: { id: string | null }) => {
    if (r.id) navigate(pathTo('look', { look: r.id }));
  }, []);
  const onTryLook = useCallback((l: LibraryLook, from?: 'shows') => onTry(l, chosenSet, true, from), [onTry, chosenSet]);
  // The show editor's ways in (WP20, review 1, M6): a show's row opens its show (a look that plays a show opens that
  // show); New show opens the editor on a new one. Navigation: nothing is sent.
  // Opened from Looks, the editor's way back leads to Looks on the shows, where the show just saved is (FX4, T35).
  const editShow = useCallback((l: LibraryLook) => {
    cameFrom.looks = true;
    navigate(showPath(l.pattern || l.id));
  }, []);
  const newShow = useCallback(() => {
    cameFrom.looks = true;
    navigate(showPath(NEW_SHOW));
  }, []);
  useEffect(() => {
    cameFrom.looks = false; // back in the studio: the next way into the editor says again where it came from
  }, []);


  // The command bar (D4): the names it reads, what it reads now, and what its button says and does.
  const names = useMemo(
    () => (site && library ? namesOf(site, library.looks ?? [], (house?.looks ?? []).map((l) => ({ id: l.id, name: l.name, spans: l.place.spans })), chosenSet, forName, chosenSpans) : null),
    [site, library, house, chosenSet, forName, chosenSpans],
  );
  const bar = st.bar;
  const cmd = useMemo(() => (names ? barModel(bar, names) : null), [bar, names]);
  const reading = cmd && 'reading' in cmd.result ? cmd.result.reading : null;
  const barAct = reading?.act ?? actOf(bar.text);
  const barWords = !cmd || cmd.result.kind === 'empty' ? null : reading && cmd.result.kind === 'resolved' ? buttonWords(reading, undo.label) : barAct === 'put' ? WORDS.putOnHouse : barAct === 'takeOff' ? 'Take off' : barAct === 'dim' ? 'Dim' : barAct === 'why' ? WORDS.whyDark : 'Undo';
  // The bar's try-on (decision 30): one sender, made here, once; a step at each change of what the bar wants tried on
  // while it is open and the link is live (so a link come back sends the reading again, as a new press).
  const barTry = useBarTry();
  const bt = useSyncExternalStore(barTry.subscribe, barTry.get);
  useEffect(() => {
    setBarCloser((sendNone) => barTry.close(sendNone));
    // The studio going closes the bar like any close: its try-on goes too.
    return () => {
      closeBar(false);
      setBarCloser(null);
    };
  }, [barTry]);
  const want = bar.open && cmd ? desired(cmd.result, new Date()) : null;
  const wantKey = want ? JSON.stringify(want) : '';
  useEffect(() => {
    if (want && lights.live) barTry.show(want);
  }, [wantKey, lights.live]);
  // Enter for a look is the ordinary Put on, and only when the try-on shown is the bar's newest reading (barGate).
  const barSlot = shown?.looks?.find((l) => l.bar)?.seq ?? null;
  const gate = barGate({
    resolved: cmd?.result.kind === 'resolved' && barAct === 'put',
    newest: bt.newest,
    slot: barSlot,
    idle: bt.idle,
    pending: edits.pending,
    putting: put.kind === 'putting' || put.kind === 'checking' || lock !== null,
    live: lights.live,
    failed: bt.failed,
  });
  const barWhy = !cmd
    ? null
    : cmd.result.kind === 'invalid'
      ? cmd.result.line
      : cmd.result.kind === 'ambiguous'
        ? WORDS.tieWhy(cmd.items[cmd.hi]?.name ?? null)
        : cmd.result.kind === 'incomplete'
          ? cmd.result.ask
        : barAct === 'undo' && !undo.step
          ? WORDS.nothingToUndo
          : barAct === 'put' && !gate.ok
            ? (gate.why ?? WORDS.barShowing)
            : null;
  // Disabled while the reading is on its way, with no line: the line comes only with a refusal or a lost answer.
  const barQuiet = barAct === 'put' && cmd?.result.kind === 'resolved' && !gate.ok && gate.why === null;
  const barNotes: string[] = [];
  if (reading?.act === 'put' && reading.place) {
    // What it goes on top of, two names at most and then a count: the stack below names them all (review 1, S1).
    const under = onTop(reading.place.spans, (house?.looks ?? []).map((l) => ({ name: l.name, spans: l.place.spans })));
    barNotes.push(under.length > 2 ? WORDS.onTopOfMany(under[0] as string, under.length - 1, reading.place.name) : overLine(under.map((name) => ({ id: '', name, place: '' })), reading.place.name));
  }
  const barDark = reading?.act === 'put' && names ? darkFor(reading.place, dimmers, names.places) : [];
  useEffect(() => setBarError(null), [bar.text]);
  // A tie's mark (SB16) lasts until the reading changes: what is typed, not a clock.
  useEffect(() => setTieNudge(0), [bar.text]);
  // A Put on pressed from the bar: the bar closes on its own outcome, or stays open with why.
  // The opening a Put on was pressed in, or 0: its outcome finishes only that opening, and sends nothing (review 2, M1).
  const barPut = useRef(0);
  // After a Put on (the panel's, the bar's, Enter, Ctrl Enter) or a bar's act, the keyboard is never left on the page
  // (S55): if what had it went away, it goes to the row that changed, the chosen row's, else the top row, where a look
  // put on goes; with no row, to the stack's place names.
  const wasPut = useRef(put.kind);
  // A row let go (Escape, Close: FX2d's column, point 9) with the column closing under the keyboard: it goes to that
  // row, never to the page; only if the keyboard was left on nothing.
  const wasChosen = useRef(chosenID);
  useEffect(() => {
    const was = wasChosen.current;
    wasChosen.current = chosenID;
    if (was !== null && chosenID === null) requestAnimationFrame(() => keyboardHome(was));
  }, [chosenID]);
  useEffect(() => {
    const was = wasPut.current;
    wasPut.current = put.kind;
    if (!(was === 'putting' || was === 'checking') || put.kind !== 'idle') return;
    requestAnimationFrame(() => keyboardHome(chosenID));
  }, [put.kind]);
  useEffect(() => {
    if (!barPut.current) return;
    const pressed = barPut.current;
    if (put.kind === 'idle') {
      barPut.current = 0;
      // The Put on took the look: closing sends no none.
      if (finishes(pressed, studio.get().bar)) closeBar(true, false);
    } else if (put.kind === 'refused' || put.kind === 'notOn' || put.kind === 'restarted') {
      barPut.current = 0;
      if (finishes(pressed, studio.get().bar)) setBarError(put.kind === 'refused' ? refusedText(put, shown) : put.kind === 'notOn' ? WORDS.barUnconfirmed : WORDS.restartedPending);
    }
  }, [put.kind]);
  const runBar = () => {
    // Enter on a tie does nothing, and says so (S17): the line above the button is said again, and the highlighted
    // row shows it is the one Tab takes. Decision 30 keeps Enter from completing a word.
    if (cmd?.result.kind === 'ambiguous') {
      setTieNudge((n) => n + 1);
      return;
    }
    if (!cmd || cmd.result.kind !== 'resolved' || !lights.live) return;
    if (barAct === 'put') {
      // The studio's ordinary Put on of the try-on shown, behind the gate: a press before it opens does nothing, and is not kept.
      if (!gate.ok || !shown) return;
      forget();
      setBarError(null);
      if (!sendsInView()) {
        studio.setAskSends(true);
        return;
      }
      barPut.current = bar.opening;
      putOn(shown, false);
      return;
    }
    // "why": the light path opens in the left column, as its address opens it (S1); nothing is sent.
    const why = whyOf(cmd.result.reading);
    if (why) {
      const to = whyPathOf(why);
      if (!to) return;
      closeBar(false, true);
      navigate(to);
      return;
    }
    const send = sendOf(cmd.result.reading);
    if (!send || barWhy !== null || barBusy) return;
    setBarBusy(true);
    setBarError(null);
    const pressed = bar.opening;
    void runCommand(send).then((out) => {
      setBarBusy(false);
      // Its answer finishes only the opening that pressed it, and sends nothing: its reading already set the bar's
      // try-on to none (review 2, M1). A later opening is new work, left alone.
      if (!finishes(pressed, studio.get().bar)) return;
      if (out === 'none' || out.kind === 'done') {
        closeBar(true, false);
        requestAnimationFrame(() => keyboardHome(studio.get().menu?.row ?? null));
      }
      else if (out.kind === 'refused') setBarError(out.fix ? `${out.text} ${out.fix}` : out.text);
      else if (out.kind === 'unconfirmed') setBarError(WORDS.barUnconfirmed);
      else setBarError(WORDS.restartedPending);
    });
  };
  // Where a light path is (S1): a look's, or a place's.
  function whyPathOf(w: { kind: 'look' | 'place'; id: string }): string | null {
    if (w.kind === 'look') return pathTo('why-look', { look: w.id });
    return whyPlacePath(w.id);
  }
  const thumbOf = (id: string) => library?.looks?.find((l) => l.id === id)?.thumb ?? null;
  // What shows on each place now, for the dots of its row in the bar's list (review 2, N1): the stack's columns and
  // its result row for the house as it is, without what this screen tries on. Built only while the bar is open.
  const nowModel = useMemo(
    () => (bar.open && site && house ? stackModel({ site, strips: strips?.strips, house: house.looks ?? [], tryon: null, now }) : null),
    [bar.open, site, house, strips, now],
  );
  const stripsOf = (id: string): number[] => {
    const p = site?.places?.find((x) => x.id === id);
    if (p) return [...(p.strips ?? []), ...(p.partial ?? [])];
    const g = site?.groups?.find((x) => x.id === id);
    if (g) return (g.places ?? []).flatMap((m) => stripsOf(m));
    // A strip's own place (run:…), chosen alone by a click on it (FX7).
    const k = site?.strips?.findIndex((x) => x.place === id || x.id === id) ?? -1;
    return k >= 0 ? [k] : [];
  };
  // A place's light path (FX1's why/place), in the left column as the others are (S1).
  const whyPlacePath = (id: string): string => pathTo('why-place', { place: id });
  const everythingId = site?.places?.find((p) => p.everything)?.id ?? 'everything';
  // A chosen place whose lights are not all showing says so where the choice is shown, with Why? (S1). Measured
  // from the house's frame; while a try-on is drawn there is none to read, and it says nothing.
  useEffect(() => {
    if (waiting) setLitIds(null);
  }, [waiting]);
  // A set's strips are those of its targets less those inside its excepted places; its Why? is the light path of the
  // first strip it says is dark, since a light path is of one place (FX7).
  const setStrips = (c: PlaceSet): number[] => {
    const on = lookup ? lightsOf(c, lookup) : [];
    return c.targets.flatMap((t) => stripsOf(t)).filter((i) => {
      const s = site?.strips?.[i];
      return !!s && meets([[s.first, s.last]], on);
    });
  };
  const placeDarkLine = chosenSet && site ? placeDark(forPlace ? stripsOf(forPlace) : setStrips(chosenSet), site, waiting ? null : litIds, strips?.strips) : null;
  const placeWhy = placeDarkLine && chosenSet ? { words: placeDarkLine.words, to: forPlace ? whyPlacePath(forPlace) : pathTo('why-strip', { strip: placeDarkLine.first }) } : null;
  const placeDots = (id: string) => (nowModel ? placeShows(stripsOf(id), nowModel.cols, nowModel.result) : { picture: null, hatched: false });
  const placeLine = (id: string) => {
    const p = names?.places.find((x) => x.id === id);
    if (!p) return '';
    const n = WORDS.lightsN(p.lights ?? 0);
    return p.kind === 'group' ? `${WORDS.aGroup} · ${n}` : p.kind === 'zone' ? `${WORDS.aZone} · ${n}` : n;
  };
  const lookLine = (item: Item) => {
    if (item.kind === 'on') {
      const l = house?.looks?.find((x) => x.id === item.id);
      return l ? l.place.name : '';
    }
    if (item.id.startsWith('quick:')) return WORDS.quickLine;
    return library?.looks?.find((l) => l.id === item.id)?.line ?? '';
  };
  const thumbFor = (id: string) => thumbOf(house?.looks?.find((l) => l.id === id)?.look ?? id);

  // Walking the strips (D5): the walk ends when the keyboard leaves the house.
  useEffect(() => {
    if (st.where !== 'house' && st.walk !== null) studio.setWalk(null);
  }, [st.where, st.walk]);
  const walkStrip = st.walk !== null ? (site?.strips?.[st.walk] ?? null) : null;
  // What Enter on the walked strip would choose (a plain click's, rule A), said by the walk's line.
  const walkSays = walkStrip && lookup ? says(chosenSet, walkStrip, false, lookup) : null;
  const ladderOf = (place: string) => {
    const own = walkStrip?.ladder;
    if (own?.some((r) => r.place === place)) return own;
    return site?.strips?.find((x) => x.ladder?.some((r) => r.place === place))?.ladder ?? [];
  };
  // Where the studio goes when nothing is chosen but the place: /looks?for= keeps it in the address, a set whole (choice.ts).
  const home = (c: Choice) => {
    const v = forOf(c);
    return v ? pathTo('looks', {}, { for: v }) : '';
  };
  // The address names the chosen place whenever the studio is at its root with no row chosen (FX2b, SB38): after a
  // look has gone on the place (the try-on's ending goes to the root, app/putting.ts), the place stays chosen, as the
  // design's "where I am", and the address says so, so the screen and the address never disagree about where the next
  // look will go. One Escape widens it, as ever.
  useEffect(() => {
    if (routeName === 'tonight' && chosenSet && !chosenID) navigate(home(chosenSet), { replace: true });
  }, [routeName, chosenSet, chosenID]);
  const choosePlace = (c: Choice) => {
    studio.setPlaces(c);
    // With a row chosen the address is the row's; without, it follows the place.
    if (!chosenID) navigate(home(studio.get().places), { replace: true });
  };
  // A click on a strip of the picture, or Enter on the walked strip (FX7, choice.ts): Shift adds or takes out.
  const chooseStrip = (strip: number, shift: boolean) => {
    const s = site?.strips?.[strip];
    if (s && lookup) choosePlace(click(studio.get().places, s, shift, lookup));
  };
  // A click on the picture where there is no strip: nothing is chosen; with Shift, nothing changes. It lets go of the
  // chosen place and of nothing else: what waits, the chosen row and the panel stay (rule B).
  const missStrip = (shift: boolean) => {
    const was = studio.get().places;
    const next = miss(was, shift);
    if (next !== was) choosePlace(next);
  };
  // A name over the stack: a plain click chooses that place alone, as before; with Shift it adds or takes out (E).
  const pressName = (id: string, shift: boolean) => {
    if (shift && lookup) {
      const s = studio.get().places;
      const p = lookup.spans(id);
      if (p) return choosePlace(s === null ? one(id) : toggleChoice(s, id, lookup));
    }
    choosePlace(one(id));
  };

  // Working the chosen row (D3a): its bar, its place, its menu (row.ts), and what its menu's items and Delete do.
  const chosenRow = chosenID && model ? (model.rows.find((r) => r.id === chosenID && r.section === 'house') ?? null) : null;
  const rowButton = () => (chosenRow ? document.querySelector<HTMLElement>(`[data-stack] [data-row="${CSS.escape(chosenRow.key)}"]`) : null);
  const menuNow = useMemo(
    () =>
      st.menu && st.menu.row === chosenID && chosenRow && chosen && lookup && site && model
        ? rowMenu({ name: chosen.name, rowKey: chosenRow.key, id: chosen.id, house: setOf(chosen.place), on: barOf(chosenRow), drawn: setOf(chosenRow.where), cols: model.cols, place: forPlace, look: lookup, around: aroundOf(house?.looks ?? [], changing(mine?.tryon?.looks)), site, onePlace: st.menu.one === true })
        : null,
    [st.menu, chosenID, chosenRow, chosen, lookup, site, model, forPlace, house, mine],
  );
  // The menu closes when the link is lost (an inert menu reports nothing, so it could not close itself). Only then: a
  // moment of Checking (no pong for 3 s, on a loaded machine) leaves it open and inert, and it acts again when the link
  // answers (FX11, review 1, M5: a right-clicked menu that closed in such a moment never came back).
  useEffect(() => {
    if (lights.stale && studio.get().menu) studio.setMenu(null);
  }, [lights.stale]);
  const closeMenu = () => {
    studio.setMenu(null);
    // The keyboard goes back to the row it was about, never to the page.
    requestAnimationFrame(() => {
      const a = document.activeElement;
      if (!a || a === document.body) rowButton()?.focus();
    });
  };
  // What a take-off's answer does at the screen (tookOff.ts): its line, and, off the house, the row let go, only while
  // the address still names the look it took off (this is the latest render's, acts below). The press itself is the
  // row menu's, under the row's subject (Stack.tsx), or Delete's (here, the screen's key, below).
  const tookOff = (look: string, place: string | null, out: Outcome) => {
    const name = house?.looks?.find((l) => l.id === look)?.name ?? look;
    const does = afterTakeOff(look, place, out, { chosen: chosenID, menuOpen: studio.get().menu !== null }, WORDS.barUnconfirmed, { look: name, place: (id) => lookup?.name(id) ?? id });
    if (does.line !== undefined) setRowError(does.line);
    setRowNote(does.note ?? null);
    if (does.letGo) {
        // Off the house: the row is let go, and the keyboard goes to the stack's names.
        navigate(home(studio.get().places), { replace: true });
        // Only if its row's going left the keyboard on nothing: never taken from where it has gone since.
        requestAnimationFrame(() => {
          const a = document.activeElement;
          if (!a || a === document.body) document.querySelector<HTMLElement>('[data-stack-names] [data-stop][tabindex="0"]')?.focus();
        });
    }
  };
  // Delete on the chosen row (the screen's key dispatcher): the route's chosen look, read at the press.
  const takeOffChosen = (place: string | null) => {
    if (!chosen || !lights.live) return;
    setRowError(null);
    const look = chosen.id;
    void takeOff(look, place).then((out) => acts.current.tookOff(look, place, out));
  };
  // The stack is drawn again only when what it shows changes, not on every render of the studio (which follows the
  // keyboard from control to control): its callbacks are stable, each calling the latest of this render's (acts),
  // and the chosen row's parts are made again only when their data change.
  const acts = useRef({ pressName, onBarMenu: (_r: { id: string | null }, _c: number) => {}, tookOff, closeMenu, onWhy: (_p: string) => {} });
  const workSubject = subject ?? (chosen ? ({ kind: 'house', look: chosen } as const) : null);
  const workData = workSubject?.kind === 'item' ? workSubject.item : (workSubject?.look ?? null);
  const work: RowWork | null = useMemo(() =>
    chosenRow && lookup && site && workSubject
      ? {
          rowKey: chosenRow.key,
          name: chosenRow.name,
          percent: chosenRow.percent,
          on: barOf(chosenRow),
          set: setOf(chosenRow.where),
          look: lookup,
          disabled: lock,
          onLine: setRowError,
          placeLine: (set) => lineOf(whereOf(set, lookup), { places: site.places, joiner: 'commas' }),
          menu: menuNow && st.menu ? { menu: menuNow, at: st.menu.at, place: forPlace } : null,
          onMenu: () => studio.setMenu({ at: 'button', row: chosenRow.id as string }),
          onTookOff: (look: string, place: string | null, out: Outcome) => acts.current.tookOff(look, place, out),
          onMenuClose: () => acts.current.closeMenu(),
          onOnePlace: () => {
            const m = studio.get().menu;
            if (m) studio.setMenu({ ...m, one: true });
          },
        }
      : null,
    // menuNow is made from these and the menu's state.
    [chosenRow, lookup, site, workData, lock, st.menu, forPlace, chosen, model],
  );
  const onBarMenu = (r: { id: string | null }, col: number) => {
    const p = model?.cols[col]?.place;
    if (!r.id || !p) return;
    studio.setPlaces(one(p));
    studio.setMenu({ at: 'cell', row: r.id });
    if (r.id !== chosenID) navigate(pathTo('look', { look: r.id }));
  };
  useLayoutEffect(() => {
    acts.current = { pressName, onBarMenu, tookOff, closeMenu, onWhy: (p: string) => navigate(whyPlacePath(p)) };
  });
  const stable = useMemo(
    () => ({
      onPlace: (p: string, shift: boolean) => acts.current.pressName(p, shift),
      onBarMenu: (r: { id: string | null }, col: number) => acts.current.onBarMenu(r, col),
      onWhy: (place: string) => acts.current.onWhy(place),
    }),
    [],
  );
  const doneAdding = useCallback(() => studio.setAdding(false), []);
  const dimmersButton = useCallback(
    (label: string, spoken: string) => <DimmersPopover label={label} spoken={spoken} open={routeName === 'dimmers'} onOpen={() => navigate(pathTo('dimmers'))} onClose={() => closeTo(home(studio.get().places))} />,
    [routeName],
  );
  // The stack's keys (keys.ts's stack rows): the names' arrows, the rows', the chosen row's Left and Right.
  const stackArrow = (e: KeyboardEvent) => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return;
    const stops = [...document.querySelectorAll<HTMLElement>('[data-stack-names] [data-stop]')].sort((a, b) => Number(a.dataset.stop) - Number(b.dataset.stop));
    const rows = [...document.querySelectorAll<HTMLElement>('[data-stack] [data-row]')];
    if (el.closest('[data-stack-names]')) {
      const i = stops.indexOf(el);
      const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      if (dir !== 0) {
        // The next name, as it is drawn once its focus has brought it into the window; with the left column laid over
        // the stack, on past a name the column covers (review 1, S1), and back where it was if every one on is. Read as
        // laid out after the focus's own changes: its reveal scrolls the window and measures its edges, and the "more
        // places" pill coming or going moves every name (review 2, R2-S1: the pill went as the window reached its start,
        // and a name clear before it was under the column after it). So each focus is committed at once (flushSync), and
        // a frame later, whatever was laid out since, a name under the column is passed over again.
        const names = () => [...document.querySelectorAll<HTMLElement>('[data-stack-names] [data-stop]')].sort((a, b) => Number(a.dataset.stop) - Number(b.dataset.stop));
        const clear = (all: HTMLElement[], from: number, d: number): boolean => {
          for (let j = from; j >= 0 && j < all.length; j += d) {
            const x = all[j];
            if (!x) continue;
            flushSync(() => x.focus());
            if (!underColumn(x)) return true;
          }
          return false;
        };
        const settle = (all: HTMLElement[], at: number) => clear(all, at + dir, dir) || clear(all, at, -dir);
        if (!clear(stops, i + dir, dir)) {
          flushSync(() => el.focus());
          if (underColumn(el)) clear(stops, i - dir, -dir);
        }
        requestAnimationFrame(() => {
          const now = document.activeElement as HTMLElement | null;
          const all = names();
          if (now && all.includes(now) && underColumn(now)) settle(all, all.indexOf(now));
        });
      } else if (e.key === 'ArrowDown') rows[0]?.focus();
      return;
    }
    const i = rows.indexOf(el);
    if (i < 0) return;
    if (e.key === 'ArrowUp') (i === 0 ? (stops.find((x) => x.tabIndex === 0) ?? stops[0]) : rows[i - 1])?.focus();
    else if (e.key === 'ArrowDown') rows[i + 1]?.focus();
    else if (el.getAttribute('aria-current') === 'true' && chosenRow && model) {
      // In the chosen row Left and Right move the chosen place along its bar's places and gaps.
      const col = placeStep(barOf(chosenRow), placeCols, e.key === 'ArrowLeft' ? -1 : 1);
      const p = col === null ? null : (model.cols[col]?.place ?? null);
      if (p) studio.setPlaces(one(p));
    }
  };

  useKeys(context, {
    openBar: () => focusBar(),
    closeBar: () => closeBar(true),
    walk: (e) => {
      const dir = directionOf(e.key);
      const at = stage.current?.stripPoints();
      if (!dir || !at) return;
      studio.setWalk(step(studio.get().walk, dir, at.points, at.middle));
      setWalkLeads(true);
    },
    // Enter on the walked strip is a plain click on it, Shift Enter a Shift click (FX7, G): the strip, the next rung.
    choose: () => {
      if (st.walk !== null) chooseStrip(st.walk, false);
    },
    add: () => {
      if (st.walk !== null) chooseStrip(st.walk, true);
    },
    widen: () => choosePlace(widenChoice(chosenSet, (p) => wider(p, ladderOf(p)))),
    endWalk: () => studio.setWalk(null),
    // A view's own key (W2b); the studio's house is never a view, so its table never names it here.
    keep: () => undefined,
    nudge: () => undefined, // Calibrate's row (W8): its own dispatcher acts there (workshop/calibrate/useCalKeys.ts); the studio has no such picture
    // Ctrl and an arrow turn or tilt the picture: the picture's own plain arrow, handed on to it (review 1, S2).
    turn: (e) => {
      const canvas = document.activeElement;
      if (!(canvas instanceof HTMLCanvasElement)) return;
      const own = new KeyboardEvent('keydown', { key: e.key, code: e.code, bubbles: true, cancelable: true });
      passOn.add(own);
      canvas.dispatchEvent(own);
    },
    putOn: () => {
      if (shown) sendOrAsk(shown);
    },
    // Nothing is done and nothing kept: said only where the key had said it would put on (its cap was showing).
    notNow: () => setNotDone(document.querySelector('[data-put-on] [data-cap="enter"]') !== null),
    undo: pressUndo,
    redo: pressRedo,
    discard: discardTryOn,
    closeSub: () => (studio.get().adding ? studio.setAdding(false) : studio.open(null)),
    unchoose: () => navigate(home(chosenSet)),
    stackArrow,
    takeOff: () => takeOffChosen(null),
    rowMenu: () => {
      const el = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-row]');
      const r = el ? model?.rows.find((x) => x.key === el.dataset.row) : chosenRow;
      if (!r?.id || r.section !== 'house') return;
      studio.setMenu({ at: 'row', row: r.id });
      if (r.id !== chosenID) navigate(pathTo('look', { look: r.id }));
    },
  });

  const onDrop = (e: DragEvent) => {
    const id = e.dataTransfer.getData(LOOK_DRAG);
    const look = library?.looks?.find((l) => l.id === id);
    if (!look || !site || waiting) return;
    e.preventDefault();
    const picked = stage.current?.pickAt(e.clientX, e.clientY) ?? null;
    const at = placeFor(site, picked?.strip ?? null);
    onTry(look, at ? one(at) : chosenSet, true);
  };
  const onDragOver = (e: DragEvent) => {
    if (!waiting && e.dataTransfer.types.includes(LOOK_DRAG)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  // What the pointer says over a strip (F): the strip, the next rung, or with Shift what is added or taken out.
  const pointStrip = pointing && !(walkLeads && walkStrip) ? (site?.strips?.[pointing.strip] ?? null) : null;
  const pointSays = pointStrip && lookup ? says(chosenSet, pointStrip, shiftDown, lookup) : null;
  const pointWords = !pointSays || !lookup ? '' : pointSays.does === 'choose' ? WORDS.clickChooses(lookup.name(pointSays.place)) : pointSays.does === 'add' ? WORDS.shiftAdds(lookup.name(pointSays.place)) : pointSays.does === 'takeOut' ? WORDS.shiftTakesOut(lookup.name(pointSays.place)) : WORDS.shiftNothing;
  const chosenSaid = forName ? WORDS.chosenIs(forName) : WORDS.nothingChosen;
  const holding = st.holding && waiting;
  const wide = useWide();
  const show = waiting && !holding ? 'mine' : 'house';
  const cap = holdHint(st.where, { ...context, holding: st.holding });
  const holdChip = waiting ? <HoldChip cap={cap} onHold={(on) => studio.setHolding(on)} /> : null;
  const panelOpen = subject !== null && site !== null;
  // One light's card (D3a), at /light/{pixel}: in the left column, over the settings (kept, hidden), as the light path is.
  const lightPixel = match.route.name === 'light' && /^\d+$/.test(match.params.pixel ?? '') ? Number(match.params.pixel) : null;
  const over = whyQuery !== null || lightPixel !== null;
  // The left column shows the light path while its address is open, over the settings (kept, hidden).
  const sideOpen = panelOpen || over;
  // A press cannot land on what just appeared (FX2d's column, point 7): where the column opens under the press that opened
  // it, a shield 16 px square over that point takes the mouse's presses and does nothing with them, and goes when the
  // pointer leaves it. A pointer that has not moved about 8 px is inside it, and so is every press of the same
  // multi-click; nothing else is covered. Nothing is read from a clock; the keyboard is not affected (the shield takes no
  // focus). The press's own pointer events are the kit's (decision 29): this hears the mouse's.
  const lastPress = useRef<{ x: number; y: number } | null>(null);
  const [guardAt, setGuardAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      lastPress.current = { x: e.clientX, y: e.clientY };
    };
    addEventListener('mousedown', down, true);
    return () => removeEventListener('mousedown', down, true);
  }, []);
  useLayoutEffect(() => {
    // The press that opened it, once: a press used by an opening or a closing is spent, so a column opened later by no
    // press (a link, Back, a key) is not guarded at a point the pointer pressed before (WP9: the why panel's Close).
    const at = sideOpen ? lastPress.current : null;
    lastPress.current = null;
    // Where the column is laid out, not where its slide has it now (hidden, it comes over from the left: FX10).
    const col = columnEl.current;
    const studioBox = col?.parentElement?.closest('[data-studio]')?.getBoundingClientRect();
    const column = col && studioBox && col.querySelector('[data-column-panel]:not([hidden])') ? { left: studioBox.left + col.offsetLeft, top: studioBox.top + col.offsetTop, right: studioBox.left + col.offsetLeft + col.offsetWidth, bottom: studioBox.top + col.offsetTop + col.offsetHeight } : null;
    // Only where the column came under the pointer: a press beside it was on what did not change.
    setGuardAt(at && column && at.x >= column.left && at.x <= column.right && at.y >= column.top && at.y <= column.bottom ? at : null);
  }, [sideOpen]);
  const shield = guardAt ? (
    <div
      className={styles.columnShield}
      aria-hidden="true"
      data-column-shield
      style={vars({ '--gx': `${guardAt.x - 8}px`, '--gy': `${guardAt.y - 8}px` })}
      onMouseLeave={() => setGuardAt(null)}
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  ) : null;
  // The column closed: the next one opens on the look's own settings (FX2d's column, point 8 keeps the group only while it
  // stays open).
  useEffect(() => {
    if (!panelOpen) studio.setGroup('own');
  }, [panelOpen]);
  // Looks beside the panel while "Try another look with it" is open; it closes once nothing waits.
  const adding = st.adding && waiting && !over;
  useEffect(() => {
    if (st.adding && !waiting) studio.setAdding(false);
  }, [st.adding, waiting]);
  // The left column (FX10): one place and one width for Looks, the bar's panel and what is open. Shown, the picture and
  // the stack are always to its right; hidden by its button (kept on this device), it is away, and comes over the left
  // of the picture and the stack while something is open, which keep their boxes. It slides (point 3b).
  const leftShown = useDevice().leftPanel;
  const barShown = bar.open && cmd !== null;
  const colState: 'shown' | 'over' | 'away' = leftShown ? 'shown' : sideOpen || barShown ? 'over' : 'away';
  const columnEl = useRef<HTMLDivElement>(null);
  // A part's copy, kept by its Ghost as it unmounts; placed (or dropped) by the layout effect below, in the same commit.
  const ghost = useRef<HTMLElement | null>(null);
  // While the column slides at its button's press, the picture and the stack follow its edge; at the slide's end (its
  // transitions' end, as a state) they are laid out at once again, so a window resized later is not followed slowly.
  const [sliding, setSliding] = useState(false);
  // The chosen row's settings' head, where its menu button is drawn while the column is laid over the stack (S1).
  const [menuSlot, setMenuSlot] = useState<HTMLElement | null>(null);
  // The slide starts from where things were, a frame after the press (FLIP): the press's own frame (the new layout,
  // the stack laid out once at its new width) is drawn with everything where it was, and the slide then runs its whole
  // course. Started at the press, a slow device spent the slide's time on that frame and its first step landed near the
  // end, a jump (measured at a fourth of this machine's speed: the first step at 90%). The stack follows by its
  // transform, laid out once and not at each step; the picture is laid out and drawn at each width.
  // A press during a slide (or during its held first frame) starts the next from where everything is drawn at that
  // moment, to the new layout as laid out, untransformed (review 1, M1).
  const slideFrom = useRef<{ stack: number | null; pad: string; col: string } | null>(null);
  const upperEl = useRef<HTMLDivElement>(null);
  const stackEl = () => document.querySelector<HTMLElement>('[data-studio] > section[data-stack]');
  const startSlide = useCallback(() => {
    const col = columnEl.current;
    // With motion reduced there is no slide: nothing is marked as sliding.
    if (!col || still()) return;
    // As drawn now: a running transition's values are what the computed style says, a held frame's are the held ones.
    slideFrom.current = { stack: stackEl()?.getBoundingClientRect().left ?? null, pad: upperEl.current ? getComputedStyle(upperEl.current).paddingLeft : '', col: getComputedStyle(col).transform };
    setSliding(true);
  }, []);
  useLayoutEffect(() => {
    const from = slideFrom.current;
    slideFrom.current = null;
    const stack = stackEl();
    const col = columnEl.current;
    const studioEl = col?.closest<HTMLElement>('[data-studio]');
    if (!from || !stack || !col || !studioEl) return;
    // The stack's new place as laid out: its offset in the studio (a transform, held or running, moves none of it).
    const laid = studioEl.getBoundingClientRect().left + studioEl.clientLeft + stack.offsetLeft;
    const dx = from.stack === null ? 0 : from.stack - laid;
    // What each had at the press, held by the studio's custom properties (Studio.module.css: --held-*), with the slide's
    // time at 0 s until it starts.
    const st = studioEl.style;
    st.setProperty('--dur-slide', '0s');
    st.setProperty('--held-stack', `translateX(${dx}px)`);
    st.setProperty('--held-pad', from.pad);
    st.setProperty('--held-col', from.col);
    st.setProperty('--held-vis', 'visible');
    const letGo = () => {
      for (const k of ['--dur-slide', '--held-stack', '--held-pad', '--held-col', '--held-vis']) st.removeProperty(k);
    };
    // Let go, the slide runs from there; where nothing has anywhere to go (a press undone in its own held frame), no
    // transition starts and none will end, so the slide is over now.
    const release = () => {
      letGo();
      const moving = [upperEl.current, stack, col].some((e) =>
        e?.getAnimations?.().some((a) => a instanceof CSSTransition && (a.transitionProperty === 'padding-left' || a.transitionProperty === 'transform')),
      );
      if (!moving) setSliding(false);
    };
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(release);
    });
    return () => {
      cancelAnimationFrame(raf);
      letGo();
    };
  }, [leftShown]);
  useLayoutEffect(() => {
    const col = columnEl.current;
    const g = ghost.current;
    ghost.current = null;
    if (!col) return;
    if (colState !== 'away') return dropGhosts(col);
    if (g) {
      dropGhosts(col);
      col.appendChild(g);
    }
  });
  // On a light path the heading and the document's title follow the state (FX1, D11's whyHeading: lit, part, dark,
  // not known), as the panel's and the phone's do: the route's own name, "Why is X dark?", asked of a look that is
  // partly lit said it was dark (WP21).
  const heading = whyQuery !== null && claim.kind === 'ok' ? whyHeading(claim.why.name, claim.why) : title;
  useTitle(whyQuery !== null && claim.kind === 'ok' ? heading : null);

  // Loading: the studio's own shape in gray (the kit's shapes, as the phone's screens load), until the house and the site have come.
  if (house === undefined || mine === undefined || site === null) {
    return (
      <div className={styles.studio} data-studio data-loading>
        <Heading className={cx(text.d2, styles.hide)}>{heading}</Heading>
        <Shape kind="studio" site={site === null} />
      </div>
    );
  }

  return (
    <div
      className={styles.studio}
      data-studio
      data-trying={waiting || undefined}
      data-side={sideOpen && !bar.open ? (adding ? 'both' : 'settings') : 'looks'}
      data-column={sideOpen || undefined}
      data-bar={bar.open || undefined}
      data-left-panel={colState}
      data-sliding={sliding || undefined}
      onTransitionEnd={(e) => {
        const t = e.target as HTMLElement;
        if (sliding && t.parentElement === e.currentTarget && (e.propertyName === 'padding-left' || (e.propertyName === 'transform' && t.matches('section[data-stack]')))) setSliding(false);
      }}
      // What the stack needs (FX2b, SB5, SB2): the band above it has the rest, down to the house's floor.
      // While a panel is open the stack is as tall as what it draws and no taller (FX2d, SC3): its least height stands
      // only for the studio with Looks beside the house.
      style={vars({
        // The chosen row whole (FX2b-room's order, kept for the column): the other rows scroll; then the stack's least
        // rises to what the chosen row needs whole, down to the picture's floor of 280 px (the band's rule, Studio.module.css).
        ...(stackNeed ? { '--stack-content': `${stackNeed.content}px`, '--stack-row': `${stackNeed.row ?? 0}px`, '--stack-fixed': `${stackNeed.fixed}px`, ...(stackNeed.row !== null ? { '--stack-least': `max(20rem, ${stackNeed.row}px)` } : {}) } : {}),
        ...(bar.open && barNeed !== null ? { '--bar-need': `${barNeed}px` } : {}),
      })}
    >
      <div ref={upperEl} className={styles.upper}>
        <Heading className={cx(text.d2, styles.hide)}>{heading}</Heading>
        {/* The left column (FX10): the whole height of the studio, always in one place and of one width; Looks at rest,
            the bar's panel while the bar is open, else what is open (a look's settings, the light path, a light's card).
            Hidden by its button, it is drawn only while something is open, laid over the left of the picture and the
            stack, which keep their boxes. First in the Tab order, as it is first from the left. */}
        <div
          ref={columnEl}
          id={COLUMN_ID}
          className={styles.column}
          data-left-column={colState}
          onTransitionEnd={(e) => {
            // The slide out is over: what it carried goes (a press during it did what it would do after it).
            if (e.target === e.currentTarget && e.propertyName === 'transform') dropGhosts(e.currentTarget);
          }}
        >
            {barShown && cmd && (
              <div className={styles.columnPart} data-column-bar>
              <Ghost kept={ghost} column={columnEl} />
              <BarPanel
                bar={bar}
                model={cmd}
                words={barWords}
                why={barWhy}
                warm={barAct === 'put'}
                busy={barBusy || (barPut.current === bar.opening && barPut.current !== 0 && (put.kind === 'putting' || put.kind === 'checking'))}
                quiet={barQuiet}
                error={barError}
                notes={barNotes}
                nudge={tieNudge}
                sends={<Sends tryon={shown} site={site} />}
                dark={barDark}
                thumb={thumbFor}
                placeLine={placeLine}
                placeDots={placeDots}
                lookLine={lookLine}
                onPress={runBar}
                onNeed={setBarNeed}
              />
              </div>
            )}
            {/* Looks stays in the column while it is away (hidden, nothing open), so it slides back in as it was. */}
            {!barShown && (!sideOpen || adding) && (
              <div className={styles.columnPart} data-column-looks>
                <LooksPanel forName={forName} manage={routeName === 'looks-manage'} placeWhy={placeWhy} onTry={onTryLook} disabled={lights.live ? null : lights.reason} adding={adding} onDoneAdding={doneAdding} onEdit={editShow} onNew={newShow} only={match.route.name === 'looks' && match.query.only === 'shows' ? 'shows' : undefined} />
              </div>
            )}
            {panelOpen && subject && site && (
              // A look's settings (FX2d's column, now at the left: FX10). Kept, hidden, while the bar's panel, the light path,
              // a light's card or "Try another look with it" holds the column, and back as it was when that closes.
              <div className={styles.columnPart} hidden={over || barShown || adding} data-column-panel>
                <Ghost kept={ghost} column={columnEl} />
                {/* Hidden, the panel draws nothing on the house: its handles unmount, ending any press on them (review 3, N3). */}
                {/* One subject per panel (decision 31): the look's id for a look on the house and for its edit alike, a new
                    look's item otherwise (the bar's leftover too); another subject is another panel, with its own sender. */}
                <Subject {...panelSubject(subject)}>
                  <Panel subject={subject} site={site} tryon={shown} onHouse={onHouse} context={context} notDone={notDone} onClose={() => navigate(home(chosenSet))} putOnRef={putOnRef} menuSlot={setMenuSlot} house={{ el: bar.open || over ? null : overlay, stage: stageApi }} />
                </Subject>
              </div>
            )}
            {whyQuery !== null && (
              <div className={styles.columnPart} hidden={barShown} data-column-panel>
                <Ghost kept={ghost} column={columnEl} />
                <WhyPanel claim={claim} onClose={() => closeTo(chosenID ? pathTo('look', { look: chosenID }) : home(chosenSet))} />
              </div>
            )}
            {lightPixel !== null && lookup && (
              <div className={styles.columnPart} hidden={barShown} data-column-panel>
                <Ghost kept={ghost} column={columnEl} />
                <LightCard
                  pixel={lightPixel}
                  site={site}
                  look={lookup}
                  house={house.looks ?? []}
                  mine={changing(mine?.tryon?.looks)}
                  dimmers={dimmers}
                  onChoose={(p) => {
                    studio.setPlaces(one(p));
                    navigate(home(one(p)));
                  }}
                  onWhy={(strip) => navigate(pathTo('why-strip', { strip }))}
                  onClose={() => closeTo(home(chosenSet))}
                />
              </div>
            )}
        </div>
        <div ref={houseArea} className={styles.houseArea} data-try-frame={waiting || undefined} data-pointing={pointing ? '' : undefined} onDrop={onDrop} onDragOver={onDragOver}>
          {pointing && pointSays && pointing.x !== null && pointing.y !== null && (
            <span className={cx(text.m, styles.pointTag)} style={vars({ '--x': `${pointing.x}px`, '--y': `${pointing.y}px` })} role="status" data-point-tag data-point-does={pointSays.does}>
              {pointWords}
            </span>
          )}
          {/* What is chosen, said politely after each click, Enter, Shift click or Escape (FX7, I): the one place or the set. */}
          <p className={styles.hide} role="status" data-chosen-said>
            {chosenSaid}
          </p>
          {/* A chosen place whose lights are not all showing, where the choice is shown when Looks is not (S1, by the
              picture: a row's panel or the bar is open): its line and Why?, over the picture's corner. */}
          {placeWhy && forName && (sideOpen || bar.open) && !waiting && (
            <p className={cx(text.m, styles.placeWhyOver)} data-place-why-over>
              <span>{WORDS.placeSays(forName, placeWhy.words)}</span>{' '}
              {placeWhy.to && (
                <Link to={placeWhy.to} className={cx(styles.whyLink)} aria-label={WORDS.whyOf(forName)}>
                  {WORDS.why}
                </Link>
              )}
            </p>
          )}
          <HouseStage
            shell="desktop"
            fill
            show={show}
            // The model's layers, switched for this device (FX8).
            layersMenu
            // The key in one place whatever is open or tried on (FX10, point 4): from 1280 px over the picture's top right
            // corner, the hold chip under the cool label at the top left; under 1280 px under the picture, on one line
            // whatever it says, the chip at that line's start (over a picture that small it covered what was tried on):
            // the line is as tall at rest and trying on (review 1, M2: a try-on's key wrapped to a line more, and the
            // picture paid 30 px for it at 1024x768).
            keyStart={wide ? null : holdChip}
            keyOneLine={!wide}
            onFrame={
              waiting
                ? undefined
                : (rgb, ranges, s) => {
                    const c = litCount(rgb, ranges, s, strips?.strips);
                    setLit(litWords(c));
                    setLitIds((was) => (was && was.size === c.litIds.size && [...c.litIds].every((x) => was.has(x)) ? was : c.litIds));
                  }
            }
            keyExtra={
              walkStrip ? (
                <span className={cx(text.m, styles.count)} data-walk aria-live="polite">
                  {WORDS.walkOn(walkStrip.ladder?.find((r) => !r.strip)?.name ?? walkStrip.name, walkSays && lookup ? lookup.name(walkSays.place) : walkStrip.name)}
                </span>
              ) : !waiting && lit ? (
                <span className={cx(text.m, styles.count)} data-lit-count>
                  {lit}
                </span>
              ) : null
            }
            // The newest hand's mark (review 1, M2): the strip the keyboard walked to, while a key moved last; else what the
            // pointer would choose, add or take out (F), a column pointed at in the stack, and the walk's strip last.
            // Nothing is painted for what a click would choose (FX13: highlighted means selected); the words at the pointer say it.
            highlight={(walkLeads ? walkStrip?.place : null) ?? highlight ?? walkStrip?.place ?? null}
            // What is chosen, and only that: a set by its lights. The walk never stands in for a choice (review 1, M2).
            chosen={whyQuery ? (outline.length > 0 ? outline : null) : bar.open && reading?.place && reading.placeFrom === 'typed' ? reading.place.id : chosenSet ? (forPlace ?? chosenSpans) : null}
            keysLabel={WORDS.houseKeysDesk}
            // "Not wired yet" leads to the light path of those strips: the whole house's, which names them (S1).
            keyLinks={{ not_wired: pathTo('why-place', { place: everythingId }) }}
            // A click on a strip chooses that strip alone, and further clicks on it ever larger places (FX7, choice.ts);
            // with Shift it adds the strip or takes it out. Pressed and held, that light's card (D3a, "pointing at a
            // light for its card"), as the phone's press and hold opens its screen.
            onPick={(e) => {
              if (e.hold) return navigate(pathTo('light', { pixel: String(e.pixel) }));
              if (e.strip === null) missStrip(e.shift);
              else chooseStrip(e.strip, e.shift);
            }}
            onMiss={(e) => missStrip(e.shift)}
            // With no picture, a row of the places listed in its stead chooses that place, as a click on it would (S1).
            place={{ press: (id) => choosePlace(one(id)) }}
            onHoverStrip={(s) => {
              setHot(s === null || !model ? null : columnOfStrip(model.cols, s));
              // What a click would choose (FX2b, SB30; FX7): said by the pointer (pointSays), never painted (FX13).
              const at = s !== null ? stage.current?.stripPoints().points.find((q) => q.strip === s) : undefined;
              // The strip's middle, from the canvas's pixels to the house area's, where the name is said.
              const area = houseArea.current?.getBoundingClientRect();
              const canvas = houseArea.current?.querySelector('canvas')?.getBoundingClientRect();
              const off = area && canvas ? { x: canvas.left - area.left, y: canvas.top - area.top } : null;
              setPointing(s !== null ? { strip: s, x: at && off ? at.x + off.x : null, y: at && off ? at.y + off.y : null } : null);
              setWalkLeads(false);
            }}
            onReady={(api) => {
              stage.current = api;
              setStageApi(api);
            }}
            onOverlay={setOverlay}
          />
          {waiting && (
            // What a try-on says on the picture, together at its top left, under the key where the key is over the picture
            // (FX10, point 4): the cool label and the hold chip, drawn over the picture, move and resize nothing as a try-on
            // starts and ends. The chip took a line of its own in the key's line under the picture, and the label, at the
            // top left, ran into the key over the top right corner where the key is long.
            // The picture's note, all of it (data-house-label): a travel's label on the picture goes where it would be under it
            // (Handles.tsx), the hold chip as much as the words.
            <div className={styles.tryOver} data-try-over data-house-label>
              <p className={cx(text.m, holding ? styles.nowLabel : styles.coolLabel)}>
                <Icon name={holding ? 'home' : 'eye'} size={18} />
                {holding ? WORDS.whatsOnNow : WORDS.tryingOnHere}
              </p>
              {wide && <span className={styles.holdOver}>{holdChip}</span>}
            </div>
          )}
          {seed.ask && (
            <div className={styles.startError}>
              <SeedQuestion ask={seed.ask} trying={(shown?.looks ?? []).map((l) => l.name)} />
            </div>
          )}
          {(startError || seed.error || gone || rowError) && (
            <div className={styles.startError}>
              <Notice tone="bad" live>
                {startError ?? seed.error ?? rowError ?? WORDS.lookGone}
              </Notice>
            </div>
          )}
          {rowNote && !(startError || seed.error || gone || rowError) && (
            <div className={styles.startError} data-row-note>
              <Notice tone="cool" live>
                {rowNote}
              </Notice>
            </div>
          )}
        </div>
      </div>
      {sideOpen && shield}
      {slot &&
        cmd &&
        createPortal(
          <>
            <LeftToggle shown={leftShown} onSlide={startSlide} />
            <BarField bar={bar} model={cmd} onEnter={runBar} />
          </>,
          slot,
        )}
      {st.askSends && shown && site && (
        <SendsAsk
          // Another list is another question, seen again (B2).
          key={`${shown.version}`}
          tryon={shown}
          site={site}
          held={putOnReady(context) ? null : (lock ?? (edits.pending ? WORDS.waitForChange : WORDS.waitForIt))}
          putOnWords={WORDS.putOnHouse}
          onPutOn={() => {
            studio.setAskSends(false);
            // Opened by the bar's Enter, the bar's look is in the list: it goes on with the rest, and the bar finishes
            // as after its own Enter (B3). Cancel sends nothing: the bar and its look stay as they were.
            if (studio.get().bar.open) barPut.current = bar.opening;
            putOn(shown, false);
          }}
          onCancel={() => studio.setAskSends(false)}
        />
      )}
      {model && (
        <Stack
          model={model}
          chosen={chosenID}
          hot={hot}
          onHot={onHot}
          onChoose={onChoose}
          places={chosenSet?.targets ?? NO_PLACES}
          placeCols={placeCols}
          onPlace={stable.onPlace}
          onBarMenu={stable.onBarMenu}
          onWhy={stable.onWhy}
          work={work}
          dimmersButton={dimmersButton}
          onNeed={setStackNeed}
          // The other rows keep their height while a panel is open (FX2d's column: a row's change of height moved another
          // row's bar under the press that opened it; Astra's point).
          folded={false}
          // Beside the left column the stack is as it was beside FX2d's settings column, at rest too (FX10): one width, so
          // one arrangement of its title's row (one line, the key's marks as fit, the line's sentence the column's), and
          // nothing in it changes at a click on a look or a row.
          column={sideOpen || colState === 'shown'}
          // Laid over the stack's left, the column carries the chosen row's menu button in its head (review 1, S1).
          covered={colState === 'over'}
          menuAt={colState === 'over' && !barShown && !adding ? menuSlot : null}
        />
      )}
    </div>
  );
}
