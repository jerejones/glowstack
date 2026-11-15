// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Calibrate's parts, the same on the phone (W3a, W3b) and at a desk (W8):
// the locator, the ruler, the pad and its confirmation, the line that says
// what was just done with its Undo, the answers to "Can't see it", a strip's
// end, a gap, wall photo mode and progress by strip. The words are cal.ts's;
// what each press sends is acts.ts's. Sizes come from the shell: every
// button is 56 px or more on the phone, the desktop's sizes at a desk.

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button as AriaButton } from 'react-aria-components';
import { HouseStage, type StageAPI } from '../../app/HouseStage.tsx';
import { useCommitted } from '../../kit/committed.ts';
import type { Box } from '../../house/geometry.ts';
import { boxOf, CAL_THINGS } from './cal.ts';
import { failure, useLive } from '../../app/useLive.ts';
import { press } from '../../api/client.ts';
import { CONFIRM_MS, type Outcome, type Sent } from '../../api/commands.ts';
import type { Site, StripProgress, GapProgress, CornerInfo } from '../../api/types.gen.ts';
import { Button } from '../../kit/Button.tsx';
import { BrightnessStrip } from '../../kit/BrightnessStrip.tsx';
import { Choice } from '../../kit/Choice.tsx';
import { Guarded, Reasoned, useGated, type Demo } from '../../kit/control.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { MARKS } from '../../kit/marks.ts';
import { NumberEditor, usePressRepeat } from '../../kit/Settings.tsx';
import { Subject, useSubjectOf } from '../../kit/subject.ts';
import { foreign, storeAttribution, type Attribution } from '../../kit/members.ts';
import { abandonWithin } from '../../kit/press.ts';
import { count } from '../../words.ts';
import { navigate } from '../../app/router.ts';
import { store } from '../../api/store.ts';
import { pointKey, targetOf, useCalActs, useSessionActs } from './acts.ts';
import { useCalKeys } from './useCalKeys.ts';
import { setUnit, useUnit } from './unit.ts';
import { calNow, offer, readSession, useWaiting, wait } from './readback.ts';
import {
  answers, retryWords, corner, cornerTile, markLine, returnsToList, doneLine, endSays, endTile, gapSays, gapStep, header, instruction, lengthText, mark, padLimits, padReason, photoRow, pipsOf, progressHead,
  padButton, progressRows, readLength, type Answer, ruler, SAY, saveSays, savedNow, type SaveKind, type SaveRef, standLine, step, stopsLine, warmLine, type LengthUnit, type PadLimits, type Session,
} from './cal.ts';
import styles from './Calibrate.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';
import { vars } from '../../styles/vars.ts';

export type Shell = 'phone' | 'desktop';

/** The phone frame's foot (Calibrate.tsx's Frame), where what is pressed goes; null at a desk, and before it mounts. */
export const FootSlot = createContext<HTMLElement | null>(null);

/** Foot puts what is pressed at the phone frame's foot, never scrolled and never covered; at a desk, in place. */
export function Foot({ shell, children }: { shell: Shell; children: ReactNode }) {
  const el = useContext(FootSlot);
  if (shell === 'desktop') return <>{children}</>;
  return el ? createPortal(children, el) : null;
}

/**
 * backFrom is what the phone does once a press on a point is done (review 1, S2; review 2, S2): when the session, as
 * the finished press left it, counts its point as opened from progress by strip (a corner measured again, a strip's
 * end, a gap, a skip of one of them, and a finished "Measure all again", whose last corner hands the session back to
 * progress), the phone returns to the list, where the line says what was saved; the walk's own points stay on the
 * walk (the server moves it on). It reads the session after the press (act settles it into the store), never the
 * origin from before it. At a desk the list is beside the panel: nothing to do.
 */
function backFrom(shell: Shell): (out: Outcome) => void {
  return (out) => {
    if (out.kind === 'done' && shell === 'phone' && returnsToList(calNow() ?? undefined)) navigate('workshop/calibrate/strips');
  };
}

/** A save's words and what it would leave in the session, for what it says when its answer is not "done" (saveSays). */
export interface SaveSpec {
  kind: SaveKind;
  entered: string;
  ref: SaveRef;
  unit?: LengthUnit;
}

/** A save found done from the session, its answer having not come: what follows a done answer follows it too. */
const foundDone = (): Outcome => ({ kind: 'done', reply: { v: store.getSnapshot().v, text: '', ids: null, undo: null, undo_step: null } });

/**
 * known settles a save whose answer did not come (FX3b review 2, M1). It is not known until one of these says, the
 * first that comes: the topic's next state (newer than the one shown when the answer was lost, or, the link back, the
 * new socket's first state that carries the calibration topic: a new socket's first packet does not, it comes in the
 * next once the screen asks for it; FX3b review 3, N2), a read of the session (readback.ts: bounded, aborted when settled, its answer offered to the one source
 * every screen shows), or a read made when the link comes back. Each is judged from calNow, so what is said and every
 * control agree. Found done, it is done (whenever it is found). Found not done, it was not saved only once it can no
 * longer be admitted (CONFIRM_MS after its press; at once after a restart, from which nothing more comes); before
 * that, it is read again then. A read that gets no answer says so, and it stays not known. It runs whether or not
 * the screen that pressed is still mounted (the waiting it holds is the whole screen's); say is told each change.
 */
function known(out: Outcome, save: SaveSpec, say: (k: Known) => void, then?: (out: Outcome) => void): () => void {
  const deadline = out.kind === 'unconfirmed' && out.pressed !== undefined ? out.pressed + CONFIRM_MS : out.kind === 'unconfirmed' ? performance.now() + CONFIRM_MS : 0;
  const release = wait();
  const abort = new AbortController();
  const snap0 = store.getSnapshot();
  const rev0 = calNow()?.rev ?? -1;
  let epoch = snap0.epoch;
  let seen = snap0.topics.calibration?.session;
  let down = snap0.status.kind !== 'open';
  let over = false;
  let reading = false;
  let again: ReturnType<typeof setTimeout> | undefined;
  const finish = () => {
    over = true;
    release();
    unsubscribe();
    abort.abort();
    clearTimeout(again);
  };
  const judge = (now: Session) => {
    if (over) return;
    const found = savedNow(save.ref, now, save.unit);
    if (found.done) {
      finish();
      say({ state: null, error: saveSays(save.kind, out, save.entered, found), set: null }); // "No answer came, but … was saved."
      then?.(foundDone());
    } else if (performance.now() >= deadline) {
      finish();
      say({ state: 'refused', error: saveSays(save.kind, out, save.entered, found), set: found.set });
    } else if (again === undefined) {
      again = setTimeout(read, Math.max(0, deadline - performance.now()));
    }
  };
  const read = () => {
    if (over || reading) return;
    reading = true;
    void readSession(abort.signal).then((now) => {
      reading = false;
      if (over) return;
      if (now) offer(now);
      const shown = now && calNow();
      if (shown) judge(shown);
      else say({ state: 'unknown', error: saveSays(save.kind, out, save.entered, null), set: null });
    });
  };
  const unsubscribe = store.subscribe(() => {
    const snap = store.getSnapshot();
    const t = snap.topics.calibration?.session;
    if (t && t !== seen && (t.rev > rev0 || snap.epoch !== epoch)) {
      seen = t;
      epoch = snap.epoch;
      const now = calNow();
      if (now) judge(now);
    }
    if (snap.status.kind !== 'open') down = true;
    else if (down) {
      down = false;
      read();
    }
  });
  say({ state: 'unknown', error: saveSays(save.kind, out, save.entered, undefined), set: null });
  const held = calNow();
  if (held && savedNow(save.ref, held, save.unit).done) judge(held);
  else read();
  return finish;
}

/** What a save's outcome shows: refused (not saved, what is set, Try again), unknown (no answer yet known), or neither. */
interface Known {
  state: 'refused' | 'unknown' | null;
  error: string | null;
  set: string | null;
}

