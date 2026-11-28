// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// "Expected to be off" (E5.5, W1): a switch in the open row of a
// controller that is not answering and has a strip recorded as working,
// and of any controller that carries the mark (the health topic's
// can_mark). It sends controller.mark_off, a note for Glowstack kept in
// places.yaml: it switches nothing, sends nothing to any controller, and
// is one step for Undo. Its own line says so. A press is a completed
// action (tools/senders.ts lists it); while the link is not live it is
// disabled with the reason, as every command is, and a refusal is said in
// the red line under it.

import { useState } from 'react';
import { act } from '../api/client.ts';
import { refusedText } from '../app/edits.ts';
import { useLights } from '../app/LightsGate.tsx';
import { Switch } from '../kit/Switch.tsx';
import { useSubjectOf } from '../kit/subject.ts';
import { MARK, type ControllerHealth } from './health.ts';
import styles from './Health.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function MarkSwitch({ controller }: { controller: ControllerHealth }) {
  // The controller open here (decision 31's addendum, item 1): its sites open it as their subject, and the command
  // names it from there, never from the prop drawn beside it.
  const { id } = useSubjectOf(['controller'], 'MarkSwitch');
  const lights = useLights();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = controller.expected === true;
  const mark = (off: boolean) => {
    setError(null);
    setBusy(true);
    void act('controller.mark_off', { controller: id, off }).outcome.then((out) => {
      setBusy(false);
      if (out.kind === 'refused') setError(refusedText(out));
      else if (out.kind === 'unconfirmed') setError('We couldn’t confirm the note was kept. Checking…');
    });
  };
  return (
    <div className={styles.mark} data-mark-off={controller.id}>
      <Switch label={MARK.label} on={on} onChange={mark} disabled={lights.live ? null : lights.reason} busy={busy} />
      <p className={cx(text.b, styles.markSays)}>{MARK.says}</p>
      {error && (
        <p className={cx(text.b, styles.error)} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
