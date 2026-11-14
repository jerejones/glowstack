// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Undo, on Tonight and in the studio's top bar: the kit's quiet button,
// "Undo: {what}", taking back this screen's newest change; it asks first
// when someone else changed it since, and is busy until its answer is
// settled. Loaded only when there is something to undo on the phone
// (phone/Tonight.tsx); the studio's Ctrl Z presses it (pressUndo).

import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { later } from './later.ts';
import { act, useUndo } from '../api/client.ts';
import { useMine } from '../api/mine.ts';
import { useTopic } from '../api/useTopic.ts';
import { Button } from '../kit/Button.tsx';
import { useLights } from './LightsGate.tsx';
import { WORDS } from './tryWords.ts';
import { answered, fitLabel, IDLE, undoCommand, undoLine, undoneText, type Undoing } from './undoing.ts';
import { cx } from '../styles/cx.ts';
import styles from './UndoButton.module.css';
import { Waiting } from './Shape.tsx';

const ConfirmDialog = later(() => import('../kit/Overlays.tsx').then((m) => m.ConfirmDialog), () => null);

/** The Undo on screen, pressed as its button would be: the studio's Ctrl Z (studio/useKeys.ts). */
let pressOnScreen: (() => boolean) | null = null;

/** pressUndo presses the Undo on screen, as a press of its button; false when there is none, or it cannot be pressed now. */
export function pressUndo(): boolean {
  return pressOnScreen?.() ?? false;
}

/**
 * UndoButton takes back the step its words describe: the press names that
 * step (decision 19), so the server undoes exactly it or nothing. When the
 * screen's newest step is no longer it ("changed"), the button says "That
 * changed." at once, and "Here is what it is now" only once the state
 * naming another step has arrived, never over the step pressed; the person
 * presses again. It asks
 * first when someone else changed what the step covers, and the
 * confirmation names the same step.
 */
/**
 * Eyes up's form (WP6): `short` is the large button, its words still what it
 * takes back in full (FX1, D5: a visible label never says less than its
 * action), and `className` is the button's.
 * `onAsking` is told when its question opens and closes, so the screen can
 * stop taking gestures meanwhile; `armAfter` arms the question's confirm
 * only that long after it opens (the kit's ConfirmDialog). Otherwise
 * `className` is the wrapper's, and `size` the button's (the studio's top
 * bar, Tonight).
 */
export interface UndoButtonProps {
  short?: boolean;
  className?: string | undefined;
  size?: 'sm' | 'md';
  onAsking?: (open: boolean) => void;
  armAfter?: number;
  /**
   * 'row' is the phone's one form (FX1b): a block of its own, full width,
   * each button's words on up to two lines of a fixed height, never cut
   * (a long look name shortens in its middle: fitLabel), and after an undo
   * the server's Redo under it. 'bar' (the default) is the desk's top bar.
   */
  layout?: 'bar' | 'row';
}

