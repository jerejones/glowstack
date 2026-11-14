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
// What is shown is this screen's draft show (the mine topic's `show`,
// slice E9a): a copy of a saved show, or a new one, that the server keeps
// for this session alone and draws in this screen's own frames on its own
// rehearsal clock. Both pictures draw those frames, and the playhead reads
// that clock (show/playhead.ts): one clock, the server's, for both. Nothing
// but "Put the show on the house" reaches the house (show/send.ts says
// what each control sends).
//
// The draft is made by a press, "Open … here" (or "Start a new show
// here"), and put away by a press; nothing is sent when the editor opens
// or closes. That is the engine's shape as WP19 built it (a draft must be
// opened before it can be changed); whether the first change should make
// it, as decision 28 has the studio's edits do, is a question in WP20's
// report. Every end of a draft (an open that replaces one, a put away)
// goes through the ending lock (app/lock.ts).
//
// Keys go through the editor's one dispatcher and its column of the key
// table (show/useShowKeys.ts, studio/keys.ts): Space plays and pauses,
// Ctrl Z is the editor's undo, Delete and the arrows work the cue the
// keyboard is on, Escape lets go and then backs out of a show inside a
// show. Nothing is ever waiting here, so no key puts anything on.

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useMine } from '../api/mine.ts';
import { useLink } from '../api/connection.ts';
import { onServerClock, serverNow } from '../api/serverClock.ts';
import type { LibraryLook, LibraryShow, ShowDraft, ShowDraftAct, ShowDraftCue } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { HouseStage } from '../app/HouseStage.tsx';
import { useLights } from '../app/LightsGate.tsx';
import { Link } from '../app/Link.tsx';
import { useLock } from '../app/lock.ts';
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
import text from '../styles/type.module.css';
import { ActPanel, CuePanel, Foot, ShowPanel } from './Panels.tsx';
import { actAt, showTime } from './playhead.ts';
import { addAct, addCue, clearShowLine, dropLook, closeShow, openShow, refOf, removeCue, startNewShow, transport, undoShow, useShowLine } from './send.ts';
import { Timeline, type Chosen, type Draft, type TimelineKeys } from './Timeline.tsx';
import { clockText, cueNameFor, rowsOf, zoomStep, zooms, type RowDef } from './timeline.ts';
import { useShowKeys } from './useShowKeys.ts';
import { formatTrail, inside, opened, outOf, parseTrail, type Step } from './trail.ts';
import { SHOW_WORDS as W } from './words.ts';
import styles from './ShowEditor.module.css';

/** The route's id for a new show. */
export const NEW = 'new';
/** The house from the back: the default view turned round, fitted to the house as the front is. */
const BACK = { direction: [0.3, 0.75, 0.55], fov: 0 };
/** How long a cue a look makes is, at first. */
const NEW_CUE = 10;
/** The drafts started as new shows on this screen: once one is saved, /shows/new goes to its id. */
const startedNew = new Set<string>();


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
  useLayoutEffect(() => setTight(false), [key]);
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
  }, [key, tight]);
  const href = (i: number) => pathTo('show', { show: steps[i]?.show as string }, i > 0 ? { in: formatTrail(steps.slice(0, i)) } : {});
  const shownOuter = tight ? -1 : steps.length - 1;
  const folded = steps.map((st, i) => ({ i, show: st.show })).filter((x) => x.i !== shownOuter);
  return (
    <nav ref={navRef} className={styles.trail} aria-label={W.showsAround}>
      <span className={cx(text.h, styles.crumb)}>{W.shows}</span>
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
      <span className={cx(text.h, styles.current)} title={name} aria-current="page">
        {name}
      </span>
      {status && <span className={cx(text.m, styles.saved)}>{status}</span>}
    </nav>
  );
}

/** The editor's Undo, in the top bar where the house's stands everywhere else: the draft's newest change. */
function ShowUndo({ draft, reason }: { draft: ShowDraft; reason: string | null }) {
  const [busy, setBusy] = useState(false);
  return (
    <span className={styles.undo} title={draft.undo ? W.undoWhat(draft.undo) : undefined}>
    <Button
      tone="quiet"
      size="sm"
      icon="undo"
      busy={busy}
      disabled={reason ?? (draft.undo ? null : W.nothingToUndo)}
      reasonElsewhere
      onPress={() => {
        setBusy(true);
        void undoShow(draft.version).then(() => setBusy(false));
      }}
    >
      {draft.undo ? W.undoWhat(draft.undo) : W.nothingToUndo}
    </Button>
    </span>
  );
}

