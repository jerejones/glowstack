// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tonight's Undo: the kit's quiet button, "Undo: {what}", taking back this
// screen's newest change; it asks first when someone else changed it since,
// and is busy until its answer is settled. Loaded only when there is
// something to undo (phone/Tonight.tsx).

import { Suspense, useState } from 'react';
import { later } from './later.ts';
import { act, useUndo } from '../api/client.ts';
import { Button } from '../kit/Button.tsx';
import { WORDS } from '../words.ts';
import styles from './Tonight.module.css';
import { cx } from '../styles/cx.ts';

const ConfirmDialog = later(() => import('../kit/Overlays.tsx').then((m) => m.ConfirmDialog), () => null);

export /** UndoButton takes back this screen's newest change; it asks first when someone else changed it since. */
function UndoButton() {
  const undo = useUndo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ text: string; fix: string } | null>(null);
  if (!undo.text && !undo.restarted) return null;
  const go = (confirm: boolean) => {
    setBusy(true);
    setError(null);
    setAsk(null);
    // Settled: the button is busy until the state shows what the undo did.
    void act('undo', {}, confirm ? { confirm: true } : {}).outcome.then((out) => {
      setBusy(false);
      if (out.kind === 'refused' && out.code === 'needs_confirm') setAsk({ text: out.text, fix: out.fix ?? WORDS.undoAnyway });
      else if (out.kind === 'refused' && out.code !== 'nothing_to_undo') setError(out.fix ? `${out.text} ${out.fix}` : out.text);
      else if (out.kind === 'unconfirmed') setError(WORDS.undoUnconfirmed);
    });
  };
  return (
    <div className={cx(styles.undo)}>
      <Button
        tone="quiet"
        size="sm"
        icon="undo"
        busy={busy}
        error={error}
        changesLights
        disabled={undo.text ? null : WORDS.restartedUndo}
        onPress={() => go(false)}
      >
        {undo.text ? WORDS.undoWhat(undo.text) : WORDS.nothingToUndo}
      </Button>
      {ask && (
        <Suspense fallback={null}>
          <ConfirmDialog
        open={ask !== null}
        title={WORDS.undoAskTitle}
        confirm={ask?.fix ?? WORDS.undoAnyway}
        onConfirm={() => go(true)}
        onCancel={() => setAsk(null)}
      >
        {ask?.text}
          </ConfirmDialog>
        </Suspense>
      )}
    </div>
  );
}
