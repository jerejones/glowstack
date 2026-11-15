// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The show editor (d-show, d-show-nested; slices T1, T2a, T2b), loaded
// only when a desktop opens a show (lazy, from the desktop shell). A show
// is a look that changes over time, so the editor is the studio with time
// added: the house twice (from the street and from the back), the
// timeline under it (show/Timeline.tsx), the transport on the picture,
// and the panel at the right with the one warm button at its foot.
//
// Both pictures draw the show's rehearsal, and the playhead reads its
// clock (show/playhead.ts): one clock, the server's, for both. Nothing but
// "Put the show on the house" reaches the house (show/send.ts says what
// each control sends).
//
// Decision 32: looking sends nothing. The show is drawn from this
// session's changes to it (mine.editing.shows) where there are any, else
// from the library's published view (the shows topic), else, for a new
// show, the empty one the editor makes itself; the first change makes the
// draft. Nothing is started when the editor opens and nothing cleaned up
// when it closes. Throwing a show's changes away is an end of private
// work, held by the ending lock (app/lock.ts). Both pictures draw the
// rehearsal feed of the show in view (watch.frames {show: "rehearsal",
// of}), so a draft or a rehearsal left behind changes nobody's picture.
//
// Keys go through the editor's one dispatcher and its column of the key
// table (show/useShowKeys.ts, studio/keys.ts): Space plays and pauses,
// Ctrl Z is the editor's undo, Delete and the arrows work the cue the
// keyboard is on, Escape lets go and then backs out of a show inside a
// show. Nothing is ever waiting here, so no key puts anything on.

import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useMine } from '../api/mine.ts';
import { useWorkshopTopic } from '../api/useTopic.ts';
import { useLink } from '../api/connection.ts';
import { onServerClock, serverNow } from '../api/serverClock.ts';
import type { LibraryLook, RehearsalClock, RehearsalState, ShowEditing, ShowEditOffers, ShowView, ShowViewAct, ShowViewCue } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { HouseStage } from '../app/HouseStage.tsx';
import { fixedKey } from '../app/keyRows.ts';
import type { KeyEntry } from '../house/states.ts';
import { useLights } from '../app/LightsGate.tsx';
import { Link } from '../app/Link.tsx';
import { lookRef } from '../app/lookRef.ts';
import type { Outcome } from '../api/commands.ts';
import { pressesWithin } from '../kit/press.ts';
import { ShareReason } from '../kit/control.tsx';
import { lockedFor, useLock } from '../app/lock.ts';
import { navigate } from '../app/router.ts';
import { pathTo, type Match } from '../app/routes.ts';
import { Heading, Message } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { useSite } from '../app/useSite.ts';
import { Button } from '../kit/Button.tsx';
import { Chip, ChipRow } from '../kit/Chip.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { Notice } from '../kit/Notes.tsx';
import { Menu } from '../kit/Overlays.tsx';
import { EditorSlot } from '../studio/editorSlot.ts';
import { LooksPanel } from '../studio/LooksPanel.tsx';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';
import text from '../styles/type.module.css';
import { ActPanel, CuePanel, Foot, ShowPanel, typedCommits } from './Panels.tsx';
import { actAt, msToEnd, showTime } from './playhead.ts';
import { baseOf, editsSettled, editsUnsettled, redoStep, undoStep, useEditsSent, useEditsUnsettled, useRootPresses, useShowCapped, useShowLine, useShowPresses } from './send.ts';
import { Subject } from '../kit/subject.ts';
import { changedIn, joinNames, openedOf, putOnGate, saveExpect, saveHeld, type ClosureView, type PutOnGate } from './closure.ts';
import { AroundRow } from './AroundRow.tsx';
import { RehearsalKey } from './RehearsalKey.tsx';
import { firstLength, lengthLine, playsOf } from './cue.ts';
import { inRowOf, movesOnOf } from './around.ts';
import { Timeline, type Chosen, type View, type TimelineKeys } from './Timeline.tsx';
import { clockText, cueNameFor, rowOf, rowsOf, spanOf, zooms, zoomStep, type RowDef } from './timeline.ts';
import { NEW_SHOW, SHOWS, showOfRoute, showPath } from './route.ts';
import { doneElsewhere, fitLabel, shares, undoControl, UNDO_WORDS, type UndoKind } from './undo.ts';
import { useShowKeys } from './useShowKeys.ts';
import { changesOf, saidOf, type CueSpot } from './said.ts';
import { nameSays, unnamed, type NameSays } from './name.ts';
import { formatTrail, inside, opened, outOf, parseTrail, type Step } from './trail.ts';
import { SHOW_WORDS as W } from './words.ts';
import styles from './ShowEditor.module.css';

/** How long a cue a look makes is, at first. */
const NEW_CUE = 10;
/** The least a show that never ends is first drawn across, so there is room after its first cue (FX4, T22). */
const NEW_SPAN = 60;
/** The rehearsal of a show with no slot of its own: drawn paused at 0:00, with no command (decision 32, item 7). */
const AT_START: RehearsalClock = { playing: false, at: 0, since: '', rate: 0, speed: 1, loop: false };
/** The editor's key, always (d-show): what is lit, and a strip not wired yet drawn as it will look. */
const EDITOR_KEY: readonly KeyEntry[] = ['lit', 'tried_on'];
/** The key's own words where the design gives them. */
const KEY_WORDS: Partial<Record<KeyEntry, string>> = { tried_on: W.shownAsItWillLook };

/**
 * emptyNew is the new show before its first change, which the editor makes itself (nothing publishes it: WP19b,
 * "For the editor", correction 3).
 */
function emptyNew(name: string, problem: string): View {
  return {
    show: NEW_SHOW, version: NEW_SHOW, draft: false, base: '', source: 'new', name, changed: false, unsaved: false,
    length: 0, length_set: 0, loop: false, hold: true, speed: 1, acts: [], cues: [], saved: null, drawn: '',
    problem: { text: problem }, contains: [], in: [],
  };
}

/** asView is a view with its lists never null (the wire's always are; the type allows null). */
const asView = (v: ShowView): View => ({ ...v, cues: v.cues ?? [], acts: v.acts ?? [] });


/** useServerNow is a reader of the server's time, renewed when the estimate moves. */
function useServerNow(): () => number {
  useSyncExternalStore(onServerClock, () => 0);
  return useCallback(() => serverNow(), []);
}

/**
 * The trail in the top bar (d-show-nested): Shows, the shows between (folded into one button of three dots that
 * opens a list of them), the show directly around, and the current name. A name cut keeps at least eight
 * characters (the CSS's min-width); when there is not room for that, the show around joins the dots too (review 1,
 * S5). The current name is cut last.
 */