/**
 * useOutcome runs a press and keeps what its answer says when it was not done. A save's outcome is one of three
 * (FX3b review 2, M1), each with its own words and controls: refused (not saved: what was refused and why, what is set
 * from the session shown, which a refusal did not change; Try again), not known (no answer came: the words say only
 * that, and that it is being read; the value sent is kept apart, labeled as sent; no Try again, and what acts on the
 * session as it was waits, until known settles it), and done. Without a save, the app's own line (failure), and
 * refused for any answer not done.
 */
export function useOutcome(): { busy: boolean; error: string | null; refused: boolean; unknown: boolean; set: string | null; run: (sent: Sent, then?: (out: Outcome) => void, save?: SaveSpec) => void } {
  const [busy, setBusy] = useState(false);
  const [k, setK] = useState<Known>({ state: null, error: null, set: null });
  const live = useRef(true);
  const settling = useRef<(() => void) | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const say = (next: Known) => {
    if (live.current) setK(next);
  };
  // A refusal's words come into view as they are said (FX6b): on a phone at 130% text, or in the desk panel's scroller,
  // the line under the button pressed can be below the fold, and the screen grew as the save was refused (Not saved,
  // Set now). The alert that says it is brought to the nearest edge; nothing moves when it is in view already.
  useEffect(() => {
    if (!k.error) return;
    const said = [...document.querySelectorAll<HTMLElement>('[role="alert"]')].find((e) => e.textContent?.includes(k.error!));
    said?.scrollIntoView({ block: 'nearest' });
  }, [k.error]);
  return {
    busy,
    error: k.error,
    refused: k.state === 'refused',
    unknown: k.state === 'unknown',
    set: k.set,
    run: (sent, then, save) => {
      settling.current?.();
      settling.current = null;
      setBusy(true);
      setK({ state: null, error: null, set: null });
      void sent.outcome.then((out) => {
        // What follows the answer (a sheet closing on it, the list coming back) happens even when the answer moved the
        // session to another point and this instance went with the old one (decision 31); only its own state is gone.
        if (live.current) setBusy(false);
        if (!save || out.kind === 'done') {
          say({ state: out.kind === 'done' ? null : 'refused', error: save ? null : failure(out), set: null });
        } else if (out.kind === 'refused') {
          const held = calNow();
          const found = held ? savedNow(save.ref, held, save.unit) : null;
          say({ state: 'refused', error: saveSays(save.kind, out, save.entered, found), set: found?.set ?? null });
        } else {
          settling.current = known(out, save, say, then);
        }
        then?.(out);
      });
    },
  };
}

/**
 * LitStop is the warm line that says what is lit, with "Stop calibrating" beside it (FX3b, WS12): while Calibrate is
 * lighting, stopping is one press from every Calibrate screen, progress by strip and the menu included. Nothing while idle.
 */
export function LitStop({ s, practice, site, where, line = true }: { s: Session; practice: boolean; site: Site | null; where: 'locator' | 'list'; line?: boolean }) {
  const acts = useSessionActs();
  const stop = useOutcome();
  if (!s.lighting && !s.photo) return null;
  return (
    <div className={cx(styles.litStop)} data-lit-stop>
      {line && <WarmLine s={s} practice={practice} site={site} where={where} />}
      <Button tone="gray" size="lg" icon="x" className={cx(styles.big)} changesLights busy={stop.busy} error={stop.error} onPress={() => stop.run(acts.stop())}>
        {SAY.stop}
      </Button>
    </div>
  );
}

/** The warm line on the picture: what is lit now (cool in practice). */
export function WarmLine({ s, practice, site, where }: { s: Session; practice: boolean; site: Site | null; where: 'locator' | 'list' }) {
  const w = warmLine(s, practice, site, where);
  if (!w) return null;
  return (
    <p className={cx(text.m, styles.warm, w.cool && styles.cool)} data-warm={w.cool ? 'cool' : 'warm'}>
      <span className={cx(styles.dot)} aria-hidden="true" />
      {w.words}
    </p>
  );
}

/** The lights of the strip being measured, as global ids: light 1 is the strip's lowest global id. */
function spansOf(s: Session, site: Site | null): [number, number][] | null {
  const run = s.target?.run ?? s.strip?.run;
  const st = site?.strips?.find((x) => x.id === run);
  if (st) return [[st.first, st.last]];
  if (s.gap && site) {
    const out: [number, number][] = [];
    for (const p of [s.gap.from, s.gap.to]) {
      const g = site.strips?.find((x) => x.id === p.run);
      if (g) out.push([g.first + p.lit - 1, g.first + p.lit - 1]);
    }
    return out.length ? out : null;
  }
  return null;
}

/**
 * Locator: the real house as it is lit (the session's ruler is on it), the
 * strip being measured chosen, a check on each corner already measured and
 * a ring on the mark. It gives way first when room is short (down to
 * 104 px on the phone).
 */
/** onStrip: a click (or tap) on a strip of the picture, through the house's own press (app/HouseCanvas.tsx): its id. */
export function Locator({ s, practice, site, shell, light, onStrip }: { s: Session; practice: boolean; site: Site | null; shell: Shell; light: number | null; onStrip?: ((run: string) => void) | undefined }) {
  const run = s.target?.run ?? s.strip?.run;
  const st = site?.strips?.find((x) => x.id === run);
  const corners = (s.strip?.corners ?? []).filter((c) => c.source === 'measured' && c.node !== s.target?.node);
  const markAt = st && light ? light - 1 + st.first : null;
  const [pos, setPos] = useState<Pick<StageAPI, 'position' | 'geometry' | 'onMove'> | null>(null);
  // The picture is framed on the strip being measured (N2; review 5, S3): the strip's box is the stage's home, given
  // again when the strip changes or its geometry is shown (a reload). And the pill over the picture's top is said to the
  // stage as covered, so the fit keeps the strip, and its marks, in the clear part under it (FX6b, WT15; HS3's covered).
  // A person can still turn the picture; a home given while it is turned waits for its Reset view, as every picture's.
  const span = st ? `${st.first}-${st.last}` : '';
  const now = useCommitted({ st });
  const [home, setHome] = useState<Box | null>(null);
  useEffect(() => {
    if (!pos) return;
    const fit = () => {
      const strip = now().st;
      if (!strip || !pos.geometry()) return;
      const box = boxOf(strip.first, strip.last, pos.position);
      if (box) setHome((was) => (was && was.every((v, i) => v === box[i]) ? was : box));
    };
    fit();
    return pos.onMove(fit);
  }, [pos, span, now]);
  const locator = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const [cover, setCover] = useState(0);
  useEffect(() => {
    const l = locator.current;
    const p = pill.current;
    if (!l || !p || typeof ResizeObserver === 'undefined') return;
    const measure = () => setCover(p.childElementCount > 0 ? Math.ceil(p.getBoundingClientRect().bottom - l.getBoundingClientRect().top) : 0);
    measure();
    const o = new ResizeObserver(measure);
    o.observe(p);
    o.observe(l);
    return () => o.disconnect();
  }, []);
  return (
    <div ref={locator} className={cx(styles.locator, shell === 'desktop' && styles.deskLocator)} data-locator data-calibrate-locator>
      <HouseStage
        shell={shell}
        keysLabel={shell === 'desktop' && s.lighting ? 'While Calibrate lights, Left and Right move the mark one light on the real house; Control and an arrow turn the picture' : undefined}
        show="house"
        keyLine={false}
        fill
        home={home}
        covered={cover > 0 ? { top: cover } : null}
        chosen={spansOf(s, site)}
        onPick={onStrip ? (e) => {
          const st = e.strip !== null ? site?.strips?.[e.strip] : undefined;
          if (st && !e.hold) onStrip(st.id);
        } : undefined}
        onReady={(api) => setPos(api ? { position: (p) => api.position(p), geometry: () => api.geometry(), onMove: (fn) => api.onMove(fn) } : null)}
        overlay={(project) => {
          if (!st || !pos) return null;
          const pts = [...corners.map((c) => st.first + c.light - 1), ...(markAt !== null ? [markAt] : [])].map((p) => pos.position(p));
          const seen = project(pts.filter((p): p is [number, number, number] => p !== null));
          return (
            <svg className={cx(styles.marks)} aria-hidden="true" focusable="false">
              {seen.map((p, i) =>
                !p.visible ? null : i < corners.length ? (
                  <g key={i} className={cx(styles.check)} transform={`translate(${p.x} ${p.y})`} data-tick>
                    <circle r={7} />
                    <path d="M-3 0l2 2 4-4" />
                  </g>
                ) : (
                  <circle key={i} className={cx(styles.ring, mark(s)?.dead && styles.deadRing)} cx={p.x} cy={p.y} r={9} />
                ),
              )}
            </svg>
          );
        }}
      />
      <div ref={pill} className={cx(styles.onPicture)}>
        <WarmLine s={s} practice={practice} site={site} where="locator" />
      </div>
    </div>
  );
}

