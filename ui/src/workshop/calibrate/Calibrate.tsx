// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Calibrate on the phone (W3a, W3b; p-calibrate and its five problem
// pictures): one thumb in the dark. A task screen: the header (the X, the
// strip and which corner, the progress button that opens the menu), the
// line that says what was just done with its Undo, the locator, where to
// stand, the instruction, the ruler, the pad, "It's on the corner" and the
// three buttons for what goes wrong. Every way in is idle: the start
// screen's warm Start is the first press that lights anything. The session
// is the server's and every screen's, so another screen shows the same
// point and its presses move this one on at once.
//
// While it lights, the screen keeps the phone awake (a wake lock). The
// light ends in three ways only: the X (Stop calibrating at a desk), at
// once; ten minutes after the last touch on any screen of the session, by
// the server's clock; and a server restart. A closed tab or a lost link
// ends nothing: the next screen to arrive finds it lighting and says so.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { closeTo, navigate } from '../../app/router.ts';
import { Link } from '../../app/Link.tsx';
import type { Outcome } from '../../api/commands.ts';
import { Heading } from '../../app/Screens.tsx';
import { Shape } from '../../app/Shape.tsx';
import { useSite } from '../../app/useSite.ts';
import type { Site } from '../../api/types.gen.ts';
import { Button } from '../../kit/Button.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { Subject } from '../../kit/subject.ts';
import { fromOf, pointKey, targetOf, useCalActs, useSessionActs, type OpenedFrom } from './acts.ts';
import { askedOf, counts, header, idleLine, inSentence, leftLine, mark, pathFor, progressCount, SAY, screenOf, startAim, type Session } from './cal.ts';
import { Answers, DoneLine, Foot, FootSlot, LitStop, PassOpen, ProgressPill, GapControls, Locator, Photo, PointControls, Problems, Progress, Ring, Stand, useOutcome, WarmLine } from './Parts.tsx';
import { useWaiting } from './readback.ts';
import { useCal, useLooksOn, useNow } from './useCal.ts';
import { aimedSince, stoppedHere } from './visit.ts';
import styles from './Calibrate.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';

/** The progress button at the top right: the ring, the count of corners and an arrow; it opens Calibrate's menu. */
function ProgressButton({ s }: { s: Session }) {
  return <ProgressPill measured={s.measured} of={s.anchors} onPress={() => navigate('workshop/calibrate/menu')} />;
}

/** The header: the X (lighting: stop; idle: close), the strip and which corner, and the progress button. */
function Head({ s, site, title, sub }: { s: Session; site: Site | null; title?: string; sub?: string }) {
  const acts = useSessionActs();
  const stop = useOutcome();
  const h = header(s, site, true);
  const lit = s.lighting || !!s.photo;
  return (
    <header className={cx(styles.head, (title ?? h.title).length > 14 && styles.long, lit && styles.lit)}>
      <AriaButton
        className={cx(styles.x, lit && styles.xStop)}
        aria-label={lit ? 'Stop calibrating: its lights go off, nothing measured is lost' : 'Close Calibrate'}
        isPending={stop.busy}
        data-x={lit ? 'stop' : 'close'}
        onPress={() => (lit ? stop.run(acts.stop()) : navigate('workshop'))}
      >
        <Icon name="x" />
        {/* While lit the X stops the real lights, and says so in a word (FX3b, WS13); idle it is the plain close. */}
        {lit && (
          <span className={cx(text.b, styles.xWord)} aria-hidden="true">
            Stop
          </span>
        )}
      </AriaButton>
      <div className={styles.headWords}>
        <Heading className={cx(text.h, styles.title)}>{title ?? h.title}</Heading>
        {(sub ?? h.sub) && <p className={cx(text.b, styles.sub)}>{sub ?? h.sub}</p>}
      </div>
      <ProgressButton s={s} />
      {stop.error && (
        <p className={cx(text.m, styles.error, styles.headError)} role="alert">
          {stop.error}
        </p>
      )}
    </header>
  );
}