/** The moment of the rehearsal, and its act, drawn each frame by itself (the rest of the editor does not redraw for it). */
function Now({ timeNow, acts, of }: { timeNow: () => number; acts: readonly ShowDraftAct[]; of: string }) {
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
      <span className={cx(text.m, styles.of)}>{of}</span>
      {i >= 0 && <span className={cx(text.m, styles.actNow)}>{acts[i]?.name}</span>}
    </>
  );
}

/** The card shown before this screen has the show open: what opening it does, and the press that does it. */
function OpenFirst({ id, show, draft, reason, title }: { id: string; show: LibraryShow | null; draft: ShowDraft | null; reason: string | null; title: string }) {
  const [busy, setBusy] = useState(false);
  const isNew = id === NEW;
  const other = draft && draft.changed ? draft : null;
  const name = isNew ? W.newShow : (show?.name ?? id);
  const press = () => {
    setBusy(true);
    clearShowLine();
    const replace = other ? other.draft : undefined;
    const sent = isNew ? startNewShow(W.newShow, replace) : openShow(id, replace);
    void sent.then(() => setBusy(false));
  };
  const line = useShowLine();
  return (
    <div className={styles.openFirst} data-open-first>
      <Heading className={cx(text.m, styles.kicker)}>{title}</Heading>
      <p className={cx(text.d1, styles.showName)}>{name}</p>
      {show && (
        <p className={cx(text.b, styles.facts)}>
          {[show.length > 0 ? clockText(show.length) : W.of(0), `${show.acts} ${show.acts === 1 ? 'act' : 'acts'}`, `${show.cues} ${show.cues === 1 ? 'cue' : 'cues'}`].join(' · ')}
        </p>
      )}
      <p className={cx(text.b, styles.openLine)}>{isNew ? W.startNewLine : W.openLine}</p>
      {other && (
        <Notice tone="warn">
          {W.otherOpen(other.name)}{' '}
          <Link to={other.show ? pathTo('show', { show: other.show }) : pathTo('show', { show: NEW })}>{W.backTo(other.name)}</Link>
        </Notice>
      )}
      <div className={styles.openPress} data-open-show>
        <Button tone="cool" icon={isNew ? 'plus' : 'eye'} busy={busy} disabled={reason} error={line} onPress={press}>
          {other ? W.replaceHere(other.name, name) : isNew ? W.startNew : W.openHere(name)}
        </Button>
      </div>
    </div>
  );
}

export default function ShowEditor({ title, match }: { title: string; match: Match }) {
  const mine = useMine();
  const library = useTopic('looks');
  const site = useSite();
  const lights = useLights();
  const lock = useLock();
  const id = match.params.show ?? '';
  const steps = useMemo(() => parseTrail(match.query.in), [match.query.in]);
  // The draft, its lists never null (the wire's are always lists; the type allows null).
  const raw = mine?.show ?? null;
  const draft = useMemo<Draft | null>(() => (raw ? { ...raw, cues: raw.cues ?? [], acts: raw.acts ?? [] } : null), [raw]);
  const isNew = id === NEW;
  const show = library?.shows?.find((s) => s.id === id) ?? null;
  const ours = draft && (isNew ? draft.source === 'new' || (startedNew.has(draft.draft) && !draft.show) : draft.show === id) ? draft : null;
  const reason = lights.live ? lock : lights.reason;

  // A new show saved under a name: the address becomes its own.
  if (isNew && draft?.source === 'new') startedNew.add(draft.draft);
  useEffect(() => {
    if (isNew && draft && draft.show && startedNew.has(draft.draft)) navigate(pathTo('show', { show: draft.show }), { replace: true });
  }, [isNew, draft?.show, draft?.draft]);

  if (mine === undefined || library === undefined || site === null) {
    return (
      <div className={styles.editor} data-show-editor data-loading>
        <Heading className={styles.hide}>{title}</Heading>
        <Shape kind="editor" />
      </div>
    );
  }
  if (!ours && !isNew && !show) {
    return <Message title={W.notFound} line={id} to="" action="Back to the studio" shell="desktop" />;
  }
  if (!ours) {
    return (
      <div className={styles.editor} data-show-editor>
        <OpenFirst id={id} show={show} draft={draft} reason={reason} title={title} />
      </div>
    );
  }
  return <Editing key={refOf(ours).show} draft={ours} steps={steps} title={title} reason={reason} live={lights.live ? null : lights.reason} />;
}