/** The ruler as the strip shows it: red toward light 1, the mark, green toward the end; a light recorded as out is a hollow ring. */
export function Ruler({ s, end }: { s: Session; end: boolean }) {
  const r = ruler(s);
  const dead = !!mark(s)?.dead;
  const dots = (cls: string) => Array.from({ length: 8 }, (_, i) => <span key={i} className={cx(styles.rdot, cls)} style={vars({ '--i': `${cls === styles.before ? i : 7 - i}` })} />);
  return (
    <div className={cx(styles.ruler)} data-ruler>
      <div className={cx(styles.rulerDots)} aria-hidden="true">
        {dots(styles.before!)}
        <span className={cx(styles.rmark, dead && styles.rdead)} data-dead={dead || undefined} />
        {end ? Array.from({ length: 8 }, (_, i) => <span key={i} className={cx(styles.rdash)} />) : dots(styles.after!)}
      </div>
      <p className={cx(text.m, styles.rulerSays)}>
        <span>{r.before}</span>
        <span>{r.after}</span>
      </p>
    </div>
  );
}

/** The mark's light, as the session holds it (WS11): a press that did not arrive does not move it. Said politely. */
function MarkLine({ s }: { s: Session }) {
  const line = markLine(s);
  if (!line) return null;
  return (
    <p className={cx(text.m, styles.markLine)} aria-live="polite" data-mark-line>
      {line}
    </p>
  );
}

/** One of the pad's four buttons: moves the mark by one light or by ten, holding repeats; disabled only at its stop, with the reason under the pad. */
function PadButton({ dir, ten, value, lim, says, onStep, shell, describedBy, waiting }: { dir: 1 | -1; ten: boolean; value: number; lim: PadLimits; says: { words: string; name: string }; onStep?: (v: number) => void; shell: Shell; describedBy: string | undefined; waiting: boolean }) {
  const atStop = dir < 0 ? value <= lim.lo : value >= lim.hi;
  // While a save's outcome is not known it waits, its press and its held repeat alike (FX3b review 3, M1).
  const why = waiting ? SAY.waiting : atStop ? ((dir < 0 ? lim.loReason : lim.hiReason) ?? 'The mark is at its stop.') : null;
  const g = useGated({ disabled: why, changesLights: true, reasonElsewhere: true });
  const { hold, ...pr } = usePressRepeat((r) => r(onStep)(step(value, dir * (ten ? 10 : 1), lim)), g.inert, g.take, g);
  const big = !ten;
  // Its visible words and its spoken name, from one function (padButton; FX5b, WR19).
  const { words, name: label } = says;
  return (
    <Guarded guard={g.guard}>
      <span className={cx(styles.hold)} onPointerDownCapture={hold}>
        <AriaButton
          className={cx(styles.pad, big ? styles.padBig : styles.padTen, shell === 'desktop' && styles.padDesk)}
          aria-label={label}
          isDisabled={g.isDisabled}
          data-pad={`${dir < 0 ? '-' : '+'}${ten ? 10 : 1}`}
          {...(g.isDisabled && describedBy ? { 'aria-describedby': describedBy } : {})}
          {...pr}
        >
          <span className={cx(styles.padTop)}>
            {dir < 0 && <Icon name="left" size={big ? 26 : 18} />}
            <span className={cx(big ? styles.padNum : styles.padTenNum, text.num)}>{ten ? 10 : 1}</span>
            {dir > 0 && <Icon name="right" size={big ? 26 : 18} />}
            {ten && <span className={cx(text.b, styles.padUnit)}>{words}</span>}
          </span>
          {big && <span className={cx(text.b, styles.padWords)}>{words}</span>}
        </AriaButton>
      </span>
    </Guarded>
  );
}

/** The four buttons, and the line under them that says why one is disabled at its stop. */
/**
 * useEndsOnAnotherHand ends every press inside root when a state message lists another hand's change of the session
 * (decision 34; WP17 review 3, N1): another screen's Stop, the lease running out, a reload, another screen's press,
 * or a gap. Nothing is sent by ending it; this screen's own writes never end it. It compares no values.
 */
export function useEndsOnAnotherHand(root: { readonly current: HTMLElement | null }, from: Attribution = storeAttribution): void {
  useEffect(
    () =>
      from.onTouched((touched, gap) => {
        if (!foreign(touched, gap, CAL_THINGS, from.me())) return;
        if (root.current) abandonWithin(root.current);
      }),
    [from, root],
  );
}

export function Pad({ value, lim, s, onStep, shell, waiting = false }: { value: number; lim: PadLimits; s: Session; onStep: (v: number) => void; shell: Shell; waiting?: boolean }) {
  const id = useId();
  const reason = padReason(value, lim);
  const root = useRef<HTMLDivElement>(null);
  useEndsOnAnotherHand(root);
  return (
    <div ref={root} className={cx(styles.padGroup)} role="group" aria-label="Move the mark">
      <div className={cx(styles.padRow)}>
        <PadButton dir={-1} ten={false} value={value} lim={lim} says={padButton(s, -1, false)} onStep={onStep} shell={shell} describedBy={reason ? id : undefined} waiting={waiting} />
        <PadButton dir={1} ten={false} value={value} lim={lim} says={padButton(s, 1, false)} onStep={onStep} shell={shell} describedBy={reason ? id : undefined} waiting={waiting} />
      </div>
      <div className={cx(styles.padRow)}>
        <PadButton dir={-1} ten value={value} lim={lim} says={padButton(s, -1, true)} onStep={onStep} shell={shell} describedBy={reason ? id : undefined} waiting={waiting} />
        <PadButton dir={1} ten value={value} lim={lim} says={padButton(s, 1, true)} onStep={onStep} shell={shell} describedBy={reason ? id : undefined} waiting={waiting} />
      </div>
      {reason && (
        <p id={id} className={cx(text.m, styles.padReason)} data-pad-reason>
          {reason}
        </p>
      )}
    </div>
  );
}

/** The phone's tick (O8): a switch the confirmation's press toggles through its label; it is display: none, and the flash on the lights is the confirmation. */
function useTick(): { tick: () => void; node: ReactNode } {
  const id = useId();
  const label = useRef<HTMLLabelElement>(null);
  return {
    tick: () => label.current?.click(),
    node: (
      <span className={cx(styles.tick)} aria-hidden="true">
        <input id={id} type="checkbox" {...{ switch: '' }} tabIndex={-1} />
        <label ref={label} htmlFor={id} />
      </span>
    ),
  };
}