/** useWakeLock keeps the phone's screen on while the session lights (where the browser allows it; it never lights or sends anything). */
function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const nav = navigator as Navigator & { wakeLock?: { request(kind: 'screen'): Promise<{ release(): Promise<void> }> } };
    if (!nav.wakeLock) return;
    let lock: { release(): Promise<void> } | null = null;
    let gone = false;
    const take = () =>
      nav.wakeLock!.request('screen').then(
        (l) => {
          if (gone) void l.release();
          else lock = l;
        },
        () => {},
      );
    void take();
    const shown = () => document.visibilityState === 'visible' && !gone && void take();
    document.addEventListener('visibilitychange', shown);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', shown);
      void lock?.release();
    };
  }, [on]);
}

/** The screen's frame: a column the height of the window, the locator giving way first. */
/**
 * The phone's frame (review 2, S1; FX3b, WS9): a column the height of the window, the header at its top, then the
 * rest, with what is pressed (the pad, the reason under it, the confirmation and its alternatives: Foot puts them
 * there) at its foot. The locator gives way first, down to 104 px, then useRoom's levels; when there is still not room
 * (large text), the page scrolls as a whole, the foot with it.
 */
/**
 * useRoom applies the design's room rule past what CSS can see (FX3b, WS9; FX5b, WR2): when the screen is taller than
 * the window once the locator has given way (to 104 px, by its flex basis), the second sentence of where to stand goes
 * (data-tight 1), then "Back to the list" (2). The mark's light is never dropped. It measures, from nothing hidden,
 * whenever the screen's size changes (a step's line, a text size, the window), in an effect: nothing is written in a
 * render.
 */
