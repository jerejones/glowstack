// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The conflict notice (slices P6a and D3c): someone else changed a look
// after this screen did, so this screen's Undo would overwrite theirs. It
// says who, and offers "Keep theirs" or "Put mine back", each naming the
// conflict shown at the press (decision 19; conflict.ts): the server
// settles that one or nothing. The phone's Adjust and the studio's panel
// show the same notice for the look they are about; the phone puts "Put
// mine back" in its visit's undo step (group), the desk in a step of its own.

import { useState } from 'react';
import { act } from '../api/client.ts';
import { useMine } from '../api/mine.ts';
import { Button, ButtonRow } from '../kit/Button.tsx';
import { Notice } from '../kit/Notes.tsx';
import { settleCommand } from './conflict.ts';
import { useSubjectIn } from '../kit/subject.ts';
import styles from './Conflict.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const SAY = {
  changedOn: (who: string) => `Changed on ${who}`,
  changedSays: 'Your change and theirs are different now. Choose which the house keeps.',
  keepTheirs: 'Keep theirs',
  putMineBack: 'Put mine back',
  unconfirmed: "We couldn't confirm it. The screen shows what the house has.",
};

const outcomeWords = (out: { kind: string; text?: string; fix?: string }): string | null =>
  out.kind === 'done' ? null : out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : (out.text ?? SAY.unconfirmed)) : SAY.unconfirmed;

/**
 * Conflict is the notice for the look of the subject it is in (a look's screen, kind look; the studio's panel on a
 * look that is on, kind edit with the look's id: decision 31), when this screen has one about it; group is the undo
 * step "Put mine back" joins. Under a new look's panel (kind item) there is none.
 */
export function Conflict({ group }: { group?: string | undefined }) {
  const open = useSubjectIn(['look', 'edit']);
  const id = open?.id ?? '';
  const c = useMine()?.conflict;
  const [busy, setBusy] = useState<'theirs' | 'mine' | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!open || !c || c.look !== id) return null;
  const settle = (keep: 'theirs' | 'mine', expect: string) => {
    setBusy(keep);
    setError(null);
    void act('conflict.settle', settleCommand(id, keep, { version: expect }), keep === 'mine' && group ? { group } : {}).outcome.then((out) => {
      setBusy(null);
      setError(outcomeWords(out));
    });
  };
  return (
    <div className={styles.conflict} data-conflict>
      <Notice tone="warn" icon="alert" live>
        <strong>{SAY.changedOn(c.by.label)}</strong> {SAY.changedSays}
      </Notice>
      <ButtonRow>
        <Button size="sm" tone="quiet" busy={busy === 'theirs'} changesLights onPress={() => settle('theirs', c.version)}>
          {SAY.keepTheirs}
        </Button>
        <Button size="sm" busy={busy === 'mine'} changesLights onPress={() => settle('mine', c.version)}>
          {SAY.putMineBack}
        </Button>
      </ButtonRow>
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