/** The walk's point: what to do, the ruler, the pad, the confirmation and what goes wrong. Under the point's subject. */
export function PointControls({ s, practice, shell, problems, lead, onLight }: { s: Session; practice: boolean; shell: Shell; problems: ReactNode; lead?: ReactNode; onLight?: (light: number) => void }) {
  const m = mark(s)!;
  const acts = useCalActs();
  const lim = padLimits(m);
  const live = useLive(['cal'], m.light, (v, _group, id) => press('cal.set', { light: v, expect: { point: id } }), { things: [] }); // the walk's own point: no other hand writes it
  const shown = live.value;
  useEffect(() => onLight?.(shown), [shown, onLight]);
  // At a desk, the key table's Calibrate row: on the picture, the arrows move the mark one light, as the pad does.
  // While a save's outcome is not known, the keys wait with the pad (FX3b review 3, M1).
  const waiting = useWaiting(); // a save's outcome not known: what acts on the session as it was waits (FX3b review 2, M1)
  useCalKeys(shell === 'desktop' && !waiting, s.lighting, pointKey(s.target), (dir) => live.setting.complete(step(shown, dir, lim)));
  const moving = shown !== m.light;
  const { busy, error, refused, run } = useOutcome();
  const { tick, node } = useTick();
  const end = s.target?.kind === 'end';
  const at = corner(s);
  const endNow = s.strips?.find((p) => p.run === s.target?.run)?.end;
  const ends = end ? endSays(s, shown) : null;
  const other = useOutcome();
  const restore = useOutcome(); // its own outcome, so a refusal's Try again is on it alone (S1)
  return (
    <>
      {lead}
      {/* What the decision needs is in view with its buttons (WS9, WS6): the instruction, the ruler with its key and the
          mark's light are at the foot with the pad; the line with Undo, the locator and where to stand give way above. */}
      <Foot shell={shell}>
      <h2 className={cx(shell === 'phone' && instruction(s).length <= 44 ? text.d2 : text.h, styles.instruction)} data-instruction>
        {instruction(s)}
      </h2>
      <Ruler s={s} end={end} />
      <MarkLine s={s} />
      <Pad value={shown} lim={lim} s={s} onStep={(v) => live.setting.complete(v)} shell={shell} waiting={waiting} />
      {live.error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {live.error}
        </p>
      )}
      {node}
      <Button
        tone="primary"
        size="lg"
        block
        icon="check"
        className={cx(styles.main, shell === 'phone' && styles.big)}
        changesLights
        busy={busy || moving || waiting || s.writing === true}
        error={error}
        onPress={() => {
          tick();
          const entered = `light ${shown.toLocaleString('en-US')}`;
          const set = end
            ? `light ${(endNow?.light ?? m.light).toLocaleString('en-US')}${endNow?.source === 'measured' ? '' : ', from the config'}`
            : at
              ? `light ${at.light.toLocaleString('en-US')}${at.source === 'measured' ? '' : ', estimated'}`
              : `light ${m.light.toLocaleString('en-US')}`;
          run(acts.confirm(shown, s.rev), backFrom(shell), {
            kind: end ? 'end' : 'corner',
            entered,
            ref: end ? { kind: 'end', run: s.target?.run ?? '', light: shown } : { kind: 'corner', run: s.target?.run ?? '', node: s.target?.node ?? '', light: shown },
          });
        }}
      >
        {retryWords(refused, end ? SAY.confirmEnd : practice ? SAY.confirmPractice : SAY.confirm)}
      </Button>
      {ends ? (
        <>
          <p className={cx(text.b, styles.says)} data-end-says>
            {ends.line}
          </p>
          <div className={cx(styles.others)}>
            <Button tone="quiet" size="lg" block className={cx(shell === 'phone' && styles.big)} changesLights busy={other.busy || waiting} error={other.error} onPress={() => other.run(acts.skip(s.rev), backFrom(shell))}>
              {ends.noChange}
            </Button>
            {ends.config && (
              <Button tone="quiet" size="lg" block className={cx(shell === 'phone' && styles.big)} changesLights busy={restore.busy || waiting} error={restore.error} onPress={() => restore.run(acts.restore(s.rev), undefined, { kind: 'config', entered: `${(endNow?.config ?? 0).toLocaleString('en-US')} lights`, ref: { kind: 'config', end: s.target?.run ?? '' } })}>
                {retryWords(restore.refused, ends.config)}
              </Button>
            )}
          </div>
        </>
      ) : (
        problems
      )}
      </Foot>
    </>
  );
}

/** The three buttons for what goes wrong, sharing their line by their words. */
export function Problems({ s, shell, onCantSee }: { s: Session; shell: Shell; onCantSee: () => void }) {
  const acts = useCalActs();
  const skip = useOutcome();
  const ends = useOutcome();
  const waiting = useWaiting(); // a save's outcome not known: what acts on the session as it was waits (FX3b review 2, M1)
  const inPass = !!s.pass;
  const end = s.strips?.find((p) => p.run === s.target?.run)?.end.end ?? 'last';
  return (
    <div className={cx(styles.problems, shell === 'desktop' && styles.deskProblems)} data-problems>
      <Button tone="quiet" size={shell === 'phone' ? 'lg' : 'md'} className={cx(shell === 'phone' && styles.big)} opens="dialog" changesLights onPress={onCantSee}>
        {SAY.cantSee}
      </Button>
      <Button tone="quiet" size={shell === 'phone' ? 'lg' : 'md'} className={cx(shell === 'phone' && styles.big)} changesLights busy={ends.busy || waiting} error={ends.error} disabled={inPass ? 'Finish or stop measuring all again first.' : null} onPress={() => ends.run(acts.endsEarly(end))}>
        {SAY.endsEarly}
      </Button>
      <Button tone="quiet" size={shell === 'phone' ? 'lg' : 'md'} className={cx(shell === 'phone' && styles.big)} changesLights busy={skip.busy || waiting} error={skip.error} onPress={() => skip.run(acts.skip(s.rev), backFrom(shell))}>
        {SAY.skip}
      </Button>
    </div>
  );
}

/** The answers to "Can't see it": tapping one does it. */
/** onDone is told, once an answer is done, whether the session as it left it returns to progress by strip. */
export function Answers({ s, shell, onDone }: { s: Session; shell: Shell; onDone: (toList: boolean) => void }) {
  const acts = useCalActs();
  const m = mark(s);
  const { busy, error, refused, run } = useOutcome();
  const [pressed, setPressed] = useState<string | null>(null); // the answer last pressed: a refused save's says Try again (S1)
  const waiting = useWaiting(); // a save's outcome not known: what acts on the session as it was waits (FX3b review 2, M1)
  const light = `light ${(m?.light ?? 0).toLocaleString('en-US')}`;
  return (
    <div className={cx(styles.answers)}>
      <ul className={cx(styles.answerList)}>
        {answers(s).map((a) => (
          <li key={a.id}>
            <AnswerButton
              a={refused && pressed === a.id && (a.id === 'out' || a.id === 'works') ? { ...a, title: retryWords(true, a.title) } : a}
              shell={shell}
              busy={busy || waiting}
              onPress={() => {
                setPressed(a.id);
                run(
                  a.id === 'way' ? acts.skip(s.rev) : a.id === 'dark' ? acts.dark(s.rev) : acts.out(a.id === 'works', m?.light ?? 0, s.rev),
                  (out) => {
                    if (out.kind === 'done') onDone(returnsToList(calNow() ?? undefined));
                  },
                  a.id === 'out' || a.id === 'works' ? { kind: a.id, entered: light, ref: { kind: a.id, controller: m?.controller ?? '', index: m?.index ?? -1 } } : undefined,
                );
              }}
            />
          </li>
        ))}
      </ul>
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
      <p className={cx(text.b, styles.foot)}>{SAY.answersFoot}</p>
    </div>
  );
}

