// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tonight's Undo: the kit's quiet button, "Undo: {what}", taking back this
// screen's newest change; it asks first when someone else changed it since,
// and is busy until its answer is settled. Loaded only when there is
// something to undo (phone/Tonight.tsx).

import { Suspense, useEffect, useState } from 'react';
import { later } from './later.ts';
import { act, useUndo } from '../api/client.ts';
import { Button } from '../kit/Button.tsx';
import { WORDS } from './tryWords.ts';
import { answered, IDLE, undoCommand, undoLine, type Undoing } from './undoing.ts';
import styles from './Tonight.module.css';
import { cx } from '../styles/cx.ts';

const ConfirmDialog = later(() => import('../kit/Overlays.tsx').then((m) => m.ConfirmDialog), () => null);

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
 * Eyes up's form (WP6): `short` is the one word "Undo", what it takes back
 * said to assistive technology, and `className` is the button's.
 * `onAsking` is told when its question opens and closes, so the screen can
 * stop taking gestures meanwhile; `armAfter` arms the question's confirm
 * only that long after it opens (the kit's ConfirmDialog).
 */
export function UndoButton({ short = false, className, onAsking, armAfter = 0 }: { short?: boolean; className?: string | undefined; onAsking?: (open: boolean) => void; armAfter?: number } = {}) {
  const undo = useUndo();
  const [busy, setBusy] = useState(false);
  // The last answer's line, a "changed" refusal's step, the question (undoing.ts).
  const [u, setU] = useState<Undoing>(IDLE);
  const asking = u.ask !== null;
  useEffect(() => {
    onAsking?.(asking);
  }, [asking, onAsking]);
  useEffect(() => () => onAsking?.(false), [onAsking]);
  if (!undo.text && !undo.restarted) return null;
  const go = (step: string | null, confirm: boolean) => {
    const sent = undoCommand(step, confirm);
    if (!sent) return;
    setBusy(true);
    setU(IDLE);
    // Settled: the button is busy until the state shows what the undo did.
    void act('undo', sent.args, sent.opts).outcome.then((out) => {
      setBusy(false);
      setU(answered(sent.args.step, out));
    });
  };
  const ask = u.ask;
  return (
    <div className={cx(styles.undo)}>
      <Button
        tone="quiet"
        size={short ? 'lg' : 'sm'}
        className={className}
        label={short && undo.text ? WORDS.undoWhat(undo.text) : undefined}
        icon="undo"
        busy={busy}
        error={undoLine(u, undo.step)}
        changesLights
        disabled={undo.text && undo.step ? null : WORDS.restartedUndo}
        onPress={() => go(undo.step, false)}
      >
        {short ? WORDS.undo : undo.text ? WORDS.undoWhat(undo.text) : WORDS.nothingToUndo}
      </Button>
      {ask && (
        <Suspense fallback={null}>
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
