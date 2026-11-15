// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Eyes up (slice P6b, p-eyesup): the whole phone is a dimmer for one look,
// for standing in the street looking at the house. Drag anywhere: up and
// down is brightness, left and right is speed (the look's main rate,
// eyesup.ts). Nothing on it needs aiming. The screen is nearly black, dim
// and warm so night vision survives, with one number large enough to read
// at arm's length. It keeps the phone awake while open, and the page does
// not scroll under the finger.
//
// What it sends is what Adjust sends (useLookEdit): look.change, at most
// 30 a second while the finger moves and the last value at once when it
// lifts, in the visit's one undo step. Sparkle's decay and Burst's rate
// go only when the drag ends. With the link not live the screen takes no
// drag at all and says why; a drag under way when the link goes sends
// nothing more.
//
// By keyboard and for a screen reader: the four arrows are buttons
// (Brighter, Dimmer, Slower, Faster), and the arrow keys do the same
// anywhere on the screen.

import { useValueThings } from '../kit/members.ts';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, useLayoutEffect } from 'react';
import { useSetting } from '../kit/useSetting.ts';
import { Button as AriaButton } from 'react-aria-components';
import { useTopic } from '../api/useTopic.ts';
import { restColors } from '../api/thumbs.ts';
import { closeTo } from '../app/router.ts';
import { pathTo } from '../app/routes.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { useSprite } from '../app/Thumb.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { Guarded, useGated } from '../kit/control.tsx';
import { cssColor } from '../styles/color.ts';
import { vars } from '../styles/vars.ts';
import { eyesAdapter, problemLine, mainRate, rateLine, rateValue, rateWords, stepRate, writeRateValue } from './eyesup.ts';
import { Gone } from './settings/Frame.tsx';
import { useLookScreen, type LookScreen } from './settings/useLookScreen.ts';
import { thumbFor } from './Tonight.tsx';
import { UndoButton } from '../app/UndoButton.tsx';
import { useMine } from '../api/mine.ts';
import { useHeld } from '../app/pressHold.ts';
import styles from './EyesUp.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import type { HouseLook } from '../api/types.gen.ts';

const SAY = {
  how: 'Drag anywhere on the screen.',
  up: 'Up, down:',
  brightness: 'brightness.',
  side: 'Left, right:',
  speed: 'speed.',
  noSpeed: 'This look has no speed to change.',
  brighter: 'Brighter',
  dimmer: 'Dimmer',
  slower: 'Slower',
  faster: 'Faster',
  speedName: 'Speed',
  done: 'Done',
  answerFirst: 'Answer the question first.',
  siteFailed: (why: string) => `Speed could not be read: the house's settings did not load. ${why}`,
  tryAgain: 'Try again',
  surface: (name: string) => `Dimmer for ${name}: drag up or down for brightness, left or right for speed`,
};

/** EyesUp is the look open here (its subject, decision 31: PhoneShell opens it). */
export function EyesUp() {
  const d = useLookScreen();
  useNoScroll();
  useWakeLock();
  if (d.look === null) return <Gone />;
  if (d.look === undefined) return <Shape kind="task" />;
  return <Screen d={d} look={d.look} />;
}

/**
 * Screen is Eyes up's window: the surface, then Undo and Done. The two
 * buttons are outside the surface, so Undo's question (a dialog drawn
 * elsewhere in the page) is not under the surface in React's tree either,
 * and the surface's guard judges only what is on it. While the question
 * is open the surface is inert (asking).
 */