export function UndoButton({ short = false, className, size = 'sm', onAsking, armAfter = 0, layout = 'bar' }: UndoButtonProps = {}) {
  const undo = useUndo();
  const [busy, setBusy] = useState(false);
  // The last answer's line, a "changed" refusal's step, the question (undoing.ts).
  const [u, setU] = useState<Undoing>(IDLE);
  const lights = useLights();
  const press = useRef<() => boolean>(() => false);
  useEffect(() => {
    const mine = () => press.current();
    pressOnScreen = mine;
    return () => {
      if (pressOnScreen === mine) pressOnScreen = null;
    };
  }, []);
  const asking = u.ask !== null;
  useEffect(() => {
    onAsking?.(asking);
  }, [asking, onAsking]);
  useEffect(() => () => onAsking?.(false), [onAsking]);
  const go = (step: string | null, confirm: boolean) => {
    const sent = undoCommand(step, confirm);
    if (!sent) return;
    setBusy(true);
    setU(IDLE);
    // Settled: the button is busy until the state shows what the undo did.
    // "Undone: …" says the full form, with where (E-words): what the step did, said after it is taken back.
    const said = undo.full ?? undo.text ?? '';
    void act('undo', sent.args, sent.opts).outcome.then((out) => {
      setBusy(false);
      setU(answered(sent.args.step, out, said, Date.now()));
    });
  };
  const ask = u.ask;
  // A done undo is said, "Undone: …", long enough to read, before the next older step is offered; a press
  // meanwhile does nothing (FX1, D14). The timer only ends the saying: what it says is undoneText's.
  const said = undoneText(u, Date.now());
  useEffect(() => {
    if (!u.done) return;
    const t = setTimeout(() => setU((x) => (x.done === u.done ? IDLE : x)), Math.max(0, u.done.until - Date.now()));
    return () => clearTimeout(t);
  }, [u.done]);
  // A key presses it only as the button could be pressed: enabled, not busy, not asking, with a step to name.
  useLayoutEffect(() => {
    press.current = () => {
      // A key is a deliberate press (the desk's Ctrl Z, again and again): the reading time holds only a tap.
      if (!lights.live || busy || ask || !undo.text || !undo.step) return false;
      go(undo.step, false);
      return true;
    };
  });
  if (layout === 'row') return <UndoRow undo={undo} busy={busy} said={said} u={u} go={go} cancelAsk={() => setU({ ...u, ask: null })} armAfter={armAfter} className={className} />;
  if (!undo.text && !undo.restarted && !said) return null;
  return (
    <div className={cx(styles.wrap, !short && className)} data-undo>
      <Button
        tone="quiet"
        size={short ? 'lg' : size}
        className={cx(styles.line, short && className)}
        label={said ?? (undo.text ? WORDS.undoWhat(undo.text) : undefined)}
        icon={said ? 'check' : 'undo'}
        busy={busy}
        error={undoLine(u, undo.step)}
        changesLights
        disabled={said || (undo.text && undo.step) ? null : WORDS.restartedUndo}
        onPress={() => {
          if (!said) go(undo.step, false);
        }}
      >
        {said ?? (undo.text ? WORDS.undoWhat(undo.text) : WORDS.nothingToUndo)}
      </Button>
      {ask && (
        <Suspense fallback={<Waiting />}>
          <ConfirmDialog
        open={ask !== null}
        title={WORDS.undoAskTitle}
        confirm={ask?.fix ?? WORDS.undoAnyway}
        onConfirm={() => go(ask?.step ?? null, true)}
        onCancel={() => setU({ ...u, ask: null })}
        changesLights
        armAfter={armAfter}
      >
        {ask?.text}
          </ConfirmDialog>
        </Suspense>
      )}
    </div>
  );
}

/** The look names a label can hold, from what this screen knows: the house's, the library's and its own try-on's. */
function useNames(): string[] {
  const house = useTopic('house');
  const library = useTopic('looks');
  const mine = useMine();
  return [...(house?.looks ?? []).map((l) => l.name), ...(library?.looks ?? []).map((l) => l.name), ...(mine?.tryon?.looks ?? []).map((l) => l.name)];
}

/**
 * Fitted is one button's words in the row: the whole label while it fits
 * two lines, else the label with its look name shortened in the middle
 * (fitLabel) until it does; the full words stay the button's spoken name.
 */
function Fitted({ text }: { text: string }) {
  const names = useNames();
  const ref = useRef<HTMLSpanElement>(null);
  const [budget, setBudget] = useState<number>(Infinity);
  // Measured, as the cascade lays it out: a new label starts whole; while its words take more than two lines, the
  // budget falls by a tenth (the name shortening in its middle, never under 8 characters). A new width or text size (a ResizeObserver) starts again.
  useLayoutEffect(() => setBudget(Infinity), [text]);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const line = parseFloat(getComputedStyle(e).lineHeight) || 20;
    if (e.getBoundingClientRect().height > line * 2 + 1 && budget > 20) setBudget((b) => Math.floor(Math.min(b, text.length) * 0.9));
  });
  useEffect(() => {
    const e = ref.current;
    if (!e || typeof ResizeObserver === 'undefined') return;
    let w = e.clientWidth;
    const o = new ResizeObserver(() => {
      if (e.clientWidth !== w) {
        w = e.clientWidth;
        setBudget(Infinity);
      }
    });
    o.observe(e);
    return () => o.disconnect();
  }, []);
  return (
    <span ref={ref} className={styles.fit}>
      {fitLabel(text, names, budget)}
    </span>
  );
}

