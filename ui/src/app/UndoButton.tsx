// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Undo, on Tonight and in the studio's top bar: the kit's quiet button,
// "Undo: {what}", taking back this screen's newest change; it asks first
// when someone else changed it since, and is busy until its answer is
// settled. Loaded only when there is something to undo on the phone
// (phone/Tonight.tsx); the studio's Ctrl Z presses it (pressUndo).

import { Suspense, useEffect, useRef, useState, useLayoutEffect } from 'react';
import { later } from './later.ts';
import { act, useUndo } from '../api/client.ts';
import { Button } from '../kit/Button.tsx';
import { useLights } from './LightsGate.tsx';
import { WORDS } from './tryWords.ts';
import { answered, IDLE, undoCommand, undoLine, undoneText, type Undoing } from './undoing.ts';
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
}

export function UndoButton({ short = false, className, size = 'sm', onAsking, armAfter = 0 }: UndoButtonProps = {}) {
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
    const said = undo.text ?? '';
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
  if (!undo.text && !undo.restarted && !said) return null;
  return (
    <div className={cx(styles.wrap, !short && className)}>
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
      {/* Its words in full, under it, while the pointer is over it or the keyboard is on it (FX2, S11): the button is
          one line, cut, and says them whole only to assistive technology. */}
      {!short && (said || undo.text) && (
        <span className={styles.full} aria-hidden="true" data-undo-full>
          {said ?? WORDS.undoWhat(undo.text ?? '')}
        </span>
      )}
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
