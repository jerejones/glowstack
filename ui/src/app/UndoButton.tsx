// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Undo, on Tonight and in the studio's top bar: the kit's quiet button, "Undo: {what}", taking back this
// screen's newest change; it asks first when someone else changed it since,
// and is busy until its answer is settled. Loaded only when there is
// something to undo (phone/Tonight.tsx).

import { Suspense, useEffect, useRef, useState } from 'react';
import { later } from '../app/later.ts';
import { act, useUndo } from '../api/client.ts';
import { Button } from '../kit/Button.tsx';
import { useLights } from './LightsGate.tsx';
import { WORDS } from '../app/tryWords.ts';
import { cx } from '../styles/cx.ts';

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
export function UndoButton({ className, size = 'sm' }: { className?: string | undefined; size?: 'sm' | 'md' }) {
  const undo = useUndo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The step a "changed" refusal named: its words wait for another step to arrive.
  const [changed, setChanged] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ text: string; fix: string; step: string } | null>(null);
  const lights = useLights();
  const press = useRef<() => boolean>(() => false);
  useEffect(() => {
    const mine = () => press.current();
    pressOnScreen = mine;
    return () => {
      if (pressOnScreen === mine) pressOnScreen = null;
    };
  }, []);
  const go = (step: string | null, confirm: boolean) => {
    if (!step) return;
    setBusy(true);
    setError(null);
    setChanged(null);
    setAsk(null);
    // Settled: the button is busy until the state shows what the undo did.
    void act('undo', { step }, confirm ? { confirm: true } : {}).outcome.then((out) => {
      setBusy(false);
      if (out.kind === 'refused' && out.code === 'needs_confirm') setAsk({ text: out.text, fix: out.fix ?? WORDS.undoAnyway, step });
      else if (out.kind === 'refused' && out.code === 'changed') setChanged(step);
      else if (out.kind === 'refused' && out.code !== 'nothing_to_undo') setError(out.fix ? `${out.text} ${out.fix}` : out.text);
      else if (out.kind === 'unconfirmed') setError(WORDS.undoUnconfirmed);
    });
  };
  // A key presses it only as the button could be pressed: enabled, not busy, with a step to name.
  press.current = () => {
    if (!lights.live || busy || ask || !undo.text || !undo.step) return false;
    go(undo.step, false);
    return true;
  };
  if (!undo.text && !undo.restarted) return null;
  return (
    <div className={cx(className)}>
      <Button
        tone="quiet"
        size={size}
        icon="undo"
        busy={busy}
        error={changed !== null ? (undo.step !== changed ? WORDS.changedNow : WORDS.changed) : error}
        changesLights
        disabled={undo.text && undo.step ? null : WORDS.restartedUndo}
        onPress={() => go(undo.step, false)}
      >
        {undo.text ? WORDS.undoWhat(undo.text) : WORDS.nothingToUndo}
      </Button>
      {ask && (
        <Suspense fallback={null}>
          <ConfirmDialog
        open={ask !== null}
        title={WORDS.undoAskTitle}
        confirm={ask?.fix ?? WORDS.undoAnyway}
        onConfirm={() => go(ask?.step ?? null, true)}
        onCancel={() => setAsk(null)}
      >
        {ask?.text}
          </ConfirmDialog>
        </Suspense>
      )}
    </div>
  );
}