type RowProps = {
  undo: ReturnType<typeof useUndo>;
  busy: boolean;
  said: string | null;
  u: Undoing;
  go: (step: string | null, confirm: boolean) => void;
  cancelAsk: () => void;
  armAfter: number;
  className: string | undefined;
};

/**
 * UndoRow is the phone's Undo (FX1b, P1, P2, P4, P20, P23): a row of its
 * own, full width, present only while there is something to say. Undo,
 * then Undone in its place, then the next older Undo, at one height. After
 * an undo the server's Redo stands under it until this screen's next change
 * (decision 33), asking first when the server says so, as Undo does.
 */
function UndoRow({ undo, busy, said, u, go, cancelAsk, armAfter, className }: RowProps) {
  const mine = useMine();
  const lights = useLights();
  // What the redo will apply, in the server's words (E-words: redo_label), shown whole (fitLabel shortens only a name).
  const redo = mine?.redo_label ?? null;
  const redoStep = mine?.redo_step ?? null;
  const [r, setR] = useState<Undoing>(IDLE);
  const [redoing, setRedoing] = useState(false);
  const redoGo = (step: string | null, confirm: boolean) => {
    if (!step) return;
    setRedoing(true);
    setR(IDLE);
    void act('redo', { step }, confirm ? { confirm: true } : {}).outcome.then((out) => {
      setRedoing(false);
      setR(answered(step, out));
    });
  };
  const undoWords = said ?? (undo.text ? WORDS.undoWhat(undo.text) : WORDS.nothingToUndo);
  const showUndo = Boolean(undo.text || undo.restarted || said);
  const showRedo = Boolean(redo && redoStep && !said);
  if (!showUndo && !showRedo) return null;
  return (
    <div className={cx(styles.row, className)} data-undo>
      {showUndo && (
        <Button
          tone="quiet"
          size="md"
          block
          className={styles.rowButton}
          label={undoWords}
          icon={said ? 'check' : 'undo'}
          busy={busy}
          error={undoLine(u, undo.step)}
          changesLights
          disabled={said || (undo.text && undo.step) ? null : WORDS.restartedUndo}
          onPress={() => {
            if (!said) go(undo.step, false);
          }}
        >
          <Fitted text={undoWords} />
        </Button>
      )}
      {showRedo && redo && (
        <Button
          tone="quiet"
          size="md"
          block
          className={styles.rowButton}
          label={WORDS.redoWhat(redo)}
          icon="retry"
          busy={redoing}
          error={undoLine(r, redoStep)}
          changesLights
          disabled={lights.live ? null : WORDS.restartedUndo}
          reasonElsewhere
          onPress={() => redoGo(redoStep, false)}
        >
          <Fitted text={WORDS.redoWhat(redo)} />
        </Button>
      )}
      {u.ask && (
        <Suspense fallback={<Waiting />}>
          <ConfirmDialog open title={WORDS.undoAskTitle} confirm={u.ask.fix ?? WORDS.undoAnyway} onConfirm={() => go(u.ask?.step ?? null, true)} onCancel={cancelAsk} changesLights armAfter={armAfter}>
            {u.ask.text}
          </ConfirmDialog>
        </Suspense>
      )}
      {r.ask && (
        <Suspense fallback={<Waiting />}>
          <ConfirmDialog open title={WORDS.redoAskTitle} confirm={r.ask.fix ?? WORDS.redoAnyway} onConfirm={() => redoGo(r.ask?.step ?? null, true)} onCancel={() => setR({ ...r, ask: null })} changesLights armAfter={armAfter}>
            {r.ask.text}
          </ConfirmDialog>
        </Suspense>
      )}
    </div>
  );
}