/** One answer to "Can't see it": what it is and what it does to this corner, in the words of its case (drawn on /kit too). */
export function AnswerButton({ a, shell, busy = false, error, onPress, demo, disabled }: { a: Answer; shell: Shell; busy?: boolean; error?: string | null | undefined; onPress?: () => void; demo?: Demo | undefined; disabled?: string | null }) {
  return (
    <Button tone="gray" size="lg" block className={cx(styles.answer, shell === 'phone' && styles.big)} changesLights busy={busy} error={error} demo={demo} disabled={disabled ?? null} {...(onPress ? { onPress } : {})}>
      {/* Its mark at the icon family's standard size, readable at arm's length (FX3b, WS59). */}
      <Icon name={a.icon} className={cx(styles.answerMark)} />
      <span className={cx(styles.answerWords)} data-answer={a.id}>
        <span className={cx(text.h)}>{a.title}</span>
        <span className={cx(text.b, styles.answerSays)}>{a.says}</span>
      </span>
    </Button>
  );
}

/** The line that says what was just done, with its Undo (the session's last step, whoever made it), and the last minute's line. */
/** noBack: the line is drawn outside a point's subject (wall photo mode), so a pass's Back is not offered there. */
/** where: the screen it is on, for whether a corner's line names its strip (FX5b, WR3): a point's, the start screen, the list. */
export function DoneLine({ s, now, shell, noBack = false, where = 'point' }: { s: Session; now: number; shell: Shell; noBack?: boolean; where?: 'point' | 'list' | 'start' }) {
  const acts = useSessionActs();
  const unit = useUnit(); // a gap's length in this device's unit, followed (WS37; FX3b review 1, S2)
  const d = doneLine(s, unit, where);
  const undo = useOutcome();
  const keep = useOutcome();
  const waiting = useWaiting(); // a save's outcome not known: what acts on the session as it was waits (FX3b review 2, M1)
  const left = s.lighting && s.stops_at ? (Date.parse(s.stops_at) - now) / 1000 : null;
  const stops = stopsLine(left);
  if (!d && !stops) return null;
  return (
    <div className={cx(styles.lines)}>
      {d && (
        <div className={cx(styles.done, shell === 'desktop' && styles.deskDone, d.quiet && styles.doneQuiet, !s.lighting && !s.photo && styles.doneIdle)} data-done data-quiet={d.quiet || undefined}>
          {d.drawn ? (
            <p className={cx(text.m, styles.doneText, styles.doneSplit)} data-done-drawn>
              <span className={cx(styles.spoken)}>{d.text}</span>
              <span className={cx(styles.doneLead)} aria-hidden="true" data-done-lead>{d.drawn.lead}</span>
              <span className={cx(styles.doneTail)} aria-hidden="true">{d.drawn.tail}</span>
            </p>
          ) : (
            <p className={cx(d.quiet ? text.m : text.b, styles.doneText)}>
              {d.next ? (
                <>
                  {/* The space before it stays a place to break, so the light's number is never pulled onto its line, and the
                      light keeps its number beside it ("light 449", a no-break space). */}
                  {`${d.text.slice(0, d.text.length - d.next.length).replace(/ (\d[\d,]*)$/, '\u00a0$1')} `}
                  <span className={cx(styles.doneNext)}>{d.next.trimStart()}</span>
                </>
              ) : (
                d.text
              )}
            </p>
          )}
          {d.back && s.target && !noBack ? (
            <BackButton back={d.back} shell={shell} rev={s.rev} />
          ) : d.undo && d.step ? (
            <Button tone="quiet" size={shell === 'phone' ? 'lg' : 'sm'} icon="undo" label={undo.refused ? `${SAY.tryAgain}: undo calibration’s last step: ${d.undo}` : `Undo calibration’s last step: ${d.undo}`} className={cx(shell === 'phone' && styles.big)} changesLights busy={undo.busy || waiting} error={undo.error} onPress={() => undo.run(acts.undo(d.step!), undefined, { kind: 'undo', entered: `"${d.text}"`, ref: { kind: 'undo', step: d.step! } })}>
              {retryWords(undo.refused, d.undoWords ?? '')}
            </Button>
          ) : null}
        </div>
      )}
      {stops && (
        <div className={cx(styles.done, styles.stops)} data-stops>
          <p className={cx(text.b, styles.doneText)}>{stops}</p>
          <Button tone="quiet" size={shell === 'phone' ? 'lg' : 'sm'} className={cx(shell === 'phone' && styles.big)} changesLights busy={keep.busy} error={keep.error} onPress={() => keep.run(acts.keep())}>
            {SAY.keepGoing}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Inside "measure all again", Back takes back the last corner held, not saved yet (a separate Undo from the saved pass's). Under the point's subject. */
function BackButton({ back, shell, rev }: { back: string; shell: Shell; rev: number }) {
  const acts = useCalActs();
  const { busy, error, run } = useOutcome();
  const waiting = useWaiting(); // a save's outcome not known: what acts on the session as it was waits (FX3b review 2, M1)
  return (
    <Button tone="quiet" size={shell === 'phone' ? 'lg' : 'sm'} icon="undo" label={`Back: ${back}`} className={cx(shell === 'phone' && styles.big)} changesLights busy={busy || waiting} error={error} onPress={() => run(acts.back(rev))}>
      {SAY.back}
    </Button>
  );
}

/** The header's figure: the ring, the count of corners and its arrow. */
export function Ring({ measured, of }: { measured: number; of: number }) {
  const share = of > 0 ? measured / of : 0;
  const r = 9;
  const c = 2 * Math.PI * r;
  return (
    <svg className={cx(styles.ring2)} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle className={cx(styles.ringTrack)} cx={12} cy={12} r={r} />
      <circle className={cx(styles.ringFill)} cx={12} cy={12} r={r} strokeDasharray={`${(share * c).toFixed(2)} ${c.toFixed(2)}`} transform="rotate(-90 12 12)" />
    </svg>
  );
}

/** The progress button at the top right: the ring, the count of corners (never gaps) and an arrow; it opens Calibrate's menu (drawn on /kit too). */
export function ProgressPill({ measured, of, onPress }: { measured: number; of: number; onPress?: () => void }) {
  const count = `${measured.toLocaleString('en-US')} of ${of.toLocaleString('en-US')}`;
  return (
    <AriaButton className={cx(styles.progressBtn)} aria-label={`${count} corners measured. Calibrate’s menu`} aria-haspopup="dialog" data-progress-button {...(onPress ? { onPress } : {})}>
      <Ring measured={measured} of={of} />
      <span className={cx(text.h, text.num)}>{count}</span>
      <Icon name="down" size={18} />
    </AriaButton>
  );
}

/** The stand line and the header's words, for the walk's point. */
export function Stand({ s, site }: { s: Session; site: Site | null }) {
  const line = standLine(s, site);
  if (!line) return null;
  return (
    <p className={cx(text.b, styles.stand)} data-stand>
      <strong className={cx(styles.standLead)}>{line.lead}</strong> <span className={cx(styles.standRest)}>{line.rest}</span>
    </p>
  );
}

/** The gap's number in the unit the buttons move in, and the other unit, which swaps them (the device remembers). */
export function GapControls({ s, shell, problems }: { s: Session; shell: Shell; problems?: ReactNode }) {
  const acts = useCalActs();
  const g = s.gap!;
  const unit = useUnit();
  const [len, setLen] = useState(g.length);
  const [typing, setTyping] = useState(false);
  // What the last save sent, in meters: while its outcome is not known it is what is shown, under "Sent", in whichever
  // unit the device shows, and nothing edits it (the editor and the length buttons wait) (FX3b review 3, M1).
  const [sent, setSent] = useState<number | null>(null);
  const main = useOutcome();
  const says = gapSays(s, unit, main.unknown && sent !== null ? sent : len);
  const back = useOutcome();
  const other = useOutcome();
  const waiting = useWaiting(); // a save's outcome not known: what acts on the session as it was waits (M1)
  const swap = () => setUnit(unit === 'ft' ? 'm' : 'ft');
  const lim: PadLimits = { lo: 0.01, hi: 100, loReason: null, hiReason: null };
  const steps = (dir: 1 | -1, big: boolean) => setLen((x) => Math.min(lim.hi, Math.max(lim.lo, gapStep(x, unit, dir, big))));
  return (
    <>
      <Foot shell={shell}>
      <h2 className={cx(shell === 'phone' && instruction(s).length <= 44 ? text.d2 : text.h, styles.instruction)} data-instruction>
        {instruction(s)}
      </h2>
      <div className={cx(styles.gapNumber)}>
        {/* A save refused (WS3): the length typed stays, labeled as not saved, apart from the one set. Its answer not
            come (FX3b review 2, M1): labeled as sent, saying neither saved nor not saved, until it is known. */}
        {(main.refused || main.unknown) && !typing && (
          <p className={cx(text.cap, styles.gapLabel)} data-gap-entered={main.unknown ? 'sent' : 'not-saved'}>
            {main.unknown ? SAY.sent : SAY.notSaved}
          </p>
        )}
        {typing ? (
          <NumberEditor label="The gap" initial={says.number} decimal disabled={null} read={(t) => readLength(t, unit)} onApply={(v) => { setLen(v); setTyping(false); }} onCancel={() => setTyping(false)} />
        ) : (
          <AriaButton className={cx(text.d1, styles.gapFigure)} aria-label={`${says.number}. Type the length`} data-opens="editor" data-gap-number isDisabled={waiting} onPress={() => setTyping(true)}>
            {says.number}
          </AriaButton>
        )}
        <AriaButton className={cx(text.b, styles.gapOther)} aria-label={`${says.other}: show it in ${unit === 'ft' ? 'meters' : 'feet and inches'}`} data-gap-unit onPress={swap}>
          {says.other} · {says.config}
        </AriaButton>
        {main.refused && main.set && (
          <p className={cx(text.b, styles.gapSet)} data-gap-set>
            {SAY.setNow} {main.set}
          </p>
        )}
      </div>
      <div className={cx(styles.padGroup)} role="group" aria-label="Change the length">
        <div className={cx(styles.padRow)}>
          <LengthButton words={unit === 'ft' ? 'one inch shorter' : 'one centimeter shorter'} n="1" dir={-1} onStep={() => steps(-1, false)} shell={shell} big waiting={waiting} />
          <LengthButton words={unit === 'ft' ? 'one inch longer' : 'one centimeter longer'} n="1" dir={1} onStep={() => steps(1, false)} shell={shell} big waiting={waiting} />
        </div>
        <div className={cx(styles.padRow)}>
          <LengthButton words={unit === 'ft' ? 'foot' : '10 cm'} name={unit === 'ft' ? 'One foot shorter' : 'Ten centimeters shorter'} n={unit === 'ft' ? '1' : '10'} dir={-1} onStep={() => steps(-1, true)} shell={shell} big={false} waiting={waiting} />
          <LengthButton words={unit === 'ft' ? 'foot' : '10 cm'} name={unit === 'ft' ? 'One foot longer' : 'Ten centimeters longer'} n={unit === 'ft' ? '1' : '10'} dir={1} onStep={() => steps(1, true)} shell={shell} big={false} waiting={waiting} />
        </div>
      </div>
      <Button tone="primary" size="lg" block icon="check" className={cx(styles.main, shell === 'phone' && styles.big)} changesLights disabled={typing ? 'Apply the length typed first.' : null} busy={main.busy || waiting || s.writing === true} error={main.error} onPress={() => { setSent(len); main.run(acts.confirmGap(len, s.rev), backFrom(shell), { kind: 'gap', entered: lengthText(len, unit), unit, ref: { kind: 'gap', from: s.target?.from ?? '', to: s.target?.to ?? '', meters: len } }); }}>
        {main.refused ? SAY.tryAgain : SAY.confirmGap}
      </Button>
      <p className={cx(text.b, styles.says)}>{says.line}</p>
      <div className={cx(styles.others)}>
        <Button tone="quiet" size="lg" block className={cx(shell === 'phone' && styles.big)} changesLights busy={other.busy || waiting} error={other.error} onPress={() => other.run(acts.skip(s.rev), backFrom(shell))}>
          {says.skip}
        </Button>
        {says.restore && (
          <Button
            tone="quiet"
            size="lg"
            block
            className={cx(shell === 'phone' && styles.big)}
            changesLights
            busy={back.busy || waiting}
            error={back.error}
            onPress={() => back.run(acts.restore(s.rev), undefined, { kind: 'config', entered: lengthText(g.config, unit), unit, ref: { kind: 'config', from: s.target?.from ?? '', to: s.target?.to ?? '' } })}
          >
            {retryWords(back.refused, says.restore)}
          </Button>
        )}
      </div>
      {problems}
      </Foot>
    </>
  );
}

/** A button of the gap's pad: the length typed changes on the screen only; nothing is sent until "That's the gap". */
/** name: its spoken name, which way and how far (WS39); else its number and words ("1 one inch longer"). */
function LengthButton({ words, name, n, dir, onStep, shell, big, waiting = false }: { words: string; name?: string; n: string; dir: 1 | -1; onStep: () => void; shell: Shell; big: boolean; waiting?: boolean }) {
  // While a save's outcome is not known, it waits: what was sent stays what is shown (FX3b review 3, M1).
  const g = useGated({ disabled: waiting ? SAY.waiting : null, reasonElsewhere: true });
  const { hold, ...pr } = usePressRepeat((r) => r(onStep)(), g.inert, g.take, g);
  return (
    <Guarded guard={g.guard}>
      <span className={cx(styles.hold)} onPointerDownCapture={hold}>
        <AriaButton className={cx(styles.pad, big ? styles.padBig : styles.padTen, shell === 'desktop' && styles.padDesk)} aria-label={name ?? upperFirst(words)} isDisabled={g.isDisabled} {...pr}>
          <span className={cx(styles.padTop)}>
            {dir < 0 && <Icon name="left" size={big ? 26 : 18} />}
            <span className={cx(big ? styles.padNum : styles.padTenNum, text.num)}>{n}</span>
            {dir > 0 && <Icon name="right" size={big ? 26 : 18} />}
            {!big && <span className={cx(text.b, styles.padUnit)}>{words}</span>}
          </span>
          {big && <span className={cx(text.b, styles.padWords)}>{words}</span>}
        </AriaButton>
      </span>
    </Guarded>
  );
}

/** Wall photo mode's controls: the scope, the brightness, the strips lit, and "Turn the blocks off". */
export function Photo({ s, site, shell, onOff }: { s: Session; site: Site | null; shell: Shell; onOff: () => void }) {
  const p = s.photo!;
  const acts = useSessionActs();
  const scope = useOutcome();
  const off = useOutcome();
  const run = s.strip?.run ?? (p.scope === 'strip' ? p.id : undefined) ?? '';
  const zone = site?.strips?.find((x) => x.id === run)?.zone ?? '';
  const zoneName = site?.zones?.find((z) => z.id === zone)?.name ?? '';
  const stripName = s.strip?.name ?? site?.strips?.find((x) => x.id === run)?.name ?? 'This strip';
  const options = [
    ...(run ? [{ id: 'strip' as const, label: stripName }] : []),
    ...(zone ? [{ id: 'zone' as const, label: zoneName || 'Its zone' }] : []),
    { id: 'everything' as const, label: SAY.everything },
  ];
  return (
    <>
      <p className={cx(text.b, styles.stand)} data-photo-says>
        <strong className={cx(styles.standLead)}>{SAY.takePhoto}</strong>
      </p>
      <h2 className={cx(text.cap, styles.label)}>{SAY.lightUp}</h2>
      <Choice
        label={SAY.lightUp}
        options={options}
        value={(p.scope as 'strip' | 'zone' | 'everything') ?? 'strip'}
        changesLights
        busy={scope.busy}
        onChange={(v) => scope.run(acts.photo(v, run, zone))}
      />
      {scope.error && <p className={cx(text.m, styles.error)} role="alert">{scope.error}</p>}
      <Subject kind="cal" id={`photo:${p.scope}:${p.id ?? ''}`}>
        <PhotoBright bright={p.bright} />
      </Subject>
      <h2 className={cx(text.cap, styles.label)}>
        {(p.strips?.length ?? 0) === 1 ? '1 strip lit' : `${count(p.strips?.length ?? 0)} strips lit`} · every 10th light is white
      </h2>
      <dl className={cx(styles.photoList)}>
        {(p.strips ?? []).map((x) => (
          <div key={x.run} className={cx(styles.photoRow)}>
            <dt className={text.b}>{x.name}</dt>
            <dd className={cx(text.b, text.num)}>{photoRow(x.blocks, x.rest)}</dd>
          </div>
        ))}
      </dl>
      <Button tone="gray" size="lg" block className={cx(styles.main, shell === 'phone' && styles.big)} changesLights busy={off.busy} error={off.error} onPress={() => off.run(acts.photoOff(), (o) => o.kind === 'done' && onOff())}>
        {SAY.turnOff}
      </Button>
      <p className={cx(text.b, styles.says)}>{SAY.blocksStop}</p>
    </>
  );
}

/** The photo's brightness: 40% of full to begin with, whatever the dimmers are set to. A drag sends through the one sender. */
function PhotoBright({ bright }: { bright: number }) {
  const live = useLive(['cal'], Math.round(bright * 100), (v, _group, id) => press('cal.photo', { bright: v / 100, expect: { photo: id.replace(/^photo:/, '') } }), { things: [] }); // the photo's own
  return (
    <>
      <BrightnessStrip label={SAY.brightness} heading={SAY.brightness} value={live.value} changesLights setting={live.setting} />
      {live.error && <p className={cx(text.m, styles.error)} role="alert">{live.error}</p>}
    </>
  );
}

/** Progress by strip: the counts, then what is left to do today, what is measured and what waits for wiring; one row open at a time. */
/** opened: a strip to open first (one chosen on the desk's picture); the list is keyed by it. */
export function Progress({ s, site, practice, shell, onPoint, opened }: { s: Session; site: Site | null; practice: boolean; shell: Shell; onPoint: (key: string, lighting: boolean) => void; opened?: string | null | undefined }) {
  const rows = progressRows(s);
  const head = progressHead(s);
  const [open, setOpen] = useState<string | null>(() => opened ?? (s.target?.run && s.target.kind !== 'gap' ? s.target.run : null));
  const lit = (s.gaps ?? []).filter((x) => x.lights);
  const gapRow = (g: GapProgress) => {
    const i = lit.findIndex((x) => x.target.from === g.target.from && x.target.to === g.target.to);
    return (
      <li key={`${g.target.from}~${g.target.to}`}>
        <Subject kind="cal" id={pointKey(g.target, 'progress')}>
          <PointRow
            title={i >= 0 ? `Gap ${count(i + 1)} of ${count(lit.length)}` : 'A gap'}
            name={g.name}
            sub={g.source === 'measured' ? `Saved as ${lengthText(g.length, 'ft')} · the config says ${lengthText(g.config, 'ft')}` : `The config says ${lengthText(g.config, 'ft')}`}
            verb={g.source === 'measured' ? 'Measure again' : 'Measure'}
            lighting={s.lighting}
            onPoint={onPoint}
            shell={shell}
          />
        </Subject>
      </li>
    );
  };
  const stripRows = (list: StripProgress[]) =>
    list.map((p) => (
      <li key={p.run} className={cx(styles.stripItem)}>
        <StripRow p={p} site={site} s={s} open={open === p.run} onOpen={() => setOpen(open === p.run ? null : p.run)} onPoint={onPoint} shell={shell} />
      </li>
    ));
  return (
    <div className={cx(styles.progress, shell === 'desktop' && styles.deskProgress)} data-progress>
      <div className={cx(styles.progressHead)}>
        <p className={cx(shell === 'phone' ? text.h : text.b, styles.progressTitle)}>{head.title}</p>
        <p className={cx(text.m, styles.progressSub)}>{head.sub}</p>
        {/* On the phone the list's own warm line is beside its Stop (LitStop), once (FX5b, WR39); at a desk it is here. */}
        {shell === 'desktop' && <WarmLine s={s} practice={practice} site={site} where="list" />}
      </div>
      {(rows.left.length > 0 || rows.gapsLeft.length > 0) && (
        <section aria-label="Left to do today">
          {/* Counted as its rows are: gaps and strips each by their number (WS41). */}
          <h3 className={cx(text.cap, styles.label)}>
            Left to do today
            {rows.gapsLeft.length ? ` · ${rows.gapsLeft.length === 1 ? '1 gap' : `${count(rows.gapsLeft.length)} gaps`}` : ''}
            {rows.left.length ? ` · ${rows.left.length === 1 ? '1 strip' : `${count(rows.left.length)} strips`}` : ''}
          </h3>
          <ul className={cx(styles.rows)}>
            {rows.gapsLeft.map(gapRow)}
            {stripRows(rows.left)}
          </ul>
        </section>
      )}
      {(rows.measured.length > 0 || rows.gapsMeasured.length > 0) && (
        <section aria-label="Measured">
          <h3 className={cx(text.cap, styles.label)}>Measured · {rows.measured.length === 1 ? '1 strip' : `${count(rows.measured.length)} strips`}</h3>
          <ul className={cx(styles.rows)}>
            {rows.gapsMeasured.map(gapRow)}
            {stripRows(rows.measured)}
          </ul>
        </section>
      )}
      {rows.waiting.length > 0 && (
        <section aria-label="Waiting for wiring">
          <h3 className={cx(text.cap, styles.label)}>Waiting for wiring · {rows.waiting.length === 1 ? '1 strip' : `${count(rows.waiting.length)} strips`}</h3>
          <ul className={cx(styles.rows)}>{stripRows(rows.waiting)}</ul>
        </section>
      )}
      {rows.straight.length > 0 && (
        <ul className={cx(styles.rows)}>
          <li className={cx(styles.stripItem)}>
            <AriaButton className={cx(styles.stripHead)} aria-expanded={open === '__straight'} onPress={() => setOpen(open === '__straight' ? null : '__straight')}>
              <span className={cx(text.h, styles.stripName)}>{rows.straight.length === 1 ? '1 straight strip' : `${rows.straight.length} straight strips`}</span>
              <Icon name={open === '__straight' ? 'up' : 'down'} size={18} />
            </AriaButton>
            {open === '__straight' && (
              <ul className={cx(styles.straight)}>
                {rows.straight.map((p) => (
                  <li key={p.run} className={cx(styles.straightRow)}>
                    <span className={text.b}>{p.name}</span>
                    {p.lights && (
                      <Subject kind="cal" id={pointKey({ kind: 'end', run: p.run, end: p.end.end }, 'progress')}>
                        <PointTile title={endTile(p).title} sub={endTile(p).sub} outlined={endTile(p).config} lighting={s.lighting} onPoint={onPoint} shell={shell} />
                      </Subject>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        </ul>
      )}
    </div>
  );
}

/** A strip's row: its name, place, pips and count; open, its corners two to a line, its end and "Measure all N again". */
function StripRow({ p, site, s, open, onOpen, onPoint, shell }: { p: StripProgress; site: Site | null; s: Session; open: boolean; onOpen: () => void; onPoint: (key: string, lighting: boolean) => void; shell: Shell }) {
  const st = site?.strips?.find((x) => x.id === p.run);
  const placeName = st ? (site?.places?.find((x) => x.id === st.place)?.name ?? '') : '';
  const place = placeName === p.name ? '' : placeName;
  return (
    <>
      <StripHead p={p} place={place} open={open} onOpen={onOpen} />
      {open && (
        <div className={cx(styles.stripBody)}>
          {!p.lights ? (
            <p className={cx(text.b, styles.says)}>{SAY.waitingWiring}</p>
          ) : (
            <>
              <p className={cx(text.b, styles.says)}>{s.lighting ? SAY.tapCorner : SAY.tapCornerIdle}</p>
              <ul className={cx(styles.tiles)}>
                {(p.corners ?? []).map((c: CornerInfo) => (
                  <li key={c.node}>
                    <Subject kind="cal" id={pointKey({ kind: 'anchor', run: p.run, node: c.node }, 'progress')}>
                      <PointTile title={cornerTile(c).title} sub={cornerTile(c).sub} outlined={cornerTile(c).estimated} lighting={s.lighting} onPoint={onPoint} shell={shell} />
                    </Subject>
                  </li>
                ))}
                <li>
                  <Subject kind="cal" id={pointKey({ kind: 'end', run: p.run, end: p.end.end }, 'progress')}>
                    <PointTile title={endTile(p).title} sub={endTile(p).sub} outlined={endTile(p).config} lighting={s.lighting} onPoint={onPoint} shell={shell} />
                  </Subject>
                </li>
              </ul>
              {p.measured > 0 && (
                <Subject kind="cal" id={pointKey({ kind: 'anchor', run: p.run, node: p.corners?.[0]?.node ?? '' }, 'progress')}>
                  <PassButton total={p.total} shell={shell} rev={s.rev} />
                </Subject>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}

/** A strip's row in progress by strip: its name, place, pips (filled is measured) and count; it opens to its corners (drawn on /kit too). */
export function StripHead({ p, place, open, onOpen }: { p: StripProgress; place: string; open: boolean; onOpen?: () => void }) {
  const pips = pipsOf(p);
  return (
    <AriaButton className={cx(styles.stripHead, open && styles.stripOpen)} aria-expanded={open} data-strip={p.run} {...(onOpen ? { onPress: onOpen } : {})}>
      <span className={cx(styles.stripWords)}>
        <span className={cx(text.h, styles.stripName)}>{p.name}</span>
        <span className={cx(text.m, styles.stripSub)}>{[place, p.left_now ? 'left for now' : ''].filter(Boolean).join(' · ')}</span>
      </span>
      <span className={cx(styles.pips)} aria-hidden="true">
        {pips.map((on, i) => (
          <span key={i} className={cx(styles.pip, on && styles.pipOn)} />
        ))}
      </span>
      <span className={cx(text.b, text.num, styles.stripCount)}>
        {p.measured} of {p.total}
      </span>
      <Icon name={open ? 'up' : 'down'} size={18} />
    </AriaButton>
  );
}

/** A corner's (or a strip's end's) tile in progress by strip: its words; outlined while still estimated (drawn on /kit too). */
export function TileButton({ title, sub, outlined, shell, busy = false, error, changesLights = false, onPress, demo }: { title: string; sub: string; outlined: boolean; shell: Shell; busy?: boolean; error?: string | null | undefined; changesLights?: boolean; onPress?: () => void; demo?: Demo | undefined }) {
  return (
    <Button tone={outlined ? 'quiet' : 'gray'} size={shell === 'phone' ? 'lg' : 'md'} block className={cx(styles.tile, shell === 'phone' && styles.big)} changesLights={changesLights} busy={busy} error={error} demo={demo} {...(onPress ? { onPress } : {})}>
      <span className={cx(styles.tileWords)}>
        <span className={text.h}>{title}</span>
        <span className={cx(text.m, styles.tileSub)}>{sub}</span>
      </span>
    </Button>
  );
}

/** A corner, an end or a gap in progress by strip: idle, it aims the start button (an address; nothing is sent); lighting, the ruler moves there. */
function PointTile({ title, sub, outlined, lighting, onPoint, shell }: { title: string; sub: string; outlined: boolean; lighting: boolean; onPoint: (key: string, lighting: boolean) => void; shell: Shell }) {
  const acts = useCalActs();
  const sub2 = useSubjectKey();
  const { busy, error, run } = useOutcome();
  const waiting = useWaiting(); // a save's outcome not known: what acts on the session as it was waits (FX3b review 2, M1)
  return (
    <TileButton
      title={title}
      sub={sub}
      outlined={outlined}
      shell={shell}
      changesLights={lighting}
      busy={busy || (lighting && waiting)}
      error={error}
      onPress={() => (lighting ? run(acts.aim(), (o) => o.kind === 'done' && onPoint(sub2, true)) : onPoint(sub2, false))}
    />
  );
}

/** The point's key: its subject's id (acts.ts's pointKey). */
function useSubjectKey(): string {
  return useSubjectOf(['cal'], 'PointTile').id;
}

/** A gap's row in progress by strip. */
/** A gap's row (WS62): a short title, its full name in ordinary weight under it, then what is known of its length. */
function PointRow({ title, name, sub, verb, lighting, onPoint, shell }: { title: string; name: string; sub: string; verb: string; lighting: boolean; onPoint: (key: string, lighting: boolean) => void; shell: Shell }) {
  const acts = useCalActs();
  const key = useSubjectKey();
  const { busy, error, run } = useOutcome();
  return (
    <Reasoned reason={null} error={error} block>
      {() => (
        <AriaButton className={cx(styles.gapRow, shell === 'phone' && styles.big)} isPending={busy} data-gap-row onPress={() => (lighting ? run(acts.aim(), (o) => o.kind === 'done' && onPoint(key, true)) : onPoint(key, false))}>
          {/* A gap's own mark, the kit's (FX6b, WT21; WR24): the dot-cross-dot is a light that is out, and only that. */}
          <span className={cx(styles.markWrap)} data-mark={MARKS.gap.icon} aria-hidden="true">
            <Icon name={MARKS.gap.icon} />
          </span>
          <span className={cx(styles.stripWords)}>
            <span className={cx(text.h, styles.stripName)}>{title}</span>
            <span className={cx(text.b, styles.gapFull)}>{name}</span>
            <span className={cx(text.m, styles.stripSub)}>{sub}</span>
          </span>
          <span className={cx(text.b, styles.measure)}>{verb}</span>
          <Icon name="right" size={18} />
        </AriaButton>
      )}
    </Reasoned>
  );
}

/**
 * PassOpen is an open "measure all again" pass on a screen that lights nothing (WP21, F3): what is open, and its way
 * out, Stop (cal.stop ends a pass whether or not anything is lit, keeping every old measurement). Start, beside it,
 * goes on with the pass.
 */
export function PassOpen({ line, shell }: { line: string; shell: Shell }) {
  const acts = useSessionActs();
  const { busy, error, run } = useOutcome();
  return (
    <>
      <p className={cx(text.b, styles.says)} data-pass-open>{line}</p>
      <Button tone="quiet" size="lg" block className={cx(shell === 'phone' && styles.big)} busy={busy} error={error} onPress={() => run(acts.stop())}>
        {SAY.passStop}
      </Button>
    </>
  );
}

/** "Measure all N again": aims the session at the strip's first corner for a pass; it lights nothing that was not lit. */
function PassButton({ total, shell, rev }: { total: number; shell: Shell; rev: number }) {
  const acts = useCalActs();
  const { busy, error, run } = useOutcome();
  const waiting = useWaiting(); // a save's outcome not known: what acts on the session as it was waits (FX3b review 2, M1)
  return (
    <Button tone="quiet" size="lg" block className={cx(styles.passBtn, shell === 'phone' && styles.big)} busy={busy || waiting} error={error} onPress={() => run(acts.pass(rev), (o) => o.kind === 'done' && shell === 'phone' && navigate('workshop/calibrate'))}>
      Measure all {total} again
    </Button>
  );
}

export { header };

function upperFirst(t: string): string {
  return t && t[0]!.toUpperCase() + t.slice(1);
}