function Editing({ draft, steps, title, reason, live }: { draft: Draft; steps: readonly Step[]; title: string; reason: string | null; live: string | null }) {
  const site = useSite();
  const library = useTopic('looks');
  const slots = useContext(EditorSlot);
  const line = useShowLine();
  const [chosen, setChosen] = useState<Chosen>(null);
  const [zoom, setZoom] = useState(1);
  const [room, setRoom] = useState(800);
  const [looksOpen, setLooksOpen] = useState(draft.cues.length === 0);
  const [row, setRow] = useState('everything');
  const keysRef = useRef<TimelineKeys | null>(null);
  // The show every command of this editor is about (send.ts's ShowRef): its id is the subject everything is keyed by.
  const ref = useMemo(() => refOf(draft), [draft.draft, draft.show]);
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
  const clockRef = useRef(draft);
  clockRef.current = draft;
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
  const playing = draft.clock.playing;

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
    const what = look.show && look.pattern === look.id ? { pattern: look.pattern } : { look: look.id };
    const name = cueNameFor(look.name, draft.cues.map((c) => c.name));
    const args = { ...what, name, at: Math.round(at * 10) / 10, for: NEW_CUE, place: r?.place ?? '' };
    void (dropped ? dropLook(ref, args) : addCue(ref, args)).then((o) => {
      if (o.kind === 'done' && o.reply.item) setChosen({ kind: 'cue', key: o.reply.item });
    });
  };
  const open = (cue: ShowDraftCue) => {
    if (!draft.show) return;
    // Navigation, and nothing sent: the trail carries the cue it was opened from (one show can be used twice).
    navigate(pathTo('show', { show: cue.pattern }, { in: formatTrail(inside(steps, draft.show, cue.key)) }));
  };
  const backOut = () => {
    const out = outOf(steps);
    if (!out) return;
    navigate(pathTo('show', { show: out.show }, out.steps.length ? { in: formatTrail(out.steps) } : {}));
  };

  useShowKeys(
    () => ({ chosen: chosen !== null, showCue: chosenCue?.is_show === true && document.activeElement?.getAttribute('data-show-part') === 'cue' && document.activeElement.getAttribute('data-cue') === chosenCue.key, inner: steps.length > 0 }),
    {
      play: () => {
        if (reason === null && !draft.problem) void transport(ref, { play: !playing });
      },
      undo: () => {
        if (reason === null && draft.undo) void undoShow(draft.version);
      },
      unchoose: () => setChosen(null),
      backOut,
      remove: (e) => {
        const key = (e.target as Element | null)?.getAttribute?.('data-cue');
        if (key && reason === null) void removeCue(ref, key).then((o) => o.kind === 'done' && setChosen(null));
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
  );

  const outer = steps.length ? (library?.shows?.find((s) => s.id === opened(steps, draft.show)) ?? null) : null;
  const names = (sid: string) => library?.shows?.find((s) => s.id === sid)?.name ?? sid;
  const status = draft.source === 'new' ? W.notSaved : draft.changed ? W.notSaved : W.saved;
  const allZooms = zooms(room, draft.length || 60);
  const cueAct = chosenCue ? (draft.acts[actAt(draft.acts, chosenCue.at)]?.name ?? null) : null;
  const disabledPlay = reason ?? (draft.problem ? draft.problem.text : null);
  const speeds = [0.5, 1, 2];

  return (
    <div className={styles.editor} data-show-editor data-draft={draft.draft} data-version={draft.version}>
      <Heading className={styles.hide}>{title}</Heading>
      {slots.trail && createPortal(<Trail steps={steps} names={names} name={draft.name} status={status} />, slots.trail)}
      {slots.undo && createPortal(<ShowUndo draft={draft} reason={reason} />, slots.undo)}
      <div className={styles.upper}>
        <div className={styles.houses} data-rehearsal>
          <p className={cx(text.m, styles.coolLabel)}>
            <Icon name="eye" size={18} />
            {W.rehearsing}
          </p>
          {/* The stage is one subject, the show (decision 31): another show is another stage. */}
          <div className={styles.pair} key={ref.show}>
            <figure className={styles.view}>
              <figcaption className={cx(text.cap, styles.caption)}>{W.fromStreet}</figcaption>
              <HouseStage shell="desktop" fill show="mine" keyLine={false} label={W.streetLabel} />
            </figure>
            <figure className={styles.view}>
              <figcaption className={cx(text.cap, styles.caption)}>{W.fromBack}</figcaption>
              <HouseStage shell="desktop" fill keyBelow show="mine" label={W.backLabel} view={site?.cameras?.[1] ?? BACK} />
            </figure>
          </div>
          <div className={styles.transport} data-transport>
            <IconButton icon="prev" label={W.stepBack} disabled={disabledPlay} reasonElsewhere onPress={() => void transport(ref, { step: -1 })} />
            <IconButton icon={playing ? 'pause' : 'play'} label={playing ? W.pause : W.play} filled disabled={disabledPlay} reasonElsewhere onPress={() => void transport(ref, { play: !playing })} />
            <IconButton icon="next" label={W.stepOn} disabled={disabledPlay} reasonElsewhere onPress={() => void transport(ref, { step: 1 })} />
            <Now timeNow={timeNow} acts={draft.acts} of={W.of(draft.length)} />
            {/* The transport's one reason, when it cannot move (no cues yet, the link lost): said once, not under each control. */}
            {disabledPlay && (
              <span className={cx(text.m, styles.transportWhy)} data-transport-why>
                {disabledPlay}
              </span>
            )}
            <Button tone="quiet" size="sm" icon="loop" disabled={disabledPlay} reasonElsewhere onPress={() => void transport(ref, { loop: !draft.clock.loop })} label={`${W.loops}: ${draft.clock.loop ? 'on' : 'off'}`}>
              <span data-on={draft.clock.loop || undefined}>{W.loops}</span>
            </Button>
            <Button
              tone="quiet"
              size="sm"
              disabled={disabledPlay}
              reasonElsewhere
              label={`${W.speedName}: ${W.speed(draft.clock.speed)}`}
              onPress={() => void transport(ref, { speed: speeds[(speeds.indexOf(draft.clock.speed) + 1) % speeds.length] as number })}
            >
              {W.speed(draft.clock.speed)}
            </Button>
          </div>
          <p className={cx(text.m, styles.note)}>{W.about20}</p>
          {draft.clock.too_many && (
            <div className={styles.tooMany}>
              <Notice tone="warn">{draft.clock.too_many}</Notice>
            </div>
          )}
        </div>
        <aside className={styles.panel} data-panel="show" aria-label={W.showTitle}>
          {looksOpen ? (
            <LooksPanel
              forName={null}
              disabled={reason}
              reasonFor={contains}
              hint={rowDef ? W.addHere(rowDef.name) : undefined}
              onTry={(l) => add(l, timeNow(), rowDef)}
              head={
                <ChipRow label={W.rowFor}>
                  {rows.map((r) => (
                    <Chip key={r.id} chosen={r.id === row} onChange={() => setRow(r.id)}>
                      {r.name}
                    </Chip>
                  ))}
                </ChipRow>
              }
            />
          ) : (
            <div className={styles.settings}>
              {chosenCue && site ? (
                <CuePanel key={`${ref.show}/${chosenCue.key}`} draft={draft} cue={chosenCue} site={site} reason={reason} act={cueAct} onOpen={open} onRemoved={() => setChosen(null)} />
              ) : chosenAct ? (
                <ActPanel key={`${ref.show}/${chosenAct.key}`} draft={draft} act={chosenAct} reason={reason} onRemoved={() => setChosen(null)} />
              ) : (
                <ShowPanel draft={draft} reason={reason} />
              )}
              <Foot draft={draft} outer={outer} live={live} />
            </div>
          )}
        </aside>
      </div>
      <section className={styles.lower} aria-label={W.timelineName}>
        <div className={styles.timelineHead}>
          <h2 className={cx(text.cap, styles.timelineTitle)}>{W.timeline}</h2>
          {steps.length > 0 ? (
            <p className={cx(text.m, styles.timelineLine)}>
              <strong>{W.inside(draft.name)}</strong> {W.insideLine(draft.name)}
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
            <IconButton icon="minus" label={W.zoomOut} reasonElsewhere disabled={zoom <= (allZooms[0] ?? 1) ? W.zoomWhole : null} onPress={() => setZoom((z) => zoomStep(room, draft.length || 60, z, -1))} />
            <IconButton icon="plus" label={W.zoomIn} reasonElsewhere disabled={zoom >= (allZooms.at(-1) ?? 1) ? W.zoomIn : null} onPress={() => setZoom((z) => zoomStep(room, draft.length || 60, z, 1))} />
            <Button tone="gray" size="sm" icon="plus" label={W.addAct} disabled={reason} onPress={() => void addAct(ref, { name: `${W.act} ${draft.acts.length + 1}`, at: Math.round(timeNow() * 10) / 10 })}>
              {W.act}
            </Button>
            <Button tone={looksOpen ? 'cool' : 'gray'} size="sm" icon={looksOpen ? 'sliders' : 'looks'} onPress={() => setLooksOpen((o) => !o)}>
              {looksOpen ? W.hideLooks : W.looks}
            </Button>
            <Button tone="quiet" size="sm" icon="x" disabled={reason} onPress={() => void closeShow(ref).then((o) => o.kind === 'done' && navigate(''))}>
              {draft.changed ? W.putAwayUnsaved : W.putAway}
            </Button>
          </div>
        </div>
        {line && (
          <div className={styles.line}>
            <Notice tone="bad" live>
              {line}
            </Notice>
          </div>
        )}
        {site && (
          <Timeline
            draft={draft}

            site={site}
            rows={rows}
            zoom={zoom}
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