function Screen({ d, look }: { d: LookScreen; look: HouseLook }) {
  const [asking, setAsking] = useState(false);
  // Undo is offered here once a change has been made here, and says in full what it takes back (FX1, D5): it is
  // the visit's one step (settings/visit.ts), which a change on Adjust before may share, so its words say all of
  // it. Before a change here it is not offered: the eyes are on the house, and a bare "Undo" took the look off.
  //
  // For each change made here, the row waits for that change's answer (FX1c, review 2, R2-M3): until then the
  // session's Undo is the step before it and its Redo one the change is about to discard. So each new change (a
  // gesture, or a key) notes the session's Undo as it stood and the answers so far, and the row is veiled (its room
  // kept, nothing said, nothing to press) until an answer comes. A done answer comes once its state is in (the client
  // settles from state): the row then says this change's step, with no Redo. A refusal, or an answer that cannot be
  // confirmed, brings no new step: the row goes back to what the server says now (absent if it was not shown yet),
  // and the failure is said where it is said. The row's arrival, like any, waits for a lift (app/pressHold.ts).
  const mine = useMine();
  const now = `${mine?.undo_step ?? ''}|${mine?.undo_label ?? ''}`;
  const [pending, setPending] = useState<{ answers: number; was: string } | null>(null);
  const [gesture, setGesture] = useState(false);
  const [shown, setShown] = useState(false);
  if (pending !== null && d.answers > pending.answers) {
    setPending(null);
    if (!shown && now !== pending.was) setShown(true);
  }
  const markChanged = (end: unknown) => {
    // A gesture's later steps are the same change: only its first notes it.
    if (!gesture) setPending((p) => p ?? { answers: d.answers, was: now });
    setGesture(end === false);
  };
  const row = useHeld(shown);
  return (
    <div className={styles.screen}>
      <div className={styles.frame}>
        <Dimmer d={d} look={look} asking={asking} markChanged={markChanged} />
        {/* Undo its own row above Done, which keeps its full width and place (FX1b, P2). */}
        {row && <UndoButton layout="row" className={styles.undo} onAsking={setAsking} armAfter={ARM_MS} look={look.name} veiled={pending !== null} />}
        <div className={styles.buttons}>
          <Done onPress={() => closeTo(pathTo('look', { look: look.id }))} />
        </div>
      </div>
    </div>
  );
}

