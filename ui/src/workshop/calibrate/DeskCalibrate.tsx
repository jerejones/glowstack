// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Calibrate at a desk (W8; d-calibrate): the phone's session on a larger
// screen. The locator large, progress by strip under it, and at the right
// a panel with the walk's parts in the phone's order. Nothing opens over
// the house: "Can't see it" puts its answers in the panel, a strip's end
// and a gap use the panel, wall photo mode puts its controls there.
//
// It needs no phone: it arrives idle, with the warm Start, and a session
// can be done here alone, with the keys of the key table's Calibrate row
// (studio/keys.ts: on the locator, the arrows move the mark one light).
// One session: a corner confirmed on the phone moves this page on at once,
// and the reverse. Two Undos, told apart in words: the panel's line is the
// session's last step, whoever made it; the top bar's is this screen's own
// last change to the house.

import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHeader } from '../PageHeader.tsx';
import { navigate } from '../../app/router.ts';
import { useSite } from '../../app/useSite.ts';
import type { Match } from '../../app/routes.ts';
import { Button } from '../../kit/Button.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { useConnection } from '../../api/useTopic.ts';
import { Subject } from '../../kit/subject.ts';
import { fromOf, pointKey, targetOf } from './acts.ts';
import { askedOf, othersOn, counts, header, idleLine, leftLine, mark, pathFor, progressCount, SAY, screenOf, startAim, type Session } from './cal.ts';
import { screenKey, StartButton, useHeadingOnChange } from './Calibrate.tsx';
import { Answers, DoneLine, GapControls, Locator, PassOpen, Photo, PointControls, Problems, Progress, useOutcome } from './Parts.tsx';
import { useSessionActs } from './acts.ts';
import { useCal, useLooksOn, useNow } from './useCal.ts';
import { SideList } from '../WorkshopPage.tsx';
import desk from './DeskCalibrate.module.css';
import shell from '../Desk.module.css';
import { aimedSince, stoppedHere } from './visit.ts';
import styles from './Calibrate.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';

/** The panel's foot while lighting: wall photo mode and "Stop calibrating" (the phone's X). */
/**
 * usePanelRoom keeps the sticky panel inside the room its page's scroller shows (FX5b review 1, S4), as the page opens
 * and scrolled: it measures, in an effect, the scroller's height less where the panel's own cell starts in it (the page's
 * header above it until the page is scrolled), and sets --panel-room on the panel, whose body then scrolls inside it
 * while its foot (Stop calibrating) stays in view. With no scroller, the window. Nothing is written in a render.
 */
