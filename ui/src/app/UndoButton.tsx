// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Undo, on Tonight and in the studio's top bar: the kit's quiet button,
// "Undo: {what was done}", taking back this screen's newest change; it asks
// first when someone else changed it since, and is busy until its answer is
// settled. Loaded only when there is something to undo on the phone
// (phone/Tonight.tsx); the studio's Ctrl Z presses it (pressUndo).
//
// Redo, beside it at the desk (decision 33): the same button for this
// screen's newest redo entry, "Redo: {what it will apply}", then "Redone:
// {what it did}"; Ctrl Shift Z and Ctrl Y press it (pressRedo). Both say
// a step in the label's form (E-words): the label on the button, the full
// form, with where, on its tip and to assistive technology.

import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { later } from './later.ts';
import { act, useUndo } from '../api/client.ts';
import { Button } from '../kit/Button.tsx';
import { useLights } from './LightsGate.tsx';
import { WORDS } from './tryWords.ts';
import { answered, doneWords, IDLE, REDO_WORDS, UNDO_WORDS, undoCommand, undoLine, undoneText, type StepWords, type Undoing } from './undoing.ts';
import { cx } from '../styles/cx.ts';
import styles from './UndoButton.module.css';
import { Waiting } from './Shape.tsx';

const ConfirmDialog = later(() => import('../kit/Overlays.tsx').then((m) => m.ConfirmDialog), () => null);

/** The Undo and the Redo on screen, pressed as their buttons would be: the studio's Ctrl Z, Ctrl Shift Z and Ctrl Y (studio/useKeys.ts). */
let undoOnScreen: (() => boolean) | null = null;
let redoOnScreen: (() => boolean) | null = null;

/** pressUndo presses the Undo on screen, as a press of its button; false when there is none, or it cannot be pressed now. */
export function pressUndo(): boolean {
  return undoOnScreen?.() ?? false;
}

/** pressRedo presses the Redo on screen, as a press of its button; false when there is none, or it cannot be pressed now. */
export function pressRedo(): boolean {
  return redoOnScreen?.() ?? false;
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
}

export function UndoButton(props: UndoButtonProps = {}) {
  const undo = useUndo();
  return <StepButton {...props} w={UNDO_WORDS} label={undo.label} full={undo.full} step={undo.step} restarted={undo.restarted} />;
}

/** RedoButton is the desk's Redo (decision 33): this screen's newest redo entry, said as what it will apply; nothing when there is none. */
export function RedoButton({ className }: { className?: string | undefined }) {
  const { redo } = useUndo();
  return <StepButton className={className} w={REDO_WORDS} label={redo?.label ?? null} full={redo?.full ?? null} step={redo?.step ?? null} restarted={false} />;
}

interface StepProps extends UndoButtonProps {
  w: StepWords;
  /** The step's label (the button's words), its full form (the tip's, and the line once done), and its id. */
  label: string | null;
  full: string | null;
  step: string | null;
  restarted: boolean;
}

function StepButton({ short = false, className, size = 'sm', onAsking, armAfter = 0, w, label, full, step, restarted }: StepProps) {
  const [busy, setBusy] = useState(false);
  // The last answer's line, a "changed" refusal's step, the question (undoing.ts).
  const [u, setU] = useState<Undoing>(IDLE);
  const lights = useLights();
  const press = useRef<() => boolean>(() => false);
  useEffect(() => {
    const mine = () => press.current();
    if (w.command === 'redo') redoOnScreen = mine;
    else undoOnScreen = mine;
    return () => {
      if (redoOnScreen === mine) redoOnScreen = null;
      if (undoOnScreen === mine) undoOnScreen = null;
    };
  }, [w.command]);
  const asking = u.ask !== null;
  useEffect(() => {
    onAsking?.(asking);
  }, [asking, onAsking]);
  useEffect(() => () => onAsking?.(false), [onAsking]);
  const go = (at: string | null, confirm: boolean) => {
    const sent = undoCommand(at, confirm);
    if (!sent) return;
    setBusy(true);
    setU(IDLE);
    // Settled: the button is busy until the state shows what the press did.
    const pressed = full ?? label ?? '';
    // Each by its own name: an undo names this screen's newest step, a redo its newest redo entry (decision 19, 33).
    const outcome = w.command === 'redo' ? act('redo', sent.args, sent.opts).outcome : act('undo', sent.args, sent.opts).outcome;
    void outcome.then((out) => {
      setBusy(false);
      setU(answered(sent.args.step, out, doneWords(w, out, pressed), Date.now(), w));
    });
  };
  const ask = u.ask;
  // A done press is said, "Undone: …", long enough to read, before the next older step is offered; a press
  // meanwhile does nothing (FX1, D14). The timer only ends the saying: what it says is undoneText's.
  const said = undoneText(u, Date.now(), w);
  useEffect(() => {
    if (!u.done) return;
    const t = setTimeout(() => setU((x) => (x.done === u.done ? IDLE : x)), Math.max(0, u.done.until - Date.now()));
    return () => clearTimeout(t);
  }, [u.done]);
  // A key presses it only as the button could be pressed: enabled, not busy, not asking, with a step to name. It is
  // published at the commit, never written in a render (decision 34): a key reads what the screen shows.
  useLayoutEffect(() => {
    press.current = () => {
      // A key is a deliberate press (the desk's Ctrl Z, again and again): the reading time holds only a tap.
      if (!lights.live || busy || ask || !label || !step) return false;
      go(step, false);
      return true;
    };
  });
  if (!label && !restarted && !said) return null;
  // The button says the label; its tip and its name say the full form, which begins with the label's words.
  const words = said ?? (label ? w.what(label) : null);
  const whole = said ?? (full ? w.what(full) : words);
  return (
    <div className={cx(styles.wrap, !short && className)} data-step-button={w.command}>
      <Button
        tone="quiet"
        size={short ? 'lg' : size}
        className={cx(styles.line, short && className)}
        label={whole ?? undefined}
        icon={said ? 'check' : w.command}
        busy={busy}
        error={undoLine(u, step)}
        changesLights
        disabled={said || (label && step) ? null : WORDS.restartedUndo}
        // The step shown is the press's offer, kept at its down (decision 34; FX2 review 2, B4): a release attempts the
        // step pressed, which the server may refuse ("changed"), never one offered since.
        offer={step ?? ''}
        onPress={(pressed) => {
          if (!said && typeof pressed === 'string' && pressed) go(pressed, false);
        }}
      >
        {words ?? WORDS.nothingToUndo}
      </Button>
      {/* Its words in full, under it, while the pointer is over it or the keyboard is on it (FX2, S11): the button is
          one line, cut, and says them whole only to assistive technology. */}
      {!short && whole && (
        <span className={styles.full} aria-hidden="true" data-undo-full>
          {whole}
        </span>
      )}
      {ask && (
        <Suspense fallback={<Waiting />}>
          <ConfirmDialog
        open={ask !== null}
        title={WORDS.undoAskTitle}
        confirm={ask?.fix ?? w.anyway}
        confirmOffer={ask?.step ?? ''}
        onConfirm={(asked) => {
          if (typeof asked === 'string' && asked) go(asked, true);
        }}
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
