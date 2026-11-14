// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio (d-studio, d-studio-1024, d-travel): at a desk the on-screen
// house is the only feedback, so it gets the room. Looks on the left, the
// stack along the bottom, and, while a look is being tried on or a row is
// chosen, its settings on the right, where Looks gives way.
//
// The same house, the same looks and the same commands as the phone, laid
// out for a pointer and a keyboard: a try-on is this screen's own until
// Put on (app/putting.ts), Undo takes back this screen's newest step
// (app/UndoButton.tsx), and an edit to a look that is on is tried on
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

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { discardTryOn, startTryOn } from './actions.ts';
import { changing } from './tryEdit.ts';
import { rowEdits } from './rowEdits.ts';
import { useMine } from '../api/mine.ts';
import type { LibraryLook } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { pressUndo } from '../app/UndoButton.tsx';
import { clearEdits, useEdits } from '../app/edits.ts';
import { HouseStage, type StageAPI } from '../app/HouseStage.tsx';
import { useLights } from '../app/LightsGate.tsx';
import { leave, useLock } from '../app/lock.ts';
import { forget, putOn, usePutting, useShownTryOn } from '../app/putting.ts';
import { hrefFor, navigate } from '../app/router.ts';
import { pathTo, type Match } from '../app/routes.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { useSeed } from '../app/useSeed.ts';
import { useSite } from '../app/useSite.ts';
import { HoldChip } from '../kit/HoldChip.tsx';
import { Notice } from '../kit/Notes.tsx';
import { Icon } from '../kit/Icon.tsx';
import { holdHint } from './keys.ts';
import { litCount, litWords } from './lit.ts';
import { LOOK_DRAG, LooksPanel } from './LooksPanel.tsx';
import { Panel } from './Panel.tsx';
import { Stack } from './Stack.tsx';
import { columnOfStrip, model as stackModel, placeFor } from './stack.ts';
import { studio, useStudio } from './state.ts';
import { baseOf, pathOfSub, sameSub, subOf } from './subRoute.ts';
import { useKeys } from './useKeys.ts';
import type { Subject } from './useTryEdit.ts';
import { WORDS } from './words.ts';
import styles from './Studio.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** The routes that choose a look's row: its settings open in the panel. */
const ROW_ROUTES = new Set(['look', 'look-more', 'look-setting', 'look-place', 'eyes-up']);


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
  const [lit, setLit] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const stage = useRef<StageAPI | null>(null);
  const putOnRef = useRef<HTMLButtonElement>(null);
  const wantPutOn = useRef(false);

  // A hold ends when the link is lost (the chip's own end goes through the kit's guard, which then reports nothing).
  useEffect(() => {
    if (!lights.live) studio.setHolding(false);
  }, [lights.live]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // What waits to be put on: the try-on less an edit the panel started and nothing has changed yet (tryEdit.ts).
  const items = changing(shown?.looks, house?.looks);
  const waiting = items.length > 0;
  const chosenID = ROW_ROUTES.has(match.route.name) ? (match.params.look ?? null) : null;
  const chosen = chosenID ? (house?.looks?.find((l) => l.id === chosenID) ?? null) : null;
  // A link to a look that is no longer on the house (it ended, or was taken off): the studio says so.
  const gone = chosenID !== null && house !== undefined && chosen === null;
  let subject: Subject | null = null;
  if (chosen) {
    // Its edit, untouched or not: the panel's started it as the row opened (useTryEdit.ts).
    const e = (shown?.looks ?? []).find((l) => l.edit === chosen.id && !l.gone);
    subject = e ? { kind: 'item', item: e } : { kind: 'house', look: chosen };
  } else if (waiting) {
    subject = { kind: 'item', item: items.find((l) => !l.edit) ?? (items[items.length - 1] as (typeof items)[number]) };
  }
  const onHouse = subject?.kind === 'house' ? subject.look : subject?.kind === 'item' && subject.item.edit ? (house?.looks?.find((l) => l.id === (subject.kind === 'item' ? subject.item.edit : '')) ?? null) : null;
  const forPlace = match.route.name === 'looks' ? (match.query.for ?? null) : null;
  const forName = forPlace ? (site?.places?.find((p) => p.id === forPlace)?.name ?? forPlace) : null;

  const model = useMemo(
    () => (site && house ? stackModel({ site, strips: strips?.strips, house: house.looks ?? [], tryon: shown, now }) : null),
    [site, house, strips, shown, now],
  );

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
  // The edit a row opens is its owner's (rowEdits.ts): opened as the row is chosen (the lights live, nothing locked),
  // closed as it is let go however that happens (another row, closed, Escape, the studio left); the owner drops it
  // only once it is in fact untouched (review 3, M2 and S1).
  useEffect(() => {
    if (chosenID && chosen && lights.live && lock === null) rowEdits.open(chosenID);
  }, [chosenID, chosen !== null, lights.live, lock]);
  useEffect(() => {
    const id = chosenID;
    return () => {
      if (id) rowEdits.close(id);
    };
  }, [chosenID]);

  // A setting open in the panel belongs to its look: another look, and it closes (unless the address opens one).
  const subjectKey = subject?.kind === 'item' ? subject.item.item : (subject?.look.id ?? null);
  useEffect(() => {
    studio.open(urlSub);
  }, [subjectKey]);

  // The keyboard goes to Put on once the try-on a pointer started is in the panel.
  useEffect(() => {
    if (wantPutOn.current && waiting && putOnRef.current) {
      wantPutOn.current = false;
      putOnRef.current.focus();
    }
  });

  // Put on's one rule (keys.ts, putOnReady): its key, its button and its Enter cap ask the same facts. A press
  // while it cannot be pressed does nothing, now or later (review 1, M1); if its cap was showing, the panel says so.
  const canPutOn = waiting && lights.live && lock === null && put.kind !== 'putting' && put.kind !== 'checking';
  const context = { waiting, canPutOn, pending: edits.pending, sub: st.sub !== null, chosen: chosenID !== null };
  const [notDone, setNotDone] = useState(false);
  useEffect(() => setNotDone(false), [waiting, put.kind]);

  const onTry = useCallback(
    (look: LibraryLook, place: string | null = forPlace, pointer = true) => {
      if (!lights.live) return;
      forget();
      clearEdits();
      setStartError(null);
      wantPutOn.current = pointer;
      void startTryOn(look.id, place).then((out) => {
        if (out.kind === 'refused') setStartError(out.fix ? `${out.text} ${out.fix}` : out.text);
        else if (out.kind !== 'done') setStartError(WORDS.tryOnNotStarted);
        if (out.kind === 'done' && (match.route.name !== 'try' || match.query.setting)) navigate(pathTo('try'));
        if (out.kind !== 'done') wantPutOn.current = false;
      });
    },
    [forPlace, lights.live, match.route.name],
  );

  const onHot = useCallback((col: number | null, place: string | null) => {
    setHot(col);
    setHighlight(place);
  }, []);
  const onChoose = useCallback((r: { id: string | null }) => {
    if (r.id) navigate(pathTo('look', { look: r.id }));
  }, []);
  const onTryLook = useCallback((l: LibraryLook) => onTry(l), [onTry]);


  useKeys(context, {
    putOn: () => {
      if (shown) putOn(shown, false);
    },
    // Nothing is done and nothing kept: said only where the key had said it would put on (its cap was showing).
    notNow: () => setNotDone(document.querySelector('[data-put-on] [data-cap="enter"]') !== null),
    undo: () => void pressUndo(),
    discard: discardTryOn,
    closeSub: () => studio.open(null),
    unchoose: () => navigate(''),
  });

  const onDrop = (e: DragEvent) => {
    const id = e.dataTransfer.getData(LOOK_DRAG);
    const look = library?.looks?.find((l) => l.id === id);
    if (!look || !site || waiting) return;
    e.preventDefault();
    const picked = stage.current?.pickAt(e.clientX, e.clientY) ?? null;
    onTry(look, placeFor(site, picked?.strip ?? null) ?? forPlace, true);
  };
  const onDragOver = (e: DragEvent) => {
    if (!waiting && e.dataTransfer.types.includes(LOOK_DRAG)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const holding = st.holding && waiting;
  const show = waiting && !holding ? 'mine' : 'house';
  const cap = holdHint(st.where, { ...context, holding: st.holding });
  const panelOpen = subject !== null && site !== null;
  const heading = title;

  // Loading: the studio's own shape in gray (the kit's shapes, as the phone's screens load), until the house and the site have come.
  if (house === undefined || mine === undefined || site === null) {
    return (
      <div className={styles.studio} data-studio data-loading>
        <Heading className={cx(text.d2, styles.hide)}>{heading}</Heading>
        <Shape kind="studio" />
      </div>
    );
  }

  return (
    <div className={styles.studio} data-studio data-trying={waiting || undefined} data-side={panelOpen ? 'settings' : 'looks'}>
      <div className={styles.upper}>
        <Heading className={cx(text.d2, styles.hide)}>{heading}</Heading>
        {!panelOpen && (
          <div className={styles.left}>
            <LooksPanel forName={forName} onTry={onTryLook} disabled={lights.live ? null : lights.reason} />
          </div>
        )}
        <div className={styles.houseArea} data-try-frame={waiting || undefined} onDrop={onDrop} onDragOver={onDragOver}>
          {waiting && (
            <p className={cx(text.m, holding ? styles.nowLabel : styles.coolLabel)} data-house-label>
              <Icon name={holding ? 'home' : 'eye'} size={18} />
              {holding ? WORDS.whatsOnNow : WORDS.tryingOnHere}
            </p>
          )}
          <HouseStage
            shell="desktop"
            fill
            show={show}
            keyBelow={waiting}
            keyStart={waiting ? <HoldChip cap={cap} onHold={(on) => studio.setHolding(on)} /> : null}
            onFrame={waiting ? undefined : (rgb, ranges, s) => setLit(litWords(litCount(rgb, ranges, s, strips?.strips)))}
            keyExtra={!waiting && lit ? <span className={cx(text.m, styles.count)} data-lit-count>{lit}</span> : null}
            highlight={highlight}
            onHoverStrip={(s) => setHot(s === null || !model ? null : columnOfStrip(model.cols, s))}
            onReady={(api) => {
              stage.current = api;
            }}
          />
          {(startError || seed.error || gone) && (
            <div className={styles.startError}>
              <Notice tone="bad" live>
                {startError ?? seed.error ?? WORDS.lookGone}
              </Notice>
            </div>
          )}
        </div>
        {panelOpen && subject && site && (
          <div className={styles.right}>
            <Panel subject={subject} site={site} tryon={shown} onHouse={onHouse} context={context} notDone={notDone} onClose={() => navigate('')} putOnRef={putOnRef} />
          </div>
        )}
      </div>
      {model && (
        <Stack model={model} chosen={chosenID} hot={hot} onHot={onHot} onChoose={onChoose} />
      )}
    </div>
  );
}