function Trail({ steps, names, name, status }: { steps: readonly Step[]; names: (id: string) => string; name: string; status: string | null }) {
  const navRef = useRef<HTMLElement>(null);
  const [tight, setTight] = useState(false);
  const key = formatTrail(steps) + '|' + name;
  // Measured again whenever the room or the text's metrics change, also while already tight (review 2, S1): the
  // window's size (the room) and a hidden copy of the whole name (its size follows the text's size and font), never
  // what the cut itself changes, so measuring cannot feed itself.
  const wholeRef = useRef<HTMLSpanElement>(null);
  const [epoch, setEpoch] = useState(0);
  useLayoutEffect(() => {
    const again = () => setEpoch((n) => n + 1);
    let was = wholeRef.current?.offsetWidth ?? 0;
    const ro = new ResizeObserver(() => {
      const now = wholeRef.current?.offsetWidth ?? 0;
      if (now !== was) {
        was = now;
        again();
      }
    });
    if (wholeRef.current) ro.observe(wholeRef.current);
    window.addEventListener('resize', again);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', again);
    };
  }, []);
  useLayoutEffect(() => setTight(false), [key, epoch]);
  useLayoutEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const check = () => {
      if (el.scrollWidth > el.clientWidth + 1) setTight(true);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [key, tight, epoch]);
  const href = (i: number) => showPath(steps[i]?.show as string, i > 0 ? { in: formatTrail(steps.slice(0, i)) } : {});
  const shownOuter = tight ? -1 : steps.length - 1;
  // The current name is cut last: with the show around folded and the status gone, cut to what the bar holds, at
  // least three characters and "…" (its whole on hover and focus, as a title), never under the pair beside it.
  const currentRef = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState<number | null>(null);
  useLayoutEffect(() => setCut(null), [key, epoch]);
  useLayoutEffect(() => {
    const el = currentRef.current;
    const nav = navRef.current;
    if (!el || !nav || !tight) return;
    // The room it has: what the bar holds less what the rest of the trail takes; measured on a copy beside it.
    const room = nav.clientWidth - (nav.scrollWidth - el.offsetWidth);
    if (el.offsetWidth <= room) return;
    const probe = el.cloneNode() as HTMLSpanElement;
    probe.className = el.className + ' ' + (styles.probe ?? '');
    el.parentElement?.appendChild(probe);
    const chars = [...name];
    let n = chars.length - 1;
    // Down to three characters and "…" when the bar has no more room (FX4b review 1, S5: the pair beside it keeps its
    // least width, and the trail gives way to it).
    for (; n > 3; n--) {
      probe.textContent = chars.slice(0, n).join('').trimEnd() + '…';
      if (probe.offsetWidth <= room) break;
    }
    probe.remove();
    setCut(n);
  }, [key, tight, epoch]);
  const folded = steps.map((st, i) => ({ i, show: st.show })).filter((x) => x.i !== shownOuter);
  return (
    <nav ref={navRef} className={styles.trail} aria-label={W.showsAround}>
      {/* "Shows" goes to the studio with Looks on the shows (FX4, T35). */}
      <Link to={SHOWS()} className={cx(text.h, styles.crumb, styles.home)}>
        {W.shows}
      </Link>
      {folded.length > 0 && (
        <>
          <Icon name="right" size={18} className={styles.sep} />
          <span className={styles.dots} data-trail-more>
            <Menu label={W.more} title={W.showsAround} actions={folded.map((f) => ({ id: String(f.i), label: names(f.show) }))} onAction={(id) => navigate(href(Number(id)))} />
          </span>
        </>
      )}
      {shownOuter >= 0 && (
        <>
          <Icon name="right" size={18} className={styles.sep} />
          <Link to={href(shownOuter)} className={cx(text.h, styles.crumb, styles.cut)}>
            <span title={names(steps[shownOuter]?.show as string)}>{names(steps[shownOuter]?.show as string)}</span>
          </Link>
        </>
      )}
      <Icon name="right" size={18} className={styles.sep} />
      <span ref={currentRef} className={cx(text.h, styles.current)} title={name} aria-current="page" aria-label={cut !== null ? name : undefined}>
        {cut !== null ? [...name].slice(0, cut).join('').trimEnd() + '…' : name}
      </span>
      {status && !tight && <span className={cx(text.m, styles.saved)}>{status}</span>}
      <span ref={wholeRef} className={cx(text.h, styles.whole)} aria-hidden="true">
        {name}
      </span>
    </nav>
  );
}

/**
 * The editor's Undo and Redo, in the top bar where the house's stands everywhere else (FX4, T2 and T34; decision 35):
 * the server's offer for the show the editor was opened for (root), never the list's newest step, so an editor opened
 * for one show offers nothing of an unrelated one, and never falls through to the house's list. Its words say which
 * show a step changes whenever that is not the show in view (show/undo.ts). A press sends the step offered when it
 * went down (the kit runs the handler committed at the down). An undo or redo that changed a show other than the one
 * in view is said here, announced, with a way to open it, until this screen's next change.
 */
