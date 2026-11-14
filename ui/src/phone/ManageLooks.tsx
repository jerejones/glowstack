// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Manage looks (p-looks-manage): where saved looks are kept in order. A
// list, not a wall: one row per look, its thumbnail, its name on as many
// lines as it needs, its tags on their own line ("On the house", then
// "Changed here"), its line, a star that makes it a favorite, and the
// arrow that says the row opens. Tapping anywhere on a row opens it in
// place, and closes the one that was open: one at a time.
//
// An open row has Rename, Duplicate, Edit in a try-on, and Delete (or
// Restore original for a config look changed here; nothing for one that
// was not, whose "Edit in a try-on" takes the whole second line), then the
// line that says why. Nothing here changes the lights: a look's settings
// on the house are its own (the build's decision 17), so deleting or
// restoring one leaves it on the house, and editing opens it as a try-on.
// Delete and Restore original ask first; every change here is one step
// for Undo, which the screen offers under its title.
//
// Each command goes to the library and the screen shows the library as the
// server sends it: a change made on another screen appears here at once,
// and one made here appears on the others.

import { Subject, useSubjectOf } from '../kit/subject.ts';
import { Suspense, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { act, useUndo } from '../api/client.ts';
import type { Outcome } from '../api/commands.ts';
import { useMine } from '../api/mine.ts';
import type { LibraryLook } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { closeTo, navigate } from '../app/router.ts';
import { pathTo } from '../app/routes.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape, Waiting } from '../app/Shape.tsx';
import { LookThumb } from '../app/Thumb.tsx';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { ConfirmDialog, TaskTop } from '../kit/Overlays.tsx';
import { TextField } from '../kit/TextField.tsx';
import { WORDS } from '../app/tryWords.ts';
import { UndoButton } from '../app/UndoButton.tsx';
import { countLine, deleteLine, facts, order, reasonLine, restoreLine, rove, starLabel, wherePlaces } from './manage.ts';
import styles from './ManageLooks.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { count } from '../words.ts';

const SAY = {
  title: 'Manage looks',
  search: 'Search looks',
  clear: 'Clear the search',
  onHouse: 'On the house',
  changedHere: 'Changed here',
  rename: 'Rename',
  duplicate: 'Duplicate',
  edit: 'Edit in a try-on',
  del: 'Delete',
  restore: 'Restore original',
  open: (name: string) => `${name}: show what you can do with it`,
  close: (name: string) => `${name}: hide what you can do with it`,
  renameTitle: (name: string) => `Rename ${name}`,
  renameLine: 'Only the name changes. The lights stay as they are.',
  name: 'Name',
  needName: 'Give it a name.',
  save: 'Save',
  deleteTitle: (name: string) => `Delete ${name}?`,
  restoreTitle: (name: string) => `Restore the original ${name}?`,
  unconfirmed: "We couldn't confirm that. The list shows what is kept now.",
  none: 'No looks are kept yet',
  noneWhy: 'This is where saved looks are kept in order. Try a look on, then save it from the try-on, or save one that is on the house from its card.',
  toLooks: 'Go to Looks',
  noMatch: (q: string) => `No looks match “${q.trim()}”`,
  noMatchWhy: (n: number) => `There are ${count(n)} looks in all.`,
};

/** said is an answer's words when it was not done. */
function said(out: Outcome): string | null {
  if (out.kind === 'done') return null;
  if (out.kind === 'refused') return out.fix ? `${out.text} ${out.fix}` : out.text;
  if (out.kind === 'restarted') return WORDS.restartedPending;
  return SAY.unconfirmed;
}

/** One command from a row at a time: which is waiting, and the last answer that was not done. */
interface RowState {
  busy: 'favorite' | 'duplicate' | null;
  error: string | null;
}

export function ManageLooks() {
  const library = useTopic('looks');
  const house = useTopic('house');
  const tryingOn = Boolean(useMine()?.tryon?.looks?.length);
  const undo = useUndo();
  const undoOnce = useRef(false);
  undoOnce.current ||= Boolean(undo.text || undo.restarted);
  const seenUndo = undoOnce.current;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [rows, setRows] = useState<ReadonlyMap<string, RowState>>(new Map());
  const [dialog, setDialog] = useState<{ kind: 'rename' | 'delete' | 'restore'; look: LibraryLook } | null>(null);
  const scrollTo = useRef<string | null>(null);
  // The row whose button is the list's one Tab stop (rove): the open row's, else the one the keys last reached.
  const [current, setCurrent] = useState<string | null>(null);

  const all = library?.looks ?? [];
  const list = order(all, house?.looks, query);
  const stop = list.some((l) => l.id === current) ? current : list.some((l) => l.id === open) ? open : (list[0]?.id ?? null);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = rove(list.map((l) => l.id), stop, e.key);
    if (next === stop || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    setCurrent(next);
    document.querySelector<HTMLButtonElement>(`[data-opener="${CSS.escape(next ?? '')}"]`)?.focus();
  };
  const onHouse = all.filter((l) => wherePlaces(l.id, house?.looks).length > 0).length;
  const close = () => closeTo(pathTo('looks'));

  // A row opened by the screen (a duplicate made here) is scrolled to once it is drawn.
  useEffect(() => {
    if (!scrollTo.current || open !== scrollTo.current) return;
    const el = document.querySelector(`[data-manage="${CSS.escape(open)}"]`);
    if (!el) return;
    scrollTo.current = null;
    el.scrollIntoView({ block: 'nearest' });
  });

  const setRow = (id: string, s: RowState) => setRows((m) => new Map(m).set(id, s));
  const run = (id: string, busy: RowState['busy'], sent: Promise<Outcome>, then?: (out: Outcome) => void) => {
    setRow(id, { busy, error: null });
    void sent.then((out) => {
      setRow(id, { busy: null, error: said(out) });
      then?.(out);
    });
  };

  const top = (
    <TaskTop
      close="down"
      onClose={close}
      title={<Heading className={cx(text.h, styles.title)}>{SAY.title}</Heading>}
      sub={library ? <span data-count>{countLine(all.length, onHouse)}</span> : undefined}
    />
  );

  if (!library) {
    return (
      <div className={styles.screen}>
        {top}
        <Shape kind="list" />
      </div>
    );
  }

  if (all.length === 0) {
    return (
      <div className={styles.screen}>
        {top}
        <div className={styles.empty}>
          <h2 className={cx(text.d2)}>{SAY.none}</h2>
          <p className={cx(text.b, styles.emptyLine)}>{SAY.noneWhy}</p>
          <Button tone="gray" icon="looks" block onPress={close}>
            {SAY.toLooks}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.screen}>
      {top}
      {/* Undo in its one place, under the top bar at the right, in a row that keeps its height (FX1, D9): every change here is one step. */}
      <div className={styles.undoRow} data-undo-row>
        {(undo.text || undo.restarted || seenUndo) && (
          <Suspense fallback={<Waiting />}>
            <UndoButton />
          </Suspense>
        )}
      </div>
      <div className={styles.search}>
        <TextField label={SAY.search} placeholder={SAY.search} icon="search" value={query} onChange={setQuery} />
        {query && <IconButton icon="x" label={SAY.clear} className={cx(styles.clear)} onPress={() => setQuery('')} />}
      </div>
      {list.length === 0 ? (
        <div className={styles.empty} role="status">
          <h2 className={cx(text.d2)}>{SAY.noMatch(query)}</h2>
          <p className={cx(text.b, styles.emptyLine)}>{SAY.noMatchWhy(all.length)}</p>
          <Button tone="quiet" block onPress={() => setQuery('')}>
            {WORDS.clearTheSearch}
          </Button>
        </div>
      ) : (
        <ul className={styles.list} aria-label={SAY.title}>
          {list.map((l) => (
            // Each row's look is its subject (decision 31's addendum, item 1): its star and its Duplicate name it.
            <Subject key={l.id} kind="library" id={l.id}>
            <Row
              look={l}
              current={l.id === stop}
              onKey={onKey}
              on={wherePlaces(l.id, house?.looks)}
              open={open === l.id}
              state={rows.get(l.id) ?? { busy: null, error: null }}
              onToggle={() => {
                setCurrent(l.id);
                setOpen((o) => (o === l.id ? null : l.id));
              }}
              run={run}
              onCopied={(copy) => {
                // The copy opens, in its place in the list, and comes into view.
                scrollTo.current = copy;
                setOpen(copy);
              }}
              onEdit={() => navigate(pathTo('try', {}, { look: l.id, ...(tryingOn ? { swap: '1' } : {}) }))}
              onDialog={(kind) => setDialog({ kind, look: l })}
            />
            </Subject>
          ))}
        </ul>
      )}
      {/* A dialog's look is the one it was opened on, its subject: another is another dialog. */}
      {dialog?.kind === 'rename' && (
        <Subject kind="library" id={dialog.look.id}>
          <RenameDialog look={dialog.look} onDone={() => setDialog(null)} />
        </Subject>
      )}
      {(dialog?.kind === 'delete' || dialog?.kind === 'restore') && (
        <Subject kind="library" id={dialog.look.id}>
          <AskDialog kind={dialog.kind} look={dialog.look} on={wherePlaces(dialog.look.id, house?.looks)} onDone={() => setDialog(null)} />
        </Subject>
      )}
    </div>
  );
}

interface RowProps {
  look: LibraryLook;
  /** The list's one Tab stop is this row's (its button and its star); the arrow keys move it (rove). */
  current: boolean;
  onKey: (e: KeyboardEvent<HTMLButtonElement>) => void;
  on: readonly string[];
  open: boolean;
  state: RowState;
  onToggle: () => void;
  /** The list's record of a row's press: busy while it is answered, then its line. */
  run: (id: string, busy: RowState['busy'], sent: Promise<Outcome>, then?: (out: Outcome) => void) => void;
  /** A copy made: it opens. */
  onCopied: (copy: string) => void;
  onEdit: () => void;
  onDialog: (kind: 'rename' | 'delete' | 'restore') => void;
}

function Row({ look, current, onKey, on, open, state, onToggle, run, onCopied, onEdit, onDialog }: RowProps) {
  const { id } = useSubjectOf(['library'], 'Row');
  const onFavorite = () => run(id, 'favorite', act('looks.favorite', { look: id, favorite: !look.favorite }).outcome);
  const onDuplicate = () =>
    run(id, 'duplicate', act('looks.duplicate', { look: id }).outcome, (out) => {
      if (out.kind === 'done' && out.reply.look) onCopied(out.reply.look);
    });
  const f = facts(look);
  const reason = reasonLine(look, on);
  const body = `manage-${look.id}`;
  // The whole row opens it: a tap on its picture, words or arrow (the arrow is the sign, not a target of its own).
  const toggle = (e: MouseEvent) => {
    if ((e.target as Element).closest('[data-star]')) return;
    if ((e.target as Element).closest('button')) return;
    onToggle();
  };
  return (
    <li className={cx(styles.row, open && styles.open)} data-manage={look.id} data-open={open || undefined}>
      <div className={styles.head} onClick={toggle}>
        <span className={styles.thumb} aria-hidden="true">
          <LookThumb of={{ url: look.thumb }} />
        </span>
        <button type="button" className={styles.opener} tabIndex={current ? 0 : -1} data-opener={look.id} onKeyDown={onKey} aria-expanded={open} aria-controls={open ? body : undefined} aria-label={open ? SAY.close(look.name) : SAY.open(look.name)} onClick={onToggle}>
          <span className={cx(text.h, styles.name)}>{look.name}</span>
          {(on.length > 0 || f.changed) && (
            <span className={styles.tags}>
              {on.length > 0 && <span className={cx(text.m, styles.tag, styles.warm)}>{SAY.onHouse}</span>}
              {f.changed && <span className={cx(text.m, styles.tag)}>{SAY.changedHere}</span>}
            </span>
          )}
          {look.line && <span className={cx(text.b, styles.line)}>{look.line}</span>}
        </button>
        <span className={styles.star} data-star data-stays-live>
          <IconButton icon="star" label={starLabel(look.name, look.favorite)} on={look.favorite} busy={state.busy === 'favorite'} tabStop={current} changesLights reasonElsewhere onPress={onFavorite} />
        </span>
        <span className={styles.arrow} aria-hidden="true">
          <Icon name={open ? 'up' : 'down'} size={22} />
        </span>
      </div>
      {state.error && !open && (
        <p className={cx(text.m, styles.error)} role="alert">
          {state.error}
        </p>
      )}
      {open && (
        <div className={styles.body} id={body}>
          <div className={styles.buttons} data-fourth={f.fourth}>
            <Button tone="gray" size="md" block opens="dialog" changesLights reasonElsewhere onPress={() => onDialog('rename')}>
              {SAY.rename}
            </Button>
            <Button tone="gray" size="md" block busy={state.busy === 'duplicate'} changesLights reasonElsewhere onPress={onDuplicate}>
              {SAY.duplicate}
            </Button>
            <span className={cx(f.fourth === 'none' && styles.wide)}>
              <Button tone="gray" size="md" block onPress={onEdit}>
                {SAY.edit}
              </Button>
            </span>
            {f.fourth === 'delete' && (
              <Button tone="quiet" size="md" block opens="dialog" changesLights reasonElsewhere onPress={() => onDialog('delete')}>
                {SAY.del}
              </Button>
            )}
            {f.fourth === 'restore' && (
              <Button tone="gray" size="md" block opens="dialog" changesLights reasonElsewhere onPress={() => onDialog('restore')}>
                {SAY.restore}
              </Button>
            )}
          </div>
          {state.error && (
            <p className={cx(text.m, styles.error)} role="alert">
              {state.error}
            </p>
          )}
          {reason && <p className={cx(text.b, styles.reason)}>{reason}</p>}
        </div>
      )}
    </li>
  );
}

/** RenameDialog is the kit's dialog with one text field: the new name, sent once; it closes when the library has it. */
function RenameDialog({ look, onDone }: { look: LibraryLook; onDone: () => void }) {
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
      <p className={cx(text.m, styles.dialogLine)}>{SAY.renameLine}</p>
    </ConfirmDialog>
  );
}

/** AskDialog asks before Delete and Restore original, and says what each leaves on the house. */
function AskDialog({ kind, look, on, onDone }: { kind: 'delete' | 'restore'; look: LibraryLook; on: readonly string[]; onDone: () => void }) {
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
      sends
      busy={busy}
      error={error}
      onConfirm={go}
      onCancel={onDone}
    >
      {kind === 'delete' ? deleteLine(look.name, on) : restoreLine(on)}
    </ConfirmDialog>
  );
}