function useRoom(screen: HTMLDivElement | null): void {
  useLayoutEffect(() => {
    if (!screen) return;
    const fit = () => {
      let level = 0;
      screen.dataset.tight = '0';
      while (screen.scrollHeight > window.innerHeight + 1 && level < 2) {
        level += 1;
        screen.dataset.tight = String(level);
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(screen);
    window.addEventListener('resize', fit);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [screen]);
}

function Frame({ head, children, kind }: { head: ReactNode; children: ReactNode; kind: string }) {
  const [foot, setFoot] = useState<HTMLDivElement | null>(null);
  const [screen, setScreen] = useState<HTMLDivElement | null>(null);
  useRoom(screen);
  return (
    <div ref={setScreen} className={styles.screen} data-calibrate={kind}>
      {head}
      <FootSlot.Provider value={foot}>
        <div className={cx(styles.scroll)} data-calibrate-scroll>
          {children}
        </div>
      </FootSlot.Provider>
      <div ref={setFoot} className={cx(styles.foot)} data-calibrate-foot />
    </div>
  );
}

/**
 * The start screen: how many corners and gaps are left, where the walk
 * starts (or what the address aims at), "Nothing is lit yet" (the design's; FX5b, WR37), and the warm
 * Start, the one press that lights the house at all.
 */
function StartScreen({ s, site, practice, query, now }: { s: Session; site: Site | null; practice: boolean; query: Readonly<Record<string, string>>; now: number }) {
  const aim = startAim(s, site, askedOf(query));
  // A stop seen on this arrival, with nothing new aimed at, is told as now; else it carries its time (FX5b, WR3).
  const looksOn = useLooksOn();
  const idle = idleLine(s, { here: stoppedHere(), aimed: aimedSince(query), looksOn });
  return (
    <Frame kind="idle" head={<Head s={s} site={site} title={SAY.title} sub="" />}>
      <DoneLine s={s} now={now} shell="phone" where="start" />
      <Locator s={aimed(s, aim.target)} practice={practice} site={site} shell="phone" light={null} />
      <div className={styles.body}>
        <p className={cx(text.b, styles.stand)} data-idle-line>
          <strong className={styles.standLead}>{idle.lead}</strong> <span className={styles.standRest}>{idle.rest}</span>
        </p>
        <Foot shell="phone">
        {aim.note && aim.list && (
          <p className={cx(text.b, styles.says)} data-all-measured>
            {aim.note}{' '}
            <Link to={`workshop/calibrate/strips?strip=${encodeURIComponent(aim.list)}`}>Its corners, to measure one again</Link>
          </p>
        )}
        {aim.pass && <PassOpen line={aim.pass} shell="phone" />}
        {aim.target ? (
          <>
            {/* The line names the point only when the button does not (WS40): the walk's plain Start, or a gap's. */}
            <p className={cx(text.b, styles.says)}>{aim.what && (aim.label === SAY.start || aim.label === SAY.startGap) ? `It starts at ${inSentence(aim.what)}.` : ''}</p>
            <Subject kind="cal" id={pointKey(aim.target, aim.from)}>
              <StartButton label={aim.label} cannot={aim.cannot} practice={practice} shell="phone" from={aim.from} rev={s.rev} />
            </Subject>
          </>
        ) : (
          <p className={cx(text.h, styles.finished)} data-finished>
            {leftLine(s)}
          </p>
        )}
        <Button tone="quiet" size="lg" block className={cx(styles.big)} onPress={() => navigate('workshop/calibrate/strips')}>
          {SAY.progress}
        </Button>
        </Foot>
      </div>
    </Frame>
  );
}

/** The session as the start screen's locator shows it: the strip it would start on chosen. */
function aimed(s: Session, t: Session['target'] | null): Session {
  return t ? { ...s, target: t } : s;
}

/**
 * dropCorner, once a Start is done, keeps of the address only the strip it asked for (FX3b, WS10): after a stop, the
 * start screen works out the strip's first corner not measured again, never the corner it was first opened on.
 */
function dropCorner(out: Outcome): void {
  if (out.kind !== 'done') return;
  const here = new URLSearchParams(location.search);
  if (!here.has('corner')) return;
  const strip = here.get('strip');
  navigate(strip ? `workshop/calibrate?strip=${encodeURIComponent(strip)}` : 'workshop/calibrate', { replace: true });
}

/** The warm Start: "Start · lights the real house". Under the aimed point's subject; it names the session idle as shown. */
export function StartButton({ label, cannot, practice, shell, from, rev }: { label: string; cannot: string | null; practice: boolean; shell: 'phone' | 'desktop'; from: OpenedFrom; rev: number }) {
  const acts = useCalActs();
  const { busy, error, run } = useOutcome();
  const waiting = useWaiting(); // a save's outcome not known: what acts on the session as it was waits (FX3b review 2, M1)
  return (
    <Button tone="primary" size="lg" block className={cx(styles.main, shell === 'phone' && styles.big)} changesLights disabled={cannot} busy={busy || waiting} error={error} data-start onPress={() => run(acts.start(from, rev), dropCorner)}>
      {practice ? label.replace('lights the real house', 'practice: the real lights are not connected') : label}
    </Button>
  );
}

/** The walk's point: a corner (W3a), a strip's end, a gap (W3b). Under the point's subject: another point is another instance. */
function PointScreen({ s, site, practice, now }: { s: Session; site: Site | null; practice: boolean; now: number }) {
  const screen = screenOf(s);
  const back = fromOf(s.origin);
  return (
    <Frame kind={screen} head={<Head s={s} site={site} />}>
      <Subject kind="cal" id={pointKey(s.target, back)}>
        <DoneLine s={s} now={now} shell="phone" />
        <Locator s={s} practice={practice} site={site} shell="phone" light={mark(s)?.light ?? null} />
        <div className={styles.body}>
          <Stand s={s} site={site} />
          {screen === 'gap' && s.gap ? (
            <GapControls key={`${s.gap.length}`} s={s} shell="phone" />
          ) : mark(s) ? (
            <PointControls
              s={s}
              practice={practice}
              shell="phone"
              problems={
                <>
                  <Problems s={s} shell="phone" onCantSee={() => navigate('workshop/calibrate/problem')} />
                  {/* Along a strip from progress by strip, its list is one press away (FX3b, WS5). */}
                  {s.origin === 'strip' && s.target?.run && (
                    <Button tone="quiet" size="lg" block className={cx(styles.big, styles.backList)} icon="left" onPress={() => navigate(`workshop/calibrate/strips?strip=${encodeURIComponent(s.target!.run!)}`)}>
                      Back to the list
                    </Button>
                  )}
                </>
              }
            />
          ) : null}
        </div>
      </Subject>
    </Frame>
  );
}

/** Wall photo mode (p-calibrate-wall): the house lit in blocks, its scope, its brightness and its strips. */
function PhotoScreen({ s, site, practice, now }: { s: Session; site: Site | null; practice: boolean; now: number }) {
  const acts = useSessionActs();
  const off = useOutcome();
  return (
    <Frame
      kind="photo"
      head={
        <header className={styles.head}>
          <AriaButton className={cx(styles.x)} aria-label="Turn the blocks off" isPending={off.busy} onPress={() => off.run(acts.photoOff())}>
            <Icon name="down" />
          </AriaButton>
          <div className={styles.headWords}>
            <Heading className={cx(text.h, styles.title)}>Wall photo</Heading>
            <p className={cx(text.b, styles.sub)}>Blocks of 100 lights</p>
          </div>
        </header>
      }
    >
      {/* The last minute's line and Keep going, as on every Calibrate screen (review 1, S6): the time is the server's. */}
      <DoneLine s={s} now={now} shell="phone" noBack />
      <Locator s={s} practice={practice} site={site} shell="phone" light={null} />
      <div className={styles.body}>
        {/* Stop calibrating, one press (FX3b review 1, M2); Turn the blocks off still goes back to measuring. */}
        <LitStop s={s} practice={practice} site={site} where="locator" line={false} />
        <Photo s={s} site={site} shell="phone" onOff={() => {}} />
      </div>
    </Frame>
  );
}

/**
 * useHeadingOnChange gives the keyboard to the screen's heading when Calibrate's screen or point changes under it
 * (WP21): the screen changes with the session, not the address, so the app's own move to a new screen's heading does
 * not run, and the control pressed (Start, It's on the corner, Stop) goes with the screen it was on, its focus falling
 * to the page, where a screen reader starts again from the top and says nothing of the new point. Only then: focus
 * the person has put anywhere on the screen stays. key names the screen and its point (pointKey); heading, where the
 * keyboard goes (the desk's panel title).
 */
/** screenKey names Calibrate's screen and the point it is on, for useHeadingOnChange; null before the session. */
export function screenKey(screen: string | null, t: { kind: string; run?: string; node?: string; end?: string; from?: string; to?: string } | undefined): string | null {
  return screen === null ? null : `${screen}|${t?.kind ?? ''}|${t?.run ?? ''}|${t?.node ?? ''}|${t?.end ?? ''}|${t?.from ?? ''}|${t?.to ?? ''}`;
}

export function useHeadingOnChange(key: string | null, heading = '[data-heading]') {
  const last = useRef(key);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = key;
    if (was === null || key === null || was === key) return;
    const a = document.activeElement;
    if (a && a !== document.body) return;
    document.querySelector<HTMLElement>(heading)?.focus({ preventScroll: true });
  });
}

/** Calibrate (workshop/calibrate): the start screen while idle, else the point the session is on, or wall photo mode. */
function CalibrateScreenInner({ query }: { query: Readonly<Record<string, string>> }) {
  const { s, practice } = useCal();
  const site = useSite();
  const lit = !!s && (s.lighting || !!s.photo);
  useWakeLock(lit);
  const now = useNow(!!s?.stops_at);
  const screen = s ? screenOf(s) : null;
  const t = s?.target;
  useHeadingOnChange(screenKey(screen, t));
  if (!s || screen === null) return <Shape kind="picture" />;
  if (screen === 'photo') return <PhotoScreen s={s} site={site} practice={practice} now={now} />;
  if (screen === 'idle' || screen === 'finished') return <StartScreen s={s} site={site} practice={practice} query={query} now={now} />;
  return <PointScreen s={s} site={site} practice={practice} now={now} />;
}

/** Progress by strip (p-calibrate-runs): a task screen over Calibrate. */
function CalibrateStripsInner({ open }: { open?: string | undefined }) {
  const { s, practice } = useCal();
  const site = useSite();
  const now = useNow(!!s?.stops_at);
  if (!s) return <Shape kind="list" />;
  return (
    <div className={styles.listScreen} data-calibrate="strips">
      <header className={styles.head}>
        <AriaButton className={cx(styles.x)} aria-label="Back to Calibrate" onPress={() => closeTo('workshop/calibrate')}>
          <Icon name="down" />
        </AriaButton>
        <div className={styles.headWords}>
          <Heading className={cx(text.h, styles.title)}>{SAY.progress}</Heading>
        </div>
        {/* Idle, one press leaves to the Workshop from here, whatever route led in (FX3b, WS12). */}
        {!s.lighting && !s.photo && (
          <AriaButton className={cx(styles.x)} aria-label="Close Calibrate" data-x="close" onPress={() => navigate('workshop')}>
            <Icon name="x" />
          </AriaButton>
        )}
      </header>
      <LitStop s={s} practice={practice} site={site} where="list" />
      {/* The line and its Undo, as on every screen of the session (FX3b, WS38): after a gap saved from here, or a corner measured again. */}
      <DoneLine s={s} now={now} shell="phone" noBack where="list" />
      <Progress
        opened={open}
        s={s}
        site={site}
        practice={practice}
        shell="phone"
        onPoint={(key, lighting) => {
          if (lighting) {
            closeTo('workshop/calibrate');
            return;
          }
          const p = targetOf(key);
          if (!p) return;
          const t = p.target;
          navigate(pathFor({ strip: t.run, corner: t.node, end: t.kind === 'end', gap: t.kind === 'gap' ? `${t.from}~${t.to}` : undefined, from: 'progress' }));
        }}
      />
    </div>
  );
}

/** "Can't see it" (p-calibrate-problem): a sheet of three answers over the corner; tapping one does it, and the sheet closes on its answer. */
function CalibrateProblemInner({ close }: { close: () => void }) {
  const { s, practice } = useCal();
  const site = useSite();
  // While Calibrate is idle the three answers mean nothing: the address shows the start screen, and a sheet open when
  // the light ends (a Stop elsewhere, the ten minutes, the walk's end) closes to it (FX6b, WT11, choice a).
  const idle = !!s && !s.lighting && !s.photo;
  useEffect(() => {
    if (idle) closeTo('workshop/calibrate');
  }, [idle]);
  if (!s) return <Shape kind="list" />;
  if (idle) return null;
  if (!s.lighting || s.target?.kind !== 'anchor' || !mark(s)) {
    return <p className={cx(text.b, styles.says, styles.sheetBody)}>Calibrate is not on a corner now.</p>;
  }
  const h = header(s, site);
  return (
    <Subject kind="cal" id={pointKey(s.target, fromOf(s.origin))}>
      <div className={styles.sheetBody}>
        <p className={cx(text.b, styles.sheetSub)}>
          {h.title} · {h.sub.toLowerCase()}
        </p>
        {/* The header's Stop is behind the sheet: Stop is one press here too (FX3b review 1, M2). */}
        <LitStop s={s} practice={practice} site={site} where="list" />
        <Answers s={s} shell="phone" onDone={(toList) => (toList ? navigate('workshop/calibrate/strips', { replace: true }) : close())} />
      </div>
    </Subject>
  );
}

/** Calibrate's menu: progress by strip, and wall photo mode (which lights blocks: only while Calibrate lights). */
function CalibrateMenuInner({ close }: { close: () => void }) {
  const { s, practice } = useCal();
  const site = useSite();
  const acts = useSessionActs();
  const photo = useOutcome();
  if (!s) return <Shape kind="list" />;
  const c = counts(s);
  const run = s.strip?.run ?? s.target?.run ?? '';
  const zone = site?.strips?.find((x) => x.id === run)?.zone ?? '';
  return (
    <div className={cx(styles.menu, styles.sheetBody)}>
      <p className={cx(text.b, styles.sheetSub)}>
        {progressCount(s)} corners · {c.gapsLeft === 1 ? '1 gap' : `${c.gapsLeft} gaps`} left
      </p>
      <LitStop s={s} practice={practice} site={site} where="list" />
      <Button tone="gray" size="lg" block className={cx(styles.big)} trail="right" onPress={() => navigate('workshop/calibrate/strips', { replace: true })}>
        {SAY.progress}
      </Button>
      <Button
        tone="gray"
        size="lg"
        block
        className={cx(styles.big)}
        changesLights
        disabled={!s.lighting ? SAY.photoIdle : !run ? 'Wall photo mode starts on the strip being measured.' : null}
        busy={photo.busy}
        error={photo.error}
        onPress={() => photo.run(acts.photo('strip', run, zone), (o) => o.kind === 'done' && close())}
      >
        {SAY.photo}
      </Button>
      {/* Idle, one press leaves to the Workshop from the menu too (FX3b, WS12). */}
      {!s.lighting && !s.photo && (
        <Button tone="quiet" size="lg" block className={cx(styles.big)} onPress={() => navigate('workshop')}>
          Leave Calibrate
        </Button>
      )}
    </div>
  );
}

// Owner tools off is the phone shell's one gate for every Workshop route (FX3a, WS33: lifted from here).
export const CalibrateScreen = CalibrateScreenInner;
export const CalibrateStrips = CalibrateStripsInner;
export const CalibrateProblem = CalibrateProblemInner;
export const CalibrateMenu = CalibrateMenuInner;