function EditorUndo({ offers, root, rootName, inView, reason, nameOf, pressRef, trailSlot }: { offers: ShowEditOffers | null; root: string; rootName: string; inView: string; reason: string | null; nameOf: (show: string) => string; pressRef: RefObject<UndoPresses | null>; trailSlot: HTMLElement | null }) {
  const [busy, setBusy] = useState<UndoKind | null>(null);
  const tipId = useId();
  // What a press said, and how many edits this screen had sent then: the next one ends it (it stays until the next
  // change, FX4 T2), the press's own included in the count it keeps.
  const [elsewhere, setElsewhere] = useState<{ text: string; show: string; at: number } | null>(null);
  const [refusal, setRefusal] = useState<{ text: string; at: number } | null>(null);
  const sentNow = useEditsSent();
  const press = (kind: UndoKind, step: string | null) => {
    if (!step) return;
    setBusy(kind);
    setRefusal(null);
    const p = kind === 'undo' ? undoStep(root, step) : redoStep(root, step);
    const at = sentNow + 1; // the press's own edit
    void p.then((o) => {
      setBusy(null);
      if (o.kind === 'done') setElsewhere(o.reply.item && o.reply.item !== inView ? { text: doneElsewhere(kind, o.reply.text, nameOf(o.reply.item)), show: o.reply.item, at } : null);
      else setRefusal(o.kind === 'refused' ? { text: o.fix ? `${o.text} ${o.fix}` : o.text, at } : null);
    });
  };
  // Its keys (Ctrl Z; Ctrl Shift Z, Ctrl Y) press these buttons, as the committed render has them: one path for the
  // result, the refusal, the line said and Open it (FX4, review 1, M2). Published at the commit, never in a render.
  useLayoutEffect(() => {
    const fire = (kind: UndoKind) => {
      const c = undoControl(kind, offers?.[kind], inView, rootName, nameOf);
      if (reason === null && c.why === null && c.step && busy === null) press(kind, c.step);
    };
    pressRef.current = { undo: () => fire('undo'), redo: () => fire('redo') };
  });
  useLayoutEffect(() => () => {
    pressRef.current = null;
  }, [pressRef]);
  // A Redo with nothing to redo is not drawn (the studio's rule); Undo always is.
  const controls = (['undo', 'redo'] as const).map((kind) => ({ kind, c: undoControl(kind, offers?.[kind], inView, rootName, nameOf) })).filter(({ kind }) => kind === 'undo' || offers?.redo);
  // The words fitted to their room (FX4b, TB3), worked out after layout: the room is the box less every control's own
  // parts (its mark, padding, an Open beside it) and the gaps; words are measured by a hidden line inside the first
  // control, in its own font. Done again when the box or a control changes size (the text's size) and when fonts load.
  // The fitted words never size the box (contain: inline-size), so the fit cannot follow itself.
  const box = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<{ fitted: string[]; least: number; of: string } | null>(null);
  const of = controls.map(({ c }) => c.words).join('\n');
  // What the drawn words still overflowed by, per control, for these words: taken off its share at the next fit (the
  // measure and the drawing can differ by a few px). Only grows, at most a few times, so the fit cannot swing.
  const slack = useRef<{ of: string; px: number[]; rounds: number }>({ of: '', px: [], rounds: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const labels = controls.map(({ c }) => c);
    const read = () => {
      const ones = [...el.querySelectorAll<HTMLElement>('[data-undo-one]')];
      const words = ones.map((one) => one.querySelector<HTMLElement>('[data-undo-words]'));
      const probe = el.querySelector<HTMLElement>('[data-undo-measure]');
      if (!probe || ones.length !== labels.length) return;
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      const chrome = ones.reduce((n, one, i) => n + one.offsetWidth - (words[i]?.offsetWidth ?? 0), 0) + gap * Math.max(ones.length - 1, 0);
      const room = Math.max(Math.floor(el.clientWidth - chrome), 0);
      const sizes = new Map<string, number>();
      const measure = (t: string) => {
        let w = sizes.get(t);
        if (w === undefined) {
          probe.textContent = t;
          w = probe.getBoundingClientRect().width;
          sizes.set(t, w);
        }
        return w;
      };
      if (slack.current.of !== of) slack.current = { of, px: labels.map(() => 0), rounds: 0 };
      // The words as drawn now: any of them fitted and still overflowing its box tells the next fit by how much.
      const over = words.map((w) => (w && w.scrollWidth > w.clientWidth + 0.5 ? w.scrollWidth - w.clientWidth : 0));
      if (over.some((x) => x > 0) && slack.current.rounds < 4 && fit?.of === of) {
        slack.current.px = slack.current.px.map((p, i) => p + Math.ceil(over[i] ?? 0));
        slack.current.rounds++;
      }
      const each = shares(labels.map((c) => measure(c.words)), room);
      // MARGIN: a measure of fractional width against a box of whole pixels (each side rounds its own way).
      const named = Math.ceil(labels.reduce((n, c, i) => n + Math.ceil(measure(fitLabel(c.label, 0, measure))) + MARGIN + (slack.current.px[i] ?? 0), 0) + chrome);
      const wordOf = (i: number) => (controls[i]?.kind === 'redo' ? UNDO_WORDS.redo : UNDO_WORDS.undo);
      const alone = Math.ceil(labels.reduce((n, _c, i) => n + Math.ceil(measure(wordOf(i))) + MARGIN, 0) + chrome);
      // The pair gives way before the trail does (FX4b review 2, R2-S5): the trail keeps at least "Shows" and the start
      // of the show's name. Where the room the trail and the pair share cannot hold that and the pair's labels at their
      // least, each button says its own word alone, what it takes back on its tip and in its spoken name. The shared
      // room is the two slots' widths together, which the choice made here does not change, so it cannot swing.
      const home = trailSlot?.querySelector<HTMLElement>('nav a');
      const em = trailSlot ? parseFloat(getComputedStyle(trailSlot).fontSize) || 16 : 16;
      const trailLeast = (home?.offsetWidth ?? 0) + TRAIL_NAME_EM * em;
      const shared = (trailSlot?.getBoundingClientRect().width ?? Infinity) + (el.parentElement?.getBoundingClientRect().width ?? el.clientWidth);
      const withNames = shared >= trailLeast + named + BAR_GAP;
      const fitted = withNames ? labels.map((c, i) => fitLabel(c.label, (each[i] ?? room) - MARGIN - (slack.current.px[i] ?? 0), measure)) : labels.map((_c, i) => wordOf(i));
      const least = withNames ? named : alone;
      probe.textContent = '';
      setFit((f) => (f && f.of === of && f.least === least && f.fitted.join('\n') === fitted.join('\n') ? f : { fitted, least, of }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    if (el.parentElement) ro.observe(el.parentElement);
    if (trailSlot) ro.observe(trailSlot);
    for (const one of el.querySelectorAll('[data-undo-one]')) ro.observe(one);
    document.fonts?.addEventListener('loadingdone', read);
    return () => {
      ro.disconnect();
      document.fonts?.removeEventListener('loadingdone', read);
    };
  });
  const fitted = fit && fit.of === of ? fit.fitted : controls.map(({ c }) => c.words);
  const least = fit && fit.of === of ? fit.least : 0;
  const said = elsewhere && elsewhere.at >= sentNow ? elsewhere : null;
  const refused = !said && refusal && refusal.at >= sentNow ? refusal : null;
  return (
    <span ref={box} className={styles.undo} style={vars({ '--least': `${least}px` })} data-editor-undo>
      {controls.map(({ kind, c }, i) => (
        // One line, never wrapping, so the top bar keeps its height (FX4, T32): cut, the show's name first, and said
        // whole on its tip, with why it cannot be pressed, while the pointer is over it or the keyboard is on it. The
        // tip is the disabled button's reason (ShareReason: its description, review 2's sweep).
        <span key={kind} className={styles.undoOne} data-undo-one>
          <ShareReason id={`${tipId}-${kind}`}>
            <Button
              tone="quiet"
              size="sm"
              icon={kind === 'undo' ? 'undo' : 'redo'}
              label={c.spoken}
              busy={busy === kind}
              disabled={reason ?? c.why}
              reasonElsewhere
              onPress={() => press(kind, c.step)}
            >
              {/* Fitted to its share (undo.ts, fitLabel): a name cut in its middle, never the verb or what was done. */}
              <span className={styles.undoWords} data-undo-words>
                {fitted[i]}
              </span>
              {/* The fit's measure, in this button's own font: never seen or heard. */}
              {i === 0 && <span className={styles.undoMeasure} aria-hidden="true" data-undo-measure />}
            </Button>
          </ShareReason>
          <span id={`${tipId}-${kind}`} className={styles.undoFull} aria-hidden="true" data-undo-full>
            {c.spoken}
            {(reason ?? c.why) && (reason ?? c.why) !== c.spoken && <span className={styles.undoWhy}>{reason ?? c.why}</span>}
          </span>
          {c.open && (
            <Button tone="quiet" size="sm" onPress={() => navigate(showPath(c.open!.show))}>
              {c.open.words}
            </Button>
          )}
        </span>
      ))}
      {/* What a press did to another show, or why it was refused: under the bar, never in it (T32), until the next change. */}
      {(said || refused) && (
        <span className={cx(text.m, styles.undoSaid)} role="status" data-undo-said>
          {said ? said.text : refused?.text}
          {said && (
            <>
              {' · '}
              <Link to={showPath(said.show)}>{UNDO_WORDS.openIt}</Link>
            </>
          )}
        </span>
      )}
    </span>
  );
}

/** The timeline as it was, for a show just saved under a new address (FX4b, TB25): keyed by its new id, taken once. */
const CARRIED = new Map<string, { scale: number; zoom: number; left: number; top: number }>();

/** The px each fitted label keeps in hand (EditorUndo): the measure is fractional, the boxes whole pixels. */
const MARGIN = 3;

/** The trail's least beyond its "Shows": a separator and the show's name's first characters and "…", in em (R2-S5). */
const TRAIL_NAME_EM = 4.5;

/** The bar's gap between the trail's slot and the pair's (studio/DesktopShell.module.css, .top's gap). */
const BAR_GAP = 12;

/** What the editor's Undo and Redo keys press: the top bar's own buttons (EditorUndo). */
interface UndoPresses {
  undo: () => void;
  redo: () => void;
}

/** The moment of the rehearsal, and its act, drawn each frame by itself (the rest of the editor does not redraw for it). */
function Now({ timeNow, acts, of }: { timeNow: () => number; acts: readonly ShowViewAct[]; of: string }) {
  const [t, setT] = useState(0);
  useEffect(() => {
    let raf = 0;
    let last = -1;
    const tick = () => {
      const now = Math.floor(timeNow() * 10) / 10;
      if (now !== last) {
        last = now;
        setT(now);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [timeNow]);
  const i = actAt(acts, t);
  return (
    <>
      <span className={cx(text.h, styles.now)} data-now>
        {clockText(t, true)}
      </span>
      {of && <span className={cx(text.m, styles.of)}>{of}</span>}
      {/* Always there, its width fixed, so the transport keeps its width as an act's name comes and goes (FX4, T45). */}
      <span className={cx(text.m, styles.actNow)} data-act-now>
        {i >= 0 ? acts[i]?.name : ''}
      </span>
    </>
  );
}

/** One of this screen's copies, under the cap's refusal: its name, whether it has changes, and its Throw away. */
function CopyRow({ name, unsaved, version, reason }: { name: string; unsaved: boolean; version: string; reason: string | null }) {
  const presses = useShowPresses('');
  return (
    <li className={styles.copy}>
      <span className={text.m}>
        {name} · {unsaved ? W.notSaved : W.saved}
      </span>
      <Button tone="quiet" size="sm" icon="x" disabled={reason} onPress={() => void presses.discard(version)}>
        {W.throwAway}
      </Button>
    </li>
  );
}

export default function ShowEditor({ title, match }: { title: string; match: Match }) {
  const mine = useMine();
  // The library's shows. A new socket's first message has only the default topics, so between a reconnect and the
  // watch that names this one it is missing: the editor keeps drawing what it last had (the gate marks it stale),
  // rather than falling back to its loading shape and losing what is open.
  const fresh = useWorkshopTopic('shows');
  const lastShows = useRef(fresh);
  const shows = fresh ?? lastShows.current;
  useLayoutEffect(() => {
    if (fresh !== undefined) lastShows.current = fresh; // what it last had, kept from its commit (decision 34)
  });
  const library = useTopic('looks');
  const site = useSite();
  const lights = useLights();
  const lock = useLock();
  const id = showOfRoute(match.params.show ?? '');
  const steps = useMemo(() => parseTrail(match.query.in), [match.query.in]);
  const reason = lights.live ? lock : lights.reason;
  const editing = mine?.editing ?? null;
  // A show as this screen draws it: its changes here, else the library's, else (the new show) the empty one.
  const viewOf = useCallback(
    (show: string): View | null => {
      const v = editing?.shows?.find((x) => x.show === show) ?? shows?.shows?.find((x) => x.show === show) ?? null;
      if (v) return asView(v);
      return show === NEW_SHOW ? emptyNew(W.newShow, W.noCues) : null;
    },
    [editing, shows],
  );

  if (mine === undefined || shows === undefined || library === undefined || site === null) {
    return (
      <div className={styles.editor} data-show-editor data-loading>
        <Heading className={styles.hide}>{title}</Heading>
        <Shape kind="editor" site={site === null} />
      </div>
    );
  }
  const view = viewOf(id);
  if (!view) return <Message title={W.notFound} line={id} to="" action="Back to the studio" shell="desktop" />;
  // One instance per show (decision 31): another show is another editor, its stage, its senders and its panels.
  // One instance per show (decision 31): the show the editor was opened for (root: what Save keeps and Put on puts
  // on) and the show in view (everything the editor changes), each a subject; another show is another editor.
  return (
    <Subject kind="root" id={opened(steps, id)}>
      <Subject kind="show" id={id}>
        <Editing draft={view} steps={steps} title={title} reason={reason} live={lights.live ? null : lights.reason} editing={editing} rehearsal={mine.rehearsal ?? null} viewOf={viewOf} />
      </Subject>
    </Subject>
  );
}

function Editing({ draft, steps, title, reason, live, editing, rehearsal, viewOf }: {
  draft: View;
  steps: readonly Step[];
  title: string;
  reason: string | null;
  live: string | null;
  editing: ShowEditing | null;
  rehearsal: RehearsalState | null;
  viewOf: (show: string) => View | null;
}) {
  const site = useSite();
  const library = useTopic('looks');
  const slots = useContext(EditorSlot);
  const line = useShowLine();
  const capped = useShowCapped();
  const [chosen, setChosen] = useState<Chosen>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  // A show just saved under a new address keeps the timeline as it was (FX4b, TB25): its scale, zoom and scroll,
  // carried across the move and taken once.
  const [carried] = useState(() => {
    const c = CARRIED.get(draft.show) ?? null;
    CARRIED.delete(draft.show);
    return c;
  });
  const [zoom, setZoom] = useState(carried?.zoom ?? 1);
  const zoomWhyId = useId();
  const [room, setRoom] = useState(800);
  // The span the zoom is relative to (FX4, T22): the show's when the editor opened (a new or empty show's, a minute at
  // least, so there is room after its first cue), changed only by a fit; a cue added past the end scrolls, never squeezes.
  const showSpan = spanOf(draft.length, draft.cues, draft.acts);
  const [scale, setScale] = useState(() => carried?.scale ?? Math.max(showSpan, draft.length > 0 ? 0 : NEW_SPAN));
  useLayoutEffect(() => {
    if (!carried) return;
    const sc = editorRef.current?.querySelector<HTMLElement>('[data-scroller]');
    if (sc) {
      sc.scrollLeft = carried.left;
      sc.scrollTop = carried.top;
    }
  }, [carried]);
  const scaleNow = useRef({ scale, zoom });
  useLayoutEffect(() => {
    scaleNow.current = { scale, zoom };
  });
  const wholeInView = showSpan <= scale + 1e-6;
  // The zoom's two ends, for its disabled states (FX4, T57).
  const zoomLimits = useMemo(() => {
    const all = zooms(room, scale);
    return [all[0] ?? 1, all[all.length - 1] ?? 1] as const;
  }, [room, scale]);
  // Zoom out, at its widest with the show grown past the view: fits the whole show again (the one way the scale moves).
  const zoomOut = () => {
    if (zoom <= zoomLimits[0] && !wholeInView) {
      setScale(showSpan);
      setZoom(1);
    } else setZoom((z) => zoomStep(room, scale, z, -1));
  };
  const [looksOpen, setLooksOpen] = useState(draft.cues.length === 0);
  const [row, setRow] = useState('everything');
  // What each picture's key holds, as it draws it (only the site's conditions are read from it).
  const [seen, setSeen] = useState<{ street: readonly KeyEntry[]; back: readonly KeyEntry[] }>({ street: [], back: [] });
  const belowRef = useRef<HTMLDivElement>(null);
  const streetRef = useRef<HTMLElement>(null);
  const backRef = useRef<HTMLElement>(null);
  const onStreetKey = useCallback((k: readonly KeyEntry[]) => setSeen((s) => ({ ...s, street: k })), []);
  const onBackKey = useCallback((k: readonly KeyEntry[]) => setSeen((s) => ({ ...s, back: k })), []);
  const keysRef = useRef<TimelineKeys | null>(null);
  // The show every command of this editor is about (send.ts's ShowRef): its id is the subject everything is keyed by.
  // The presses of the show in view and of the opened show, from their subjects (send.ts).
  const presses = useShowPresses(baseOf(draft));
  const rootPresses = useRootPresses();
  const now = useServerNow();

  const rows: RowDef[] = useMemo(() => (site ? rowsOf(site, W.everything) : []), [site]);
  const rowDef = rows.find((r) => r.id === row) ?? rows[0];
  // A chosen cue or act that is gone (undone, taken out) lets go.
  const chosenCue = chosen?.kind === 'cue' ? (draft.cues.find((c) => c.key === chosen.key) ?? null) : null;
  const chosenAct = chosen?.kind === 'act' ? (draft.acts.find((a) => a.key === chosen.key) ?? null) : null;
  useEffect(() => {
    if (chosen && !chosenCue && !chosenAct) setChosen(null);
  }, [chosen, chosenCue, chosenAct]);

  // The playhead's moment now, from the rehearsal clock as the server last said it.
  // The slot's clock while the session's rehearsal is of this show; else this show paused at 0:00, as its feed draws it.
  const mineSlot = rehearsal?.show === draft.show ? rehearsal : null;
  const clock = mineSlot?.clock ?? AT_START;
  const clockRef = useRef({ clock, length: mineSlot?.length ?? draft.length, loop: draft.loop });
  useLayoutEffect(() => {
    clockRef.current = { clock, length: mineSlot?.length ?? draft.length, loop: draft.loop };
  });
  // While the link is not live the pictures are frozen at their last frame, so the playhead holds where it was when
  // the link went, and carries on from the server's clock when it is back (review 1, S6).
  const link = useLink();
  const linkLive = link.kind === 'open';
  const heldAt = useRef<number | null>(null);
  const timeNow = useCallback(() => {
    if (heldAt.current !== null) return heldAt.current;
    const d = clockRef.current;
    return showTime(d.clock, d.length, d.loop, now());
  }, [now]);
  useLayoutEffect(() => {
    if (linkLive) heldAt.current = null;
    else if (heldAt.current === null) {
      const d = clockRef.current;
      heldAt.current = showTime(d.clock, d.length, d.loop, now());
    }
  }, [linkLive, now]);
  // At the end of a show that does not loop the clock still runs, held there: the transport offers Play, which starts
  // the show again (FX4, T56). Told when the line reaches the end, from the server's clock as last said.
  const [ended, setEnded] = useState(false);
  const endLength = mineSlot?.length ?? draft.length;
  useEffect(() => {
    const ms = msToEnd(clock, endLength, draft.loop, now());
    setEnded(ms === 0);
    if (!ms) return;
    const t = setTimeout(() => setEnded(true), ms);
    return () => clearTimeout(t);
  }, [clock, endLength, draft.loop, now]);
  const playing = clock.playing && !ended;
  const playOrPause = () => presses.transport(ended ? { at: 0, play: true } : { play: !playing });

  // A show's own length, as this screen draws it (its changes here, else the library's).
  const showLength = useCallback((sid: string): number | null => viewOf(sid)?.length ?? library?.shows?.find((s) => s.id === sid)?.length ?? null, [viewOf, library]);
  // Stable while the shows are, so the timeline's layout is not made again for nothing.
  const playsFor = useCallback((c: ShowViewCue): string | null => (c.is_show ? playsOf(c, showLength(c.pattern)) : null), [showLength]);
  const libLook = (lookId: string): LibraryLook | null => library?.looks?.find((l) => l.id === lookId) ?? null;
  const contains = (l: LibraryLook): string | null => {
    if (!l.show) return null;
    const s = library?.shows?.find((x) => x.id === l.pattern);
    const me = draft.show;
    if (!me || !s) return null;
    return s.id === me || (s.contains ?? []).includes(me) ? W.containsThis : null;
  };
  // A look pressed in Looks (addCue) or dropped on a row (dropLook: the browser's drag, one completed action at its
  // drop, decision 29's addendum): a new cue at that moment on that row's place.
  const add = (look: LibraryLook, at: number, r: RowDef | undefined, dropped = false) => {
    if (contains(look)) return;
    const what = lookRef(look);
    const name = cueNameFor(look.name, draft.cues.map((c) => c.name));
    // A show placed in a show plays all of itself at first (FX4, T17), when it has a length of its own.
    const args = { ...what, name, at: Math.round(at * 10) / 10, for: firstLength(look.show ? showLength(look.pattern) : null, NEW_CUE), place: r?.place ?? '' };
    void (dropped ? presses.dropLook(args) : presses.addCue(args)).then((o) => {
      if (o.kind === 'done' && o.reply.item) setChosen({ kind: 'cue', key: o.reply.item });
    });
  };
  const open = (cue: ShowViewCue) => {
    // Navigation, and nothing sent: the trail carries the cue it was opened from (one show can be used twice).
    navigate(showPath(cue.pattern, { in: formatTrail(inside(steps, draft.show, cue.key)) }));
  };
  const backOut = () => {
    const out = outOf(steps);
    if (!out) return;
    navigate(showPath(out.show, out.steps.length ? { in: formatTrail(out.steps) } : {}));
  };
  // The show the editor was opened for (the root): Save keeps its closure, and Put on puts it on (closure.ts).
  const rootId = opened(steps, draft.show);
  const names = (sid: string) => viewOf(sid)?.name ?? library?.shows?.find((s) => s.id === sid)?.name ?? sid;
  const closureOf = (show: string): ClosureView | null => viewOf(show);
  // A root this screen has no view of is its own state (review 2, S4): never the show in view in its place; Save and
  // Put on wait, saying what is gone.
  const openedShow = openedOf(rootId, draft, closureOf);
  const root = openedShow.gone ? null : openedShow.view;
  const rootGone = openedShow.gone ? W.rootGone(names(rootId)) : null;
  const changed = root ? changedIn(root, closureOf) : [];
  // Save never gets ahead of this screen's own work (review 2, M1): while an edit is on its way or a drag is held it
  // waits, saying why; at the press it asks again, and names the closure as last drawn (a ref: the press may have
  // gone down on an earlier render), so what it keeps is what the person sees.
  const unsettled = useEditsUnsettled();
  // FX4b, TB22: a change to the timeline made from the keyboard is said in the editor's status region (said.ts): a
  // key on a cue (its arrows, Delete), Enter on a look in Looks, Ctrl Z or Ctrl Shift Z / Ctrl Y notes the cues as
  // they were; once no arrow is held and the cues have changed, the change is said, once.
  const spots = useMemo(() => draft.cues.map((c) => ({ key: c.key, name: c.name, at: c.at, row: site ? (rows.find((r) => r.id === rowOf(site, c.place))?.name ?? '') : '' })), [draft.cues, rows, site]);
  const spotsRef = useRef(spots);
  useLayoutEffect(() => {
    spotsRef.current = spots;
  });
  const intent = useRef<{ by: 'key' | 'undo' | 'redo'; before: CueSpot[] } | null>(null);
  const arrowHeld = useRef(false);
  const [keySaid, setKeySaid] = useState('');
  const sayIfDone = useCallback(() => {
    const i = intent.current;
    if (!i || arrowHeld.current) return;
    const changes = changesOf(i.before, spotsRef.current);
    if (!changes.length) return;
    intent.current = null;
    setKeySaid(saidOf(changes, i.by));
  }, []);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const by = mod && k === 'z' ? (e.shiftKey ? 'redo' : 'undo') : mod && k === 'y' ? 'redo' : null;
      const onCue = !!t?.closest('[data-show-part=cue]') && (e.key.startsWith('Arrow') || e.key === 'Delete' || e.key === 'Backspace');
      const onLook = !!t?.closest('[data-panel=looks] [data-look]') && (e.key === 'Enter' || e.key === ' ');
      if (!by && !onCue && !onLook) return;
      if (t?.closest('[data-typed-field]')) return;
      const kind = by ?? 'key';
      if (!intent.current || intent.current.by !== kind) intent.current = { by: kind, before: spotsRef.current };
      if (onCue && e.key.startsWith('Arrow')) arrowHeld.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (!e.key.startsWith('Arrow') || !arrowHeld.current) return;
      arrowHeld.current = false;
      sayIfDone();
    };
    document.addEventListener('keydown', down, true);
    document.addEventListener('keyup', up, true);
    return () => {
      document.removeEventListener('keydown', down, true);
      document.removeEventListener('keyup', up, true);
    };
  }, [sayIfDone]);
  useEffect(() => sayIfDone(), [spots, sayIfDone]);
  // Ctrl S (Cmd S) presses the foot's Save (FX4, T21), from anywhere in the editor. In a typed field it first applies
  // what is typed there and waits for the draft to have it, or saves nothing and the field says why (review 1, M1).
  const saveKey = useRef<(() => void) | null>(null);
  const ctrlS = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    ctrlS.current = () => {
      const el = document.activeElement?.closest('[data-typed-field]');
      const commit = el ? typedCommits.get(el) : undefined;
      if (!commit) {
        saveKey.current?.();
        return;
      }
      void commit()
        .then((ok) => (ok ? editsSettled().then(() => true) : false))
        .then((ok) => {
          if (ok) saveKey.current?.();
        });
    };
  });
  // Its Undo and Redo keys press the top bar's buttons (FX4, review 1, M2).
  const undoPress = useRef<UndoPresses | null>(null);
  const shownRef = useRef({ changed, root });
  useLayoutEffect(() => {
    shownRef.current = { changed, root };
  });
  const save = {
    words: changed.length ? W.saves(joinNames(changed.map((v) => v.name))) : null,
    held: rootGone ?? saveHeld({ lock: null, unsettled, pressing: false }, W.waitToSave),
    heldElsewhere: rootGone !== null,
    run: (name?: string): Promise<Outcome> => {
      const { changed: now, root: r } = shownRef.current;
      const why = r === null ? rootGone : saveHeld({ lock: lockedFor(), unsettled: editsUnsettled(), pressing: !!editorRef.current && pressesWithin(editorRef.current) }, W.waitToSave);
      if (why || r === null) return Promise.resolve({ kind: 'refused', code: 'wait', text: why ?? '' });
      // Save as a new show names the opened show too, changed or not.
      const shown = name && !now.some((v) => v.show === rootId) ? [...now, r] : now;
      return rootPresses.save(saveExpect(shown), name).then((o) => {
        // Kept as a new show: the editor goes to it. An ordinary save keeps the editor where it is.
        if (o.kind === 'done' && name && o.reply.look) {
          const sc = editorRef.current?.querySelector<HTMLElement>('[data-scroller]');
          CARRIED.set(o.reply.look, { ...scaleNow.current, left: sc?.scrollLeft ?? 0, top: sc?.scrollTop ?? 0 });
          navigate(showPath(o.reply.look), { replace: true });
        }
        return o;
      });
    },
  };
  const gate: PutOnGate = root ? putOnGate(root, closureOf) : { ok: false, why: { kind: 'gone', show: names(rootId) } };
  // FX4b, TB20, TB15 (name.ts): what the Name field says, and the first Save of a show never named asking once.
  const [askedName, setAskedName] = useState<string | null>(null);
  const asked = askedName === draft.show;
  const taken = useMemo(() => (library?.looks ?? []).filter((l) => l.id !== draft.show && l.id !== (draft.source === 'new' ? '' : draft.show)).map((l) => l.name), [library, draft.show, draft.source]);
  const nameSaid = nameSays({ name: draft.name, source: draft.source, asked, taken });
  const [focusName, setFocusName] = useState(0);
  useLayoutEffect(() => {
    if (!focusName) return;
    const field = editorRef.current?.querySelector<HTMLInputElement>('[data-panel=show] [data-name-field] input');
    field?.focus();
    field?.select();
  }, [focusName]);
  // Asked once, before the first save of a show still under the placeholder: the keyboard to Name, its words chosen.
  const askName = (): boolean => {
    if (asked || !unnamed(draft)) return false;
    setAskedName(draft.show);
    setChosen(null);
    setLooksOpen(false);
    setFocusName((n) => n + 1);
    return true;
  };
  // The show directly around, as this screen draws it, and the step that opened this one from it.
  const outerStep = steps.at(-1) ?? null;
  const outerShow = outerStep ? viewOf(outerStep.show) : null;
  // The row "The show around" is the row the opened cue plays in, and where that block is shorter than this show the
  // timeline marks the moment the show around moves on (review 2, S5; around.ts).
  const around = useMemo(() => {
    if (!outerShow || !outerStep || !site) return null;
    const rowOfCue = (c: { place: string }) => rowOf(site, c.place);
    const cue = outerShow.cues.find((c) => c.key === outerStep.cue) ?? null;
    const outerSpan = spanOf(outerShow.length, outerShow.cues.map((c) => ({ key: c.key, name: c.name, at: c.at, end: c.end, fadeIn: 0, fadeOut: 0, place: c.place })), []);
    return {
      cues: inRowOf(outerShow.cues, outerStep.cue, rowOfCue),
      rowName: rows.find((r) => r.id === (cue ? rowOfCue(cue) : 'everything'))?.name ?? W.everything,
      movesOn: movesOnOf(cue, outerSpan, draft.length),
    };
  }, [outerShow, outerStep, site, rows, draft.length]);

  useShowKeys(
    () => ({ chosen: chosen !== null, showCue: chosenCue?.is_show === true && document.activeElement?.getAttribute('data-show-part') === 'cue' && document.activeElement.getAttribute('data-cue') === chosenCue.key, inner: steps.length > 0, typing: !!document.activeElement?.closest('[data-typing]') }),
    {
      play: () => {
        if (reason === null && !draft.problem) void playOrPause();
      },
      // Ctrl Z, and Ctrl Shift Z or Ctrl Y: the top bar's Undo and Redo pressed, the step each offers (decision 35).
      undo: () => undoPress.current?.undo(),
      redo: () => undoPress.current?.redo(),
      unchoose: () => setChosen(null),
      backOut,
      remove: (e) => {
        const key = (e.target as Element | null)?.getAttribute?.('data-cue');
        if (key && reason === null) void presses.removeCue(key).then((o) => o.kind === 'done' && setChosen(null));
      },
      nudge: (e) => {
        const el = document.activeElement;
        if (el && reason === null) keysRef.current?.nudge(el, e);
      },
      seek: (e) => {
        const dt = e.key === 'ArrowRight' ? (e.shiftKey ? 10 : 1) : e.key === 'ArrowLeft' ? (e.shiftKey ? -10 : -1) : 0;
        if (dt && reason === null && !draft.problem) keysRef.current?.seek(dt);
      },
      open: () => chosenCue && open(chosenCue),
    },
    ctrlS,
  );

  const status = draft.unsaved ? W.notSaved : draft.source === 'new' ? null : W.saved;
  // Where a change here shows: every show it is in, and Looks (a show is a look).
  const inLooks = library?.looks?.some((l) => l.id === draft.show) ?? false;
  const usedIn = W.inShows((draft.in ?? []).length, inLooks);
  const cueAct = chosenCue ? (draft.acts[actAt(draft.acts, chosenCue.at)]?.name ?? null) : null;
  // An empty show's transport says one thing (FX4, T41).
  const disabledPlay = reason ?? (draft.cues.length === 0 ? W.noCuesYet : draft.problem ? draft.problem.text : null);
  const speeds = [0.5, 1, 2];
  // One key for both pictures (FX4, T28, T53): "Lit" and "Not wired yet, shown as it will look" in fixed places, then
  // the site's own conditions either picture draws; never what happens to be lit now.
  const covered = useCovered(belowRef, streetRef, backRef);
  const keyNow = fixedKey(EDITOR_KEY, [...seen.street, ...seen.back]);
  // The same entries are the same key: its line measures again only when they change.
  const key = useMemo(() => keyNow, [keyNow.join(' ')]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={editorRef} className={styles.editor} data-show-editor data-show={draft.show} data-version={draft.version} data-draft={draft.draft || undefined}>
      <Heading className={styles.hide}>{title}</Heading>
      {/* The editor's status region for what a key did to the timeline (FX4b, TB22): heard, not drawn. */}
      <p className={styles.hide} role="status" data-editor-said>
        {keySaid}
      </p>
      {slots.trail && createPortal(<Trail steps={steps} names={names} name={draft.name} status={status} />, slots.trail)}
      {slots.undo && createPortal(<EditorUndo offers={editing?.offers?.[rootId] ?? null} root={rootId} rootName={names(rootId)} inView={draft.show} reason={reason} nameOf={names} pressRef={undoPress} trailSlot={slots.trail} />, slots.undo)}
      <div className={styles.upper}>
        <div className={styles.houses} data-rehearsal>
          <p className={cx(text.m, styles.coolLabel)} data-rehearsing>
            <Icon name="eye" size={18} />
            {W.rehearsing}
          </p>
          {/* The stage is one subject, the show (decision 31): another show is another stage. */}
          <div className={styles.pair}>
            {/* What this screen draws over each picture, in CSS px (review 1, S1): at the bottom the transport, the key
                and the note; at the top the chip and the picture's caption. The stage fits the house in what is left
                (HS3's covered), and the figure says the same figure for the reads. */}
            <figure ref={streetRef} className={styles.view} data-covered={coveredSaid(covered.street)}>
              <figcaption className={cx(text.cap, styles.caption)}>{W.fromStreet}</figcaption>
              <HouseStage shell="desktop" fill show="rehearsal" of={draft.show} keyLine={false} cornerReset home="lights" covered={covered.street} label={W.streetLabel} onKey={onStreetKey} />
            </figure>
            <figure ref={backRef} className={styles.view} data-covered={coveredSaid(covered.back)}>
              <figcaption className={cx(text.cap, styles.caption)}>{W.fromBack}</figcaption>
              <HouseStage shell="desktop" fill show="rehearsal" of={draft.show} keyLine={false} cornerReset home="lights" covered={covered.back} label={W.backLabel} side="back" onKey={onBackKey} />
            </figure>
          </div>
          <div ref={belowRef} className={styles.below}>
          <div className={styles.transport} data-transport>
            <IconButton icon="prev" label={W.stepBack} disabled={disabledPlay} reasonElsewhere onPress={() => void presses.transport({ step: -1 })} />
            <IconButton icon={playing ? 'pause' : 'play'} label={playing ? W.pause : W.play} filled disabled={disabledPlay} reasonElsewhere onPress={() => void playOrPause()} />
            <IconButton icon="next" label={W.stepOn} disabled={disabledPlay} reasonElsewhere onPress={() => void presses.transport({ step: 1 })} />
            {/* A show with no cues: the transport says one thing, "No cues yet", and nothing of its length (FX4b, TB32). */}
            <Now timeNow={timeNow} acts={draft.acts} of={draft.cues.length ? W.of(draft.length) : ''} />
            {/* The transport's one reason, when it cannot move (no cues yet, the link lost): said once, not under each control. */}
            {disabledPlay && (
              <span className={cx(text.m, styles.transportWhy)} data-transport-why>
                {disabledPlay}
              </span>
            )}
            {/* Under 1280 px the pair's words are short, under one visible label (choice 6, b): the transport stays one line. */}
            {draft.cues.length > 0 && (
            <>
            <span className={cx(text.m, styles.narrow, styles.rehearsalLabel)} aria-hidden="true">
              {W.rehearsalLabel}
            </span>
            <Button tone="quiet" size="sm" icon={clock.loop ? 'check' : 'loop'} disabled={disabledPlay} reasonElsewhere onPress={() => void presses.transport({ loop: !clock.loop })} label={W.loopsRehearsal(clock.loop)}>
              <span data-on={clock.loop || undefined} data-loop-said>
                <span className={styles.wide}>{W.loopsRehearsal(clock.loop)}</span>
                <span className={styles.narrow}>{W.loopsShort(clock.loop)}</span>
              </span>
            </Button>
            <Button
              tone="quiet"
              size="sm"
              disabled={disabledPlay}
              reasonElsewhere
              label={`${W.speedName}: ${W.speed(clock.speed)}`}
              onPress={() => void presses.transport({ speed: speeds[(speeds.indexOf(clock.speed) + 1) % speeds.length] as number })}
            >
              <span className={styles.wide}>{W.rehearseAt(clock.speed)}</span>
              <span className={styles.narrow}>{W.speedShort(clock.speed)}</span>
            </Button>
            </>
            )}
          </div>
          {/* The key, with the note on how often the pictures update, beside the transport where it fits whole, else on
              its own one line, what does not fit behind one control (FX4b, TB6; review 1, S1). */}
          <RehearsalKey entries={key} words={KEY_WORDS} />
          </div>
          {rehearsal?.too_many && (
            <div className={styles.tooMany}>
              <Notice tone="warn">{rehearsal.too_many}</Notice>
            </div>
          )}
        </div>
        <aside className={styles.panel} data-panel="show" aria-label={W.showTitle}>
          {/* One frame: the chosen panel or Looks, and under either the fixed foot with Save and Put on, outside what
              scrolls, so Save is in view whenever there is something to save (FX4, T4, T21, T6, T8). */}
          <div className={styles.settings}>
            {looksOpen ? (
              <div className={styles.looks}>
              <LooksPanel
                forName={null}
                disabled={reason}
                reasonFor={contains}
                title={false}
                footLine={false}
                filterLabel
                onTry={(l) => add(l, timeNow(), rowDef)}
                head={
                  // Its visible label on its own line, taking no height (FX4b, TB16): the chips set where a look is added.
                  <div className={styles.rowFor}>
                    <span className={cx(text.m, styles.rowForName)} aria-hidden="true">
                      {W.rowFor}
                    </span>
                    <ChipRow label={W.rowFor} things={W.rows}>
                      {rows.map((r) => (
                        <Chip key={r.id} chosen={r.id === row} onChange={() => setRow(r.id)}>
                          {r.name}
                        </Chip>
                      ))}
                    </ChipRow>
                  </div>
                }
              />
              </div>
            ) : (
              <>
                {chosenCue && site ? (
                  <Subject kind="cue" id={chosenCue.key}>
                    <CuePanel draft={draft} cue={chosenCue} site={site} reason={reason} act={cueAct} onOpen={open} onRemoved={() => setChosen(null)} onBack={() => setChosen(null)} plays={playsFor(chosenCue)} />
                  </Subject>
                ) : chosenAct ? (
                  <Subject kind="act" id={chosenAct.key}>
                    <ActPanel draft={draft} act={chosenAct} reason={reason} onRemoved={() => setChosen(null)} onBack={() => setChosen(null)} />
                  </Subject>
                ) : (
                  <ShowPanel draft={draft} reason={reason} save={save} discard={() => presses.discard(draft.version)} savedName={library?.shows?.find((x) => x.id === draft.show)?.name ?? null} lengthSays={lengthLine(draft, (c) => playsFor(c as ShowViewCue))} nameSaid={nameSaid} />
                )}
              </>
            )}
            <Foot gate={gate} rootId={rootId} rootName={root?.name ?? names(rootId)} saved={root?.saved?.version ?? null} unsaved={root?.unsaved ?? false} inside={steps.length > 0} live={live} save={save} fresh={root?.source === 'new'} saveRef={saveKey} askName={askName} looksOpen={looksOpen} />
          </div>
        </aside>
      </div>
      <section className={styles.lower} aria-label={W.timelineName}>
        <div className={styles.timelineHead} data-timeline-head>
          <h2 className={cx(text.cap, styles.timelineTitle)}>{W.timeline}</h2>
          {steps.length > 0 ? (
            <p className={cx(text.m, styles.timelineLine)}>
              <strong>{W.inside(draft.name)}</strong> {W.insideLine(draft.name, usedIn)}
            </p>
          ) : (
            <p className={cx(text.m, styles.timelineLine)}>{W.timelineLine}</p>
          )}
          <div className={styles.tools}>
            {steps.length > 0 && (
              <Button tone="gray" size="sm" icon="left" onPress={backOut}>
                {W.backOut}
              </Button>
            )}
            {/* Zoom, disabled at each limit with its reason (FX4, T57), named for what it zooms (T55). */}
            {/* The zoom's reason when it is at a limit, on this one line rather than under the button (T9), and the
                disabled button's description (ShareReason, review 2's sweep). */}
            {(zoom <= zoomLimits[0] && wholeInView) || zoom >= zoomLimits[1] ? (
              <span id={zoomWhyId} className={cx(text.m, styles.zoomWhy)} data-zoom-why>
                {zoom >= zoomLimits[1] ? W.zoomedIn : W.zoomedOut}
              </span>
            ) : null}
            {/* Where the whole show is not in view, the place that says it is holds the press that fits it (TB21). */}
            {!wholeInView || zoom > zoomLimits[0] ? (
              <span data-fit-show>
                <Button tone="quiet" size="sm" onPress={() => {
                  setScale(showSpan);
                  setZoom(1);
                }}>
                  {W.fitShow}
                </Button>
              </span>
            ) : null}
            <ShareReason id={zoomWhyId}>
              <IconButton icon="minus" label={W.zoomOut} disabled={zoom <= zoomLimits[0] && wholeInView ? W.zoomedOut : null} reasonElsewhere onPress={zoomOut} />
              <IconButton icon="plus" label={W.zoomIn} disabled={zoom >= zoomLimits[1] ? W.zoomedIn : null} reasonElsewhere onPress={() => setZoom((z) => zoomStep(room, scale, z, 1))} />
            </ShareReason>
            <Button tone="gray" size="sm" icon="plus" label={W.addAct} disabled={reason} onPress={() => void presses.addAct({ name: `${W.act} ${draft.acts.length + 1}`, at: Math.round(timeNow() * 10) / 10 })}>
              {W.act}
            </Button>
            {/* What opens Looks and what opens Settings, each its own button, the one open pressed (FX4, T49). */}
            <span className={styles.panelSwitch} role="group" aria-label={W.panelSwitch}>
              <Button tone={looksOpen ? 'cool' : 'gray'} size="sm" icon="looks" onPress={() => setLooksOpen(true)}>
                {W.looks}
              </Button>
              <Button tone={looksOpen ? 'gray' : 'cool'} size="sm" icon="sliders" onPress={() => setLooksOpen(false)}>
                {W.hideLooks}
              </Button>
            </span>
          </div>
        </div>
        {outerShow && outerStep && (
          // The show directly around, on its own time scale (around.ts), the cue this one was opened from at full strength.
          <AroundRow
            name={outerShow.name}
            rowName={around?.rowName ?? ''}
            length={outerShow.length}
            cues={around?.cues ?? outerShow.cues}
            opened={outerStep.cue}
            innerLength={draft.length}
            openOther={(c) => {
              const out = outOf(steps);
              if (out) navigate(showPath(c.pattern, { in: formatTrail(inside(out.steps, out.show, c.key)) }));
            }}
          />
        )}
        {line && (
          <div className={styles.line}>
            <Notice tone="bad" live>
              {line}
            </Notice>
            {/* The cap of copies a screen holds: the way to free a place, each copy with its Throw away, saved ones first (they lose nothing). */}
            {capped && editing && (
              <ul className={styles.copies} aria-label={W.copies} data-copies>
                {[...(editing.shows ?? [])]
                  .filter((v) => v.draft)
                  .sort((a, b) => Number(a.unsaved) - Number(b.unsaved))
                  .map((v) => (
                    // Each copy its own subject: its Throw away names that show (decision 31).
                    <Subject key={v.show} kind="show" id={v.show}>
                      <CopyRow name={v.name} unsaved={v.unsaved} version={v.version} reason={reason} />
                    </Subject>
                  ))}
              </ul>
            )}
          </div>
        )}
        {site && (
          <Timeline
            draft={draft}
            movesOn={around?.movesOn ?? null}
            playsOf={playsFor}

            site={site}
            rows={rows}
            zoom={zoom}
            scale={scale}
            onRoom={setRoom}
            chosen={chosen}
            onChoose={(c) => {
              setChosen(c);
              if (c) setLooksOpen(false);
            }}
            row={row}
            onRow={setRow}
            reason={reason}
            timeNow={timeNow}
            playing={playing}
            addDropped={(lookId, at, r) => {
              const l = libLook(lookId);
              if (l) add(l, at, r, true);
            }}
            onOpen={open}
            keysRef={keysRef}
            empty={
              <>
                <span className={text.b}>{W.empty}</span>
                <span className={text.m}>{W.emptyKeys}</span>
              </>
            }
          />
        )}
      </section>
    </div>
  );
}

/** How much of a picture's box, at each edge, this screen draws over (HS3's covered), in CSS px. */
type Covered = { top: number; right: number; bottom: number; left: number };
const NONE: Covered = { top: 0, right: 0, bottom: 0, left: 0 };

/** coveredSaid is a picture's covered as its figure says it: "top right bottom left". */
function coveredSaid(c: Covered): string {
  return `${c.top} ${c.right} ${c.bottom} ${c.left}`;
}

/**
 * useCovered measures what this screen draws over each picture (FX4b review 1, S1): from the picture's bottom up to
 * the top of the transport and the key (`below`), and from its top down to the chip's and its caption's foot, where they
 * cross it; at the sides, nothing, since they end at the frame's inset. It measures again as any of them changes size
 * (a wrap, a larger text, the window), never from the clock.
 */
function useCovered(below: RefObject<HTMLDivElement | null>, street: RefObject<HTMLElement | null>, back: RefObject<HTMLElement | null>): { street: Covered; back: Covered } {
  const [got, setGot] = useState({ street: NONE, back: NONE });
  useLayoutEffect(() => {
    const b = below.current;
    if (!b) return undefined;
    const across = (r: DOMRect, pic: DOMRect) => r.width > 0 && r.left < pic.right && r.right > pic.left && r.top < pic.bottom && r.bottom > pic.top;
    const of = (fig: HTMLElement | null): Covered => {
      if (!fig) return NONE;
      const pic = (fig.querySelector('section') ?? fig).getBoundingClientRect();
      const over = b.getBoundingClientRect();
      // At the top: the chip, where it crosses this picture, and the picture's own caption.
      const tops = [b.closest('[data-rehearsal]')?.querySelector('[data-rehearsing]'), fig.querySelector('figcaption')]
        .map((e) => e?.getBoundingClientRect())
        .filter((r): r is DOMRect => !!r && across(r, pic))
        .map((r) => r.bottom - pic.top);
      return { ...NONE, top: Math.max(0, Math.round(Math.max(0, ...tops))), bottom: across(over, pic) ? Math.max(0, Math.round(pic.bottom - over.top)) : 0 };
    };
    const read = () => {
      const next = { street: of(street.current), back: of(back.current) };
      setGot((was) => (coveredSaid(was.street) === coveredSaid(next.street) && coveredSaid(was.back) === coveredSaid(next.back) ? was : next));
    };
    read();
    const ro = new ResizeObserver(read);
    const chip = b.closest('[data-rehearsal]')?.querySelector('[data-rehearsing]');
    const caps = [street.current, back.current].map((f) => f?.querySelector('figcaption'));
    for (const el of [b, street.current, back.current, chip, ...caps]) if (el) ro.observe(el);
    return () => ro.disconnect();
  }, [below, street, back]);
  return got;
}