function usePanelRoom(): (el: HTMLElement | null) => void {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!el) return;
    let scroller = el.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const cell = el.parentElement;
    const fit = () => {
      const height = scroller ? scroller.clientHeight : window.innerHeight;
      // Where the panel's cell starts in the scroller's content (its place before any scrolling, sticky or not).
      const top = cell ? cell.getBoundingClientRect().top - (scroller ? scroller.getBoundingClientRect().top - scroller.scrollTop : -window.scrollY) : 0;
      el.style.setProperty('--panel-room', `${Math.max(240, height - Math.max(0, top))}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (scroller) ro.observe(scroller);
    if (cell) ro.observe(cell);
    window.addEventListener('resize', fit);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [el]);
  return setEl;
}

function PanelFoot({ s }: { s: Session }) {
  const acts = useSessionActs();
  const stop = useOutcome();
  const photo = useOutcome();
  const site = useSite();
  const run = s.strip?.run ?? s.target?.run ?? '';
  const zone = site?.strips?.find((x) => x.id === run)?.zone ?? '';
  return (
    <div className={desk.foot}>
      {!s.photo && (
        <Button tone="quiet" size="md" changesLights disabled={!run ? 'Wall photo mode starts on the strip being measured.' : null} busy={photo.busy} error={photo.error} onPress={() => photo.run(acts.photo('strip', run, zone))}>
          Wall photo mode
        </Button>
      )}
      <Button tone="quiet" size="md" changesLights busy={stop.busy} error={stop.error} data-stop onPress={() => stop.run(acts.stop())}>
        {SAY.stop}
      </Button>
    </div>
  );
}

/** The panel at the right: the start screen while idle; else the point, its answers, a gap, an end or wall photo mode. */
function Panel({ s, practice, problem, query, now, onLight }: { s: Session; practice: boolean; problem: boolean; query: Readonly<Record<string, string>>; now: number; onLight: (light: number) => void }) {
  const room = usePanelRoom(); // the panel within its scroller's room, Stop in view (S4)
  const looksOn = useLooksOn(); // what is lit besides Calibrate's own light is the house's (WP21, F1)
  const site = useSite();
  const screen = screenOf(s);
  useHeadingOnChange(screenKey(screen, s.target), '[data-panel-title]'); // the keyboard kept when the panel changes (WP21)
  if (screen === 'idle' || screen === 'finished') {
    const aim = startAim(s, site, askedOf(query));
    // A stop seen on this arrival, with nothing new aimed at, is told as now; else it carries its time (FX5b, WR3).
    const idle = idleLine(s, { here: stoppedHere(), aimed: aimedSince(query), looksOn });
    return (
      <aside ref={room} className={desk.panel} aria-label="Calibrate" data-panel="idle">
        <div className={desk.panelBody}>
          <p className={cx(text.cap, desk.kicker)}>Not lighting</p>
          <h2 className={cx(text.d2, desk.panelTitle)} tabIndex={-1} data-panel-title>
            {aim.what ?? SAY.title}
          </h2>
          <DoneLine s={s} now={now} shell="desktop" where="start" />
          <p className={cx(text.b, styles.stand)} data-idle-line>
            <strong className={styles.standLead}>{idle.lead}</strong> <span>{idle.rest}</span>
          </p>
          {aim.note && aim.list && (
            <p className={cx(text.b, styles.says)} data-all-measured>
              {aim.note} Its corners are in the list beneath the picture, to measure one again.
            </p>
          )}
          {aim.pass && <PassOpen line={aim.pass} shell="desktop" />}
          {aim.target ? (
            <Subject kind="cal" id={pointKey(aim.target, aim.from)}>
              <StartButton label={aim.label} cannot={aim.cannot} practice={practice} shell="desktop" from={aim.from} rev={s.rev} />
            </Subject>
          ) : (
            <p className={cx(text.h, styles.finished)} data-finished>
              {leftLine(s)}
            </p>
          )}
          <p className={cx(text.m, styles.says)}>Opening this page lights nothing, and neither does a click in the list. Start lights the real house; the light goes off with Stop calibrating, or by itself 10 minutes after the last touch on any screen. Closing this page leaves it as it is.</p>
        </div>
      </aside>
    );
  }
  const h = header(s, site);
  const back = fromOf(s.origin);
  return (
    <aside ref={room} className={desk.panel} aria-label="Calibrate" data-panel={screen}>
      <Subject kind="cal" id={pointKey(s.target, back)}>
        <div className={desk.panelBody}>
          <p className={cx(text.cap, desk.kicker)}>{screen === 'photo' ? 'Wall photo' : h.sub.includes('again') ? 'Measuring again' : 'Measuring'}</p>
          <h2 className={cx(text.d2, desk.panelTitle)} tabIndex={-1} data-panel-title>{screen === 'photo' ? 'Blocks of 100 lights' : `${h.title}${h.sub ? ` · ${h.sub.replace(/ · .*/, '').toLowerCase()}` : ''}`}</h2>
          {screen !== 'photo' && <Watcher s={s} />}
          <DoneLine s={s} now={now} shell="desktop" />
          {/* Can't see it's address with no corner being measured: the page says so, and is the Calibrate page (WS15). */}
          {problem && screen !== 'corner' && (
            <p className={cx(text.b, styles.says)} data-no-corner>
              There is no corner to answer for: Calibrate is not measuring one now.
            </p>
          )}
          {screen === 'photo' ? (
            <Photo s={s} site={site} shell="desktop" onOff={() => {}} />
          ) : problem && screen === 'corner' ? (
            <>
              <h3 className={cx(text.h, styles.instruction)}>Can’t see the white light?</h3>
              <Answers s={s} shell="desktop" onDone={() => navigate('workshop/calibrate', { replace: true })} />
              <Button tone="quiet" size="md" icon="left" onPress={() => navigate('workshop/calibrate', { replace: true })}>
                Back to the corner
              </Button>
            </>
          ) : screen === 'gap' && s.gap ? (
            <GapControls key={`${s.gap.length}`} s={s} shell="desktop" />
          ) : mark(s) ? (
            <PointControls s={s} practice={practice} shell="desktop" onLight={onLight} problems={<Problems s={s} shell="desktop" onCantSee={() => navigate('workshop/calibrate/problem')} />} />
          ) : null}
        </div>
      </Subject>
      <PanelFoot s={s} />
    </aside>
  );
}

/** Where to stand, written for whoever is watching. */
function Watcher({ s }: { s: Session }) {
  const site = useSite();
  const t = s.target;
  if (!t) return null;
  const name = s.strip?.name ?? '';
  const c = s.strip?.corners?.find((x) => x.node === t.node);
  const line = t.kind === 'gap' ? 'Whoever is watching stands where they can see the gap.' : `Whoever is watching stands where they can see ${name}.`;
  const rest = t.kind === 'anchor' && c ? (c.source === 'measured' ? ` It was measured at light ${c.light.toLocaleString('en-US')}.` : ` It is estimated at light ${c.light.toLocaleString('en-US')}.`) : '';
  return (
    <p className={cx(text.m, styles.stand)}>
      <strong className={styles.standLead}>{line}</strong>
      {rest}
      {site ? '' : ''}
    </p>
  );
}

export default function DeskCalibrate({ title, match }: { title: string; match: Match }) {
  const { s, practice } = useCal();
  const site = useSite();
  const now = useNow(!!s?.stops_at);
  // Who else is on it (W8): the other screens whose press changed the session in the last ten minutes (N2).
  const chip = othersOn(s?.screens, useConnection().screen);
  const [light, setLight] = useState<number | null>(null);
  // A strip clicked on the picture opens its corners in the list under it (W8; review 1, S4): it sends nothing.
  const [picked, setPicked] = useState<string | null>(match.route.name === 'calibrate-strips' ? (match.query.strip ?? null) : null);
  const onLight = useCallback((n: number) => setLight(n), []);
  const lastTarget = useRef<string>('');
  const key = s ? pointKey(s.target) : '';
  useEffect(() => {
    if (lastTarget.current !== key) setLight(null);
    lastTarget.current = key;
  }, [key]);
  // While Calibrate is idle, Can't see it's address is the Calibrate page itself (FX6b, WT11): no corner to answer for.
  const idleProblem = match.route.name === 'calibrate-problem' && !!s && !s.lighting && !s.photo;
  useEffect(() => {
    if (idleProblem) navigate('workshop/calibrate', { replace: true });
  }, [idleProblem]);
  return (
    <div className={cx(shell.frame, desk.frame)}>
      <SideList current="calibrate" />
      <div className={desk.page}>
        {/* The Workshop's one page header at a desk (FX3a, WS52): the name, then one line of what the page is for. Its
            total is the count over progress by strip, with its ring, so it is not said twice. The chip stays at its right. */}
        <div className={desk.top}>
          <PageHeader title={title} says="Move the mark onto the real corner while someone watches the house." />
          {chip && (
            <p className={cx(text.m, desk.chip)} data-others aria-label={`${chip}, pressed in this session in the last ten minutes`}>
              <Icon name="screens" size={18} />
              {chip}
            </p>
          )}
        </div>
        {!s ? (
          <p className={cx(text.b, styles.says)}>Reading the session…</p>
        ) : (
          <div className={desk.grid}>
            <div className={desk.left}>
              <div className={desk.locatorBox}>
                <Locator s={s.lighting ? s : startView(s, site, match.query)} practice={practice} site={site} shell="desktop" light={s.lighting ? (light ?? mark(s)?.light ?? null) : null} onStrip={setPicked} />
              </div>
              <section className={desk.progressBox} aria-label={SAY.progress}>
                <Progress
                  key={picked ?? ''}
                  opened={picked}
                  s={s}
                  site={site}
                  practice={practice}
                  shell="desktop"
                  onPoint={(k, lighting) => {
                    if (lighting) return;
                    const p = targetOf(k);
                    if (!p) return;
                    const t = p.target;
                    navigate(pathFor({ strip: t.run, corner: t.node, end: t.kind === 'end', gap: t.kind === 'gap' ? `${t.from}~${t.to}` : undefined, from: 'progress' }), { replace: true });
                  }}
                />
                <p className={cx(text.m, styles.says)}>
                  {progressCount(s)} corners measured · {counts(s).waitingStrips} strips wait for wiring. Click a strip for its corners, to measure any of them again.
                </p>
              </section>
            </div>
            <Panel s={s} practice={practice} problem={match.route.name === 'calibrate-problem'} query={match.query} now={now} onLight={onLight} />
          </div>
        )}
      </div>
    </div>
  );
}

/** The locator while idle shows the strip the start button is aimed at. */
function startView(s: Session, site: ReturnType<typeof useSite>, query: Readonly<Record<string, string>>): Session {
  const aim = startAim(s, site, askedOf(query));
  return aim.target ? { ...s, target: aim.target } : s;
}
