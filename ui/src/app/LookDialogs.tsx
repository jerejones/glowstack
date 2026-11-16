// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Managing a look in the library, as a dialog (p-looks-manage; slices P9a
// and D3c): Rename, and asking before Delete and Restore original. The
// phone's Manage looks and the studio's Looks panel open the same ones.
// Nothing here changes the lights: a look's settings on the house are its
// own (the build's decision 17), so deleting or restoring one leaves it on
// the house. Each is one step for Undo. Each names the look of the subject
// it is opened in (kind library, decision 31), never a prop's.

import { useState } from 'react';
import { act } from '../api/client.ts';
import type { Outcome } from '../api/commands.ts';
import type { LibraryLook } from '../api/types.gen.ts';
import { ConfirmDialog } from '../kit/Overlays.tsx';
import { useSubjectOf } from '../kit/subject.ts';
import { TextField } from '../kit/TextField.tsx';
import { deleteLine, restoreLine } from './manage.ts';
import { WORDS } from './tryWords.ts';
import styles from './LookDialogs.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const SAY = {
  renameTitle: (name: string) => `Rename ${name}`,
  renameLine: 'Only the name changes. The lights stay as they are.',
  name: 'Name',
  needName: 'Give it a name.',
  save: 'Save',
  del: 'Delete',
  restore: 'Restore original',
  deleteTitle: (name: string) => `Delete ${name}?`,
  restoreTitle: (name: string) => `Restore the original ${name}?`,
  unconfirmed: "We couldn't confirm that. The list shows what is kept now.",
};

/** said is an answer's words when it was not done. */
export function said(out: Outcome): string | null {
  if (out.kind === 'done') return null;
  if (out.kind === 'refused') return out.fix ? `${out.text} ${out.fix}` : out.text;
  if (out.kind === 'restarted') return WORDS.restartedPending;
  return SAY.unconfirmed;
}

/** RenameDialog is the kit's dialog with one text field: the new name, sent once; it closes when the library has it. */
export function RenameDialog({ look, onDone }: { look: LibraryLook; onDone: () => void }) {
  const { id } = useSubjectOf(['library'], 'RenameDialog');
  const [name, setName] = useState(look.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = () => {
    const n = name.trim();
    if (!n) {
      setError(SAY.needName);
      return;
    }
    if (n === look.name) {
      onDone();
      return;
    }
    setBusy(true);
    setError(null);
    void act('looks.rename', { look: id, name: n }).outcome.then((out) => {
      setBusy(false);
      const why = said(out);
      if (why) setError(why);
      else onDone();
    });
  };
  return (
    <ConfirmDialog open title={SAY.renameTitle(look.name)} confirm={SAY.save} sends busy={busy} onConfirm={save} onCancel={onDone}>
      <TextField label={SAY.name} showLabel value={name} onChange={setName} error={error} />
      <p className={cx(text.m, styles.line)}>{SAY.renameLine}</p>
    </ConfirmDialog>
  );
}

/** AskDialog asks before Delete and Restore original, and says what each leaves on the house. */
export function AskDialog({ kind, look, on, desk, onDone }: { kind: 'delete' | 'restore'; look: LibraryLook; on: readonly string[]; desk: boolean; onDone: () => void }) {
  const { id } = useSubjectOf(['library'], 'AskDialog');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = () => {
    setBusy(true);
    setError(null);
    const sent = kind === 'delete' ? act('looks.delete', { look: id }) : act('looks.restore', { look: id });
    void sent.outcome.then((out) => {
      setBusy(false);
      const why = said(out);
      if (why) setError(why);
      else onDone();
    });
  };
  return (
    <ConfirmDialog
      open
      title={kind === 'delete' ? SAY.deleteTitle(look.name) : SAY.restoreTitle(look.name)}
      confirm={kind === 'delete' ? SAY.del : SAY.restore}
      // Deleting is not quieter than Cancel (FX2b, SB40): the kit's tone for such an act.
      warn={kind === 'delete'}
      sends
      busy={busy}
      error={error}
      onConfirm={go}
      onCancel={onDone}
    >
      {kind === 'delete' ? deleteLine(look.name, on, desk) : restoreLine(on, desk)}
    </ConfirmDialog>
  );
}