function Dimmer({ d, look, asking, markChanged }: { d: LookScreen; look: HouseLook; asking: boolean; markChanged: (end: unknown) => void }) {
  // The whole surface is one control through the kit's guard: a gesture's right to act is decided when it
  // starts, and none acts while the surface is inert (the link not live), the one predicate for it.
  // While Undo's question is open the surface is inert, by the same predicate: the question owns the screen.
  const gate = useGated({ changesLights: true, disabled: asking ? SAY.answerFirst : null });
  const library = useTopic('looks');
  const practice = useTopic('server')?.practice ?? false;
  const sprite = useSprite(thumbFor(look, library?.looks));
  const rate = d.site ? mainRate(look.main, d.schema) : null;
  // What each shows, and what each sends (kit/setting.ts): the server's value except during a press's own
  // values, its steps sent (a rate that goes only on release, its end alone), and what waits retired when the
  // press ends by any route (press.ts): the link lost, the window blurred, the screen left, or Undo's
  // question open (inert).
  const brightnessThings = useValueThings('brightness');
  const hb = useSetting(Math.round(Number(d.values.brightness ?? look.brightness) * 100), {
    send: (pct: number, end) => {
      markChanged(end);
      d.set({ brightness: pct / 100 }, end);
    },
    inert: asking,
    things: brightnessThings,
  });
  const rateThings = useValueThings(rate?.key ?? []);
  const hr = useSetting<number | null>(rate && d.perMeter !== null ? rateValue(rate, d.values, d.schema, d.perMeter) : null, {
    things: rateThings,
    send: (x, end) => {
      if (rate && x !== null) {
        markChanged(end);
        d.set({ [rate.key]: writeRateValue(rate, x) }, end);
      }
    },
    release: rate?.release ?? false,
    inert: asking,
  });
  const bright = hb.value;
  const rateNow = hr.value;
  // A press that became a drag is a drag: the button it began on does not also step.
  const dragged = useRef(false);
  const shownRate = rateNow;

  const live = !gate.inert;
  const latest = useRef({ bright, rate: rateNow, meta: rate });
  useLayoutEffect(() => {
    latest.current = { bright, rate: rateNow, meta: rate };
  });

  // The surface's press (press.ts, decision 29): claimed as it goes down, in the capture phase (an arrow
  // button, React Aria's, stops its pointerdown from bubbling), anywhere on it, the arrows included: nothing
  // needs aiming, and a press on an arrow that moves is a drag. It feeds both settings, and ends both
  // however it ends; the surface has no move, up or cancel handler of its own.
  const surface = {
    onPointerDownCapture: (e: PointerEvent<HTMLDivElement>) => {
      // Only the surface's own: a dialog's touches reach it through React's tree from elsewhere in the page.
      if (!own(e)) return;
      dragged.current = false;
      const el = e.currentTarget;
      gate.claim(e, {
        adapter: eyesAdapter,
        ctx: {
          start: () => {
            const r = el.getBoundingClientRect();
            return { w: r.width, h: r.height, ...latest.current };
          },
        },
        settings: [hb, hr],
        view: (v) => {
          if (v === 'dragged') dragged.current = true;
        },
      });
    },
  };

  const step = (what: 'up' | 'down' | 'left' | 'right') => {
    if (!live) return;
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    if (what === 'up' || what === 'down') hb.complete(Math.min(100, Math.max(0, bright + (what === 'up' ? 5 : -5))));
    else if (rate && shownRate !== null) hr.complete(stepRate(rate, shownRate, what === 'right' ? 1 : -1));
  };
  const stepped = gate.report('step', step);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!own(e)) return;
    const k = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const)[e.key as 'ArrowUp'];
    dragged.current = false;
    if (!k || (e.target as Element).closest('button')) return;
    e.preventDefault();
    stepped(k);
  };

  // The column shows the look's hues at full value: the level is the column's height and the number,
  // and a look whose still frame is mostly dark (a sparkle) still shows its color.
  const problem = problemLine(d.errors, rate?.key ?? null);
  const colors = sprite ? restColors(sprite, 6).map(full).filter((c) => c !== null) : null;
  if (colors?.length === 1) colors.push(colors[0]!);
  const speedWords = rate && shownRate !== null ? rateWords(rate, shownRate) : null;
  return (
    <Guarded guard={gate.guard}>
      <div
        className={cx(styles.surface, !live && styles.off)}
        tabIndex={0}
        role="group"
        aria-label={SAY.surface(look.name)}
        aria-describedby="eyes-now eyes-speed"
        onKeyDown={onKey}
        {...surface}
        data-eyes-surface
      >
        {/* The look's name is the screen's heading; its place is said beside it, on the same line. */}
        <div className={cx(text.cap, styles.title)}>
          <Heading className={cx(text.cap, styles.titleName)}>{look.name}</Heading>
          <span aria-hidden="true">·</span>
          <span>{look.place.name}</span>
        </div>
        {/* Practice mode, in the night palette: this screen covers the column's cool bar (P10a.1). */}
        {practice && (
          <p className={cx(text.m, styles.title)} data-practice>
            Practice mode: the real lights are not connected
          </p>
        )}
        {/* The mode's own large line: how it works, or, where the person is looking, what did not take
            (WP6 review 1, S1). A refusal, a change not confirmed or a restart is said here, in words. */}
        {problem ? (
          <p className={cx(text.h, styles.problem)} role="alert">
            {problem}
          </p>
        ) : (
          <p className={cx(text.b, styles.how)}>
            {SAY.how}
            <br />
            <b>{SAY.up}</b> {SAY.brightness} {rate ? <><b>{SAY.side}</b> {SAY.speed}</> : d.site ? SAY.noSpeed : null}
          </p>
        )}
        {/* Speed comes from the site document: not read is said, with Try again, never "no speed" (S2). */}
        {!d.site && d.siteFailed && (
          <div className={styles.siteFailed} role="alert">
            <p className={cx(text.b, styles.problemSmall)}>{SAY.siteFailed(d.siteFailed)}</p>
            <Retry onPress={d.retry} />
          </div>
        )}
        <div className={styles.middle}>
          <div className={styles.axis}>
            <Arrow icon="up" label={SAY.brighter} onPress={() => step('up')} />
            <span className={styles.gap} />
            <Arrow icon="down" label={SAY.dimmer} onPress={() => step('down')} below />
          </div>
          <div data-eyes-column className={styles.column} style={vars({ '--at': `${bright}%`, '--look': colors?.length ? `linear-gradient(0deg, ${colors.map((c) => cssColor(...c)).join(', ')})` : 'var(--lit-warm)' })} aria-hidden="true">
            <span className={styles.lit} />
            <span className={styles.edge} />
          </div>
          <div className={styles.axis}>
            {rate && (
              <>
                <div className={styles.pair}>
                  <Arrow icon="left" label={SAY.slower} onPress={() => step('left')} bare />
                  <Arrow icon="right" label={SAY.faster} onPress={() => step('right')} bare />
                </div>
                <span className={cx(text.h, styles.word)}>{SAY.speedName}</span>
                <span id="eyes-speed" className={cx(text.h, styles.speed)} aria-live="polite">
                  {speedWords}
                </span>
                <span className={cx(text.m, styles.word)}>{shownRate !== null ? rateLine(rate, shownRate) : ''}</span>
              </>
            )}
          </div>
        </div>
        <p id="eyes-now" className={styles.number} aria-live="polite">
          {bright}
          <span className={styles.pct}>%</span>
        </p>
        {!live && !asking && <p className={cx(text.b, styles.reason)}>{gate.why}</p>}
      </div>
    </Guarded>
  );
}

/** How long Undo's question waits before it can be confirmed: longer than a drag's last move and a stray tap. */
const ARM_MS = 800;

/** own says whether an event came from the surface itself, not from a dialog drawn elsewhere in the page. */
function own(e: { currentTarget: EventTarget; target: EventTarget }): boolean {
  return e.currentTarget instanceof Node && e.target instanceof Node && e.currentTarget.contains(e.target);
}

/** full is a color at full value, or null for black (no hue to show). */
function full(c: readonly [number, number, number]): [number, number, number] | null {
  const m = Math.max(...c);
  if (m < 8) return null;
  return [Math.round((c[0] * 255) / m), Math.round((c[1] * 255) / m), Math.round((c[2] * 255) / m)];
}

/**
 * An arrow of the screen: a button, so the keyboard and a screen reader
 * have each step. It changes the lights, so it reports through the kit's
 * guard and is inert with the link. At a limit (100%, 0%) a press changes
 * nothing; the arrow stays able, so nothing is disabled without its reason.
 */
function Arrow({ icon, label, onPress, below = false, bare = false }: { icon: IconName; label: string; onPress: () => void; below?: boolean; bare?: boolean }) {
  const g = useGated({ changesLights: true });
  return (
    <Guarded guard={g.guard}>
      <AriaButton
        className={cx(text.h, styles.arrow, bare && styles.bare)}
        isDisabled={g.isDisabled}
        aria-label={label}
        onPress={g.report('press', onPress)}
      >
        {!below && <Icon name={icon} size={26} />}
        {!bare && <span aria-hidden="true">{label}</span>}
        {below && <Icon name={icon} size={26} />}
      </AriaButton>
    </Guarded>
  );
}

/** Retry asks for the house's settings again. It changes no light. */
function Retry({ onPress }: { onPress: () => void }) {
  const g = useGated({});
  return (
    <Guarded guard={g.guard}>
      <AriaButton className={cx(text.b, styles.button, styles.retry)} onPress={g.report('press', onPress)}>
        {SAY.tryAgain}
      </AriaButton>
    </Guarded>
  );
}

/** Done: back to Adjust. It changes no light, so it stays usable with the link down. */
function Done({ onPress }: { onPress: () => void }) {
  const g = useGated({});
  return (
    <Guarded guard={g.guard}>
      <AriaButton className={cx(text.b, styles.button, styles.done)} onPress={g.report('press', onPress)}>
        {SAY.done}
      </AriaButton>
    </Guarded>
  );
}

/** useNoScroll keeps the page still while Eyes up is open: a drag is the dimmer, never a scroll (EyesUp.module.css). */
function useNoScroll() {
  useEffect(() => {
    const el = document.documentElement;
    el.setAttribute('data-eyes-up', '');
    return () => el.removeAttribute('data-eyes-up');
  }, []);
}

/** useWakeLock keeps the screen on while Eyes up is open, and asks again when the page is shown again. */
function useWakeLock() {
  useEffect(() => {
    const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } };
    if (!nav.wakeLock) return;
    let lock: { release(): Promise<void> } | null = null;
    let gone = false;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      nav.wakeLock?.request('screen').then(
        (l) => {
          if (gone) void l.release().catch(() => undefined);
          else lock = l;
        },
        () => undefined, // refused (battery saver, no permission): the screen just sleeps as usual
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}
