// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Places tree's rows (slice W6a; d-places). A row has a grip that
// moves it, its name, its lights and a menu that lists only what can be
// done (places.ts, menuOf); Everything has neither grip nor menu, a strip
// no grip. Clicking a name chooses the row; its arrow opens it. Rename is
// a field in place with Save and Cancel; Delete group asks first, in the
// row. While a group is being made or changed, each place and zone has
// "Add" where its menu was, or reads "In the group".
//
// Every command here changes the places overlay (library.yaml's places) and no
// light: place.rename, place.also, place.group, place.ungroup and place.move,
// each naming what the screen showed (expect), so the server refuses one made
// stale by another screen. Each is one step for Undo. Which strips make a
// place is the config's: no row offers to change it.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { act } from '../api/client.ts';
import type { Site, TimedLook } from '../api/model.ts';
import { useLights } from '../app/LightsGate.tsx';
import { Button, ButtonRow } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Menu } from '../kit/Overlays.tsx';
import type { Fed } from '../kit/pointer.ts';
import { TextField } from '../kit/TextField.tsx';
import { usePointerDrag } from '../kit/usePointerDrag.ts';
import { ZoneMark } from './views/parts.tsx';
import type { Shape } from './views/places.ts';
import { alsoLine, alsoOf, alsoProblem, deleteQuestion, joinReason, dropAt, lightsLine, menuOf, moveTo, nameProblem, PLACES, REORDER, shownGroup, siblingsOf, type Action, type Row, type ShownGroup, type Tree } from './places.ts';
import { useFormSave } from './useFormSave.ts';
import styles from './DeskPlaces.module.css';
import { FormFocus } from './FormFocus.tsx';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';

/** A group being made or changed: its name and places as typed and chosen here. */
export interface GroupValue {
  name: string;
  places: string[];
}

/** The group editor's state: what is typed, the group it changes (null: a new one), and that group as shown when the editing began (what Save names). */
export interface GroupEdit {
  value: GroupValue;
  thing: string | null;
  base: ShownGroup | null;
}

/** A move: the row goes before `before` ('' for last), naming the order its kind had as the screen showed it. */
interface Move {
  before: string;
  expect: string[];
}

export interface TreeContext {
  site: Site;
  tree: Tree;
  timed: readonly TimedLook[];
  chosen: string | null;
  choose: (row: Row) => void;
  open: ReadonlySet<string>;
  toggle: (key: string) => void;
  /** The group being made or changed, and starting, changing or ending it. */
  editing: GroupEdit | null;
  setEditing: (e: GroupEdit | null) => void;
  /** A group deleted from this page: should an Undo bring it back, its row is brought into view (FX5c, WR11). */
  deletedHere: (id: string) => void;
  /** A zone's mark, its color and shape as the Places view draws it, by zone place id (FX3c, WS4 and WS46). */
  mark: (id: string) => { color: string; shape: Shape } | null;
}

/** The grip: a press on it drags the row along its list, and a drop sends the move; a line shows only where it can land. */
function Grip({ row, list, order, move, disabled, onLanding }: { row: Row; list: readonly string[]; order: string[]; move: (m: Move) => void; disabled: string | null; onLanding: (l: Landing | null) => void }) {
  const at = useRef<HTMLSpanElement>(null);
  const slotAt = (y: number): number | null => {
    const box = at.current?.closest<HTMLElement>('[data-move-list]');
    if (!box || !row.list) return null;
    const rows = [...box.querySelectorAll<HTMLElement>(':scope > [data-move-row]')].filter((r) => r.dataset.moveRow === row.list);
    const top = rows[0]?.getBoundingClientRect().top ?? 0;
    const bottom = rows[rows.length - 1]?.getBoundingClientRect().bottom ?? 0;
    if (y < top - 24 || y > bottom + 24) return null; // outside the list: it lands nowhere
    return rows.filter((r) => {
      const b = r.getBoundingClientRect();
      return b.top + b.height / 2 < y;
    }).length;
  };
  // Only the drop sends: the drag's steps draw the landing line.
  const dropped: Fed = { change: () => {}, commit: (m: Move | null) => m && move(m) };
  const drag = usePointerDrag<number | null>({
    inert: !!disabled,
    values: [dropped],
    view: (v) => onLanding(typeof v === 'number' && row.list ? { list: row.list, slot: v } : null),
    ended: () => onLanding(null),
    act: (a, p) => {
      const slot = slotAt(p.y);
      const lands = slot === null ? null : dropAt(list, row.id, slot);
      if (a === 'tap') return { effects: [{ do: 'view', view: null }] };
      if (a === 'end') return { effects: [{ do: 'view', view: null }, { do: 'give', value: lands ? { before: lands.before, expect: order } : null, end: true }] };
      return { effects: [{ do: 'view', view: lands ? slot : null }] };
    },
  });
  return <span ref={at} className={cx(styles.grip, disabled && styles.gripOff)} data-drag data-grip={row.id} aria-hidden="true" onPointerDown={drag.onPointerDown} />;
}

/** rowNamed is a place's or a group's row in the tree, by its id: where a form about it gives the keyboard back (FX6c, WT9). */
export const rowNamed = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-name="${CSS.escape(id)}"]`);

/** The line under a row: what went wrong, in the red line's color. */
function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p className={cx(text.m, styles.error)} role="alert">
      <Icon name="alert" size={18} />
      {error}
    </p>
  ) : null;
}

/** A row's own part: its line, its menu, and its rename, other-names and delete forms. */
function RowBody({ row, ctx, depth, setLanding, list }: { row: Row; ctx: TreeContext; depth: number; setLanding: (l: Landing | null) => void; list: readonly string[] }) {
  const id = row.id;
  const lights = useLights();
  const off = lights.live ? null : lights.reason;
  // The row's presses with no form (a join, a delete, the config's name, a move), and each form's own save.
  const answer = useFormSave();
  const nameSave = useFormSave();
  const alsoSave = useFormSave();
  const [asking, setAsking] = useState(false);
  // A form open: what is typed, on what the list showed when it opened (what Save names).
  const [renaming, setRenaming] = useState<{ text: string; base: string } | null>(null);
  const [other, setOther] = useState<{ text: string; base: string[] } | null>(null);
  // Closing a form forgets its save: an answer still on the way does not close it again later.
  const closeOther = () => {
    alsoSave.reset();
    setOther(null);
  };
  const closeRename = () => {
    nameSave.reset();
    setRenaming(null);
  };
  const { tree, site, editing } = ctx;
  // Its kind's order as this screen shows it now: what a move names.
  const order = siblingsOf(site, id) ?? [];
  const strip = row.kind === 'strip';
  const move = (m: Move) => answer.send('move', act('place.move', { place: id, before: m.before, expect: m.expect }));
  const run = (a: Action) => {
    answer.clear();
    if (a === 'also') {
      alsoSave.reset();
      setOther({ text: row.also.join(', '), base: [...row.also] });
    } else if (a === 'rename') {
      nameSave.reset();
      setRenaming({ text: row.name, base: row.name });
    } else if (a === 'up' || a === 'down') {
      const to = moveTo(tree, row, a);
      if (to) move({ before: to.before, expect: order });
    } else if (a === 'config-name') answer.send('rename.config', act('place.rename', { place: id, name: '', expect: row.name }));
    else if (a === 'delete') setAsking(true);
    else if (a === 'change') {
      const g = shownGroup(site, id);
      if (g) ctx.setEditing({ value: { name: g.name, places: [...g.places] }, thing: id, base: g });
    } else if (a === 'new-group') ctx.setEditing({ value: { name: '', places: [id] }, thing: null, base: null });
    else if (a.startsWith('add:')) {
      // The group as its menu item shows it now: "Add to {group}" names it whole.
      const g = shownGroup(site, a.slice(4));
      if (g) answer.send('group.join', act('place.group', { place: a.slice(4), name: g.name, places: [...g.places.filter((p) => p !== id), id], expect: g }));
    }
  };
  const menu = menuOf(row, tree, REORDER);
  const inGroup = editing?.value.places.includes(id) ?? false;
  // While a group is made, a row that cannot be added says why in its second line (FX3c, WS45).
  const joinWhy = editing ? (row.id === editing.thing ? 'Being changed above' : joinReason(site, row, editing.value.places)) : null;
  const canJoin = (row.kind === 'zone' || row.kind === 'place') && !joinWhy;
  const problem = renaming ? nameProblem(site, id, renaming.text, strip) : null;
  const save = () => {
    if (!renaming || problem) return;
    nameSave.send('rename', act('place.rename', { place: id, name: renaming.text.trim(), expect: renaming.base }), () => setRenaming(null));
  };
  // Other names (FX1's also): typed separated by commas, held to the server's rules before Save.
  const others = other ? alsoOf(other.text) : [];
  const otherProblem = other ? alsoProblem(site, others) : null;
  const saveOthers = () => {
    if (!other || otherProblem) return;
    alsoSave.send('also', act('place.also', { place: id, also: others, expect: other.base }), () => setOther(null));
  };
  const chosen = ctx.chosen === row.key;
  const zoneMark = row.kind === 'zone' ? ctx.mark(row.id) : null;
  const opens = row.children.length > 0;
  const isOpen = ctx.open.has(row.key);
  const toggleIn = () => {
    if (!editing) return;
    ctx.setEditing({ ...editing, value: { ...editing.value, places: inGroup ? editing.value.places.filter((p) => p !== id) : [...editing.value.places, id] } });
  };
  return (
    <>
      <div className={cx(styles.line, chosen && styles.chosen, editing && inGroup && styles.inGroup)} style={vars({ '--depth': depth })}>
        {REORDER && row.list && !editing ? <Grip row={row} list={list} order={order} move={move} disabled={off ?? (answer.busy ? 'Moving…' : null)} onLanding={setLanding} /> : <span className={styles.noGrip} />}
        {opens ? (
          <AriaButton className={cx(styles.arrow)} aria-expanded={isOpen} aria-label={`${isOpen ? 'Close' : 'Open'} ${row.name}`} onPress={() => ctx.toggle(row.key)}>
            <Icon name={isOpen ? 'down' : 'right'} size={18} />
          </AriaButton>
        ) : (
          <span className={styles.noArrow} />
        )}
        <AriaButton className={cx(styles.name)} aria-pressed={chosen} onPress={() => ctx.choose(row)} data-name={row.id}>
          {zoneMark && <ZoneMark {...zoneMark} />}
          <span className={cx(row.kind === 'zone' || row.kind === 'everything' ? text.h : text.b, styles.nameWords)}>{row.name}</span>
          {row.notWired && <span className={cx(text.m, styles.notWired)}>{PLACES.notWired}</span>}
        </AriaButton>
        <span className={cx(text.m, text.num, styles.lights)}>{lightsLine(row)}</span>
        <span className={cx(styles.end, editing && styles.endJoin)}>
          {editing && canJoin ? (
            <Button tone={inGroup ? 'gray' : 'quiet'} size="sm" icon={inGroup ? 'check' : 'plus'} label={inGroup ? `Take ${row.name} out of the group` : `Add ${row.name} to the group`} disabled={off} onPress={toggleIn}>
              {inGroup ? 'In the group' : 'Add'}
            </Button>
          ) : !editing && menu.items.length > 0 ? (
            <Menu label={`What to do with ${row.name}`} {...(menu.title ? { title: menu.title } : {})} actions={menu.items} onAction={(a) => run(a as Action)} disabled={off ?? (answer.busy ? 'Saving…' : null)} />
          ) : null}
        </span>
      </div>
      {(row.line || row.fromConfig || row.renamed || row.also.length > 0 || joinWhy) && (
        <p className={cx(text.m, styles.second)} style={vars({ '--depth': depth })}>
          {joinWhy && <span className={styles.joinWhy} data-join-why={id}>{joinWhy}</span>}
          {row.fromConfig && <span className={cx(text.m, styles.tag)}>{PLACES.fromConfig}</span>}
          {row.renamed && <span className={cx(text.m, styles.tag)}>{PLACES.changedHere}</span>}
          {row.line && <span>{row.line}</span>}
          {row.also.length > 0 && <span data-also={id}>{alsoLine(row.also)}</span>}
        </p>
      )}
      {other && (
        <FormFocus k={`also:${id}`} back={() => rowNamed(id)} onEscape={closeOther}>
          <form className={styles.rename} style={vars({ '--depth': depth })} data-also-editor={id} onSubmit={(e) => { e.preventDefault(); saveOthers(); }}>
            <TextField label={`Other names for ${row.name}, separated by commas`} value={other.text} onChange={(t) => setOther({ ...other, text: t })} error={otherProblem} disabled={off ?? (alsoSave.busy !== null ? 'Saving…' : null)} />
            <ButtonRow>
              <Button tone="gray" size="sm" submit disabled={otherProblem ?? off} reasonElsewhere={!!otherProblem} busy={alsoSave.busy !== null}>Save</Button>
              <Button tone="quiet" size="sm" onPress={closeOther}>Cancel</Button>
            </ButtonRow>
            <ErrorLine error={alsoSave.error} />
            <p className={cx(text.m, styles.says)} data-also-says>{PLACES.alsoSays}</p>
          </form>
        </FormFocus>
      )}
      {renaming && (
        <FormFocus k={`rename:${id}`} back={() => rowNamed(id)} select onEscape={closeRename}>
          <form className={styles.rename} style={vars({ '--depth': depth })} data-rename={id} onSubmit={(e) => { e.preventDefault(); save(); }}>
            <TextField label={`New name for ${row.name}`} value={renaming.text} onChange={(t) => setRenaming({ ...renaming, text: t })} error={problem} disabled={off ?? (nameSave.busy !== null ? 'Saving…' : null)} />
            <ButtonRow>
              <Button tone="gray" size="sm" submit disabled={problem ?? off} reasonElsewhere={!!problem} busy={nameSave.busy !== null}>Save</Button>
              <Button tone="quiet" size="sm" onPress={closeRename}>Cancel</Button>
            </ButtonRow>
            <ErrorLine error={nameSave.error} />
            <p className={cx(text.m, styles.says)} data-rename-says>{PLACES.renameSays}</p>
          </form>
        </FormFocus>
      )}
      {asking && (
        <div className={styles.ask} role="group" aria-label={`Delete ${row.name}`} style={vars({ '--depth': depth })}>
          <p className={cx(text.b)}>{deleteQuestion({ id, name: row.name }, ctx.timed)}</p>
          <ButtonRow>
            <Button tone="warn" size="sm" disabled={off} busy={answer.busy !== null}
              onPress={() => answer.send('group.delete', act('place.ungroup', { place: id, expect: shownGroup(site, id) ?? { name: row.name, places: [] } }), () => { setAsking(false); ctx.deletedHere(id); })}>
              Delete group
            </Button>
            <Button tone="quiet" size="sm" onPress={() => setAsking(false)}>Cancel</Button>
          </ButtonRow>
        </div>
      )}
      <ErrorLine error={answer.error} />
    </>
  );
}

/** Where a dragged row would land: before the row at slot of its list (slot = its length: last). */
export interface Landing {
  list: string;
  slot: number;
}

/** A list of rows, and the line where a dragged row would land. */
export function RowList({ rows, ctx, depth, label, children }: { rows: readonly Row[]; ctx: TreeContext; depth: number; label?: string; children?: (row: Row) => ReactNode }) {
  const [landing, setLanding] = useState<Landing | null>(null);
  // An inert grip's press is abandoned: the line goes with the link.
  const live = useLights().live;
  useEffect(() => {
    if (!live) setLanding(null);
  }, [live]);
  return (
    <ul className={styles.list} data-move-list="" {...(label ? { 'aria-label': label } : {})}>
      {rows.map((row) => {
        const list = row.list ? (ctx.tree.lists[row.list] ?? []) : [];
        const at = list.indexOf(row.id);
        const here = landing && row.list === landing.list;
        return (
          <li key={row.key} className={cx(styles.row, here && landing.slot === at && styles.landBefore, here && landing.slot === list.length && at === list.length - 1 && styles.landAfter)}
            data-move-row={row.list ?? undefined} data-row={row.key} data-place={row.id} data-kind={row.kind}>
            <RowBody row={row} ctx={ctx} depth={depth} setLanding={setLanding} list={list} />
            {children?.(row)}
            {row.children.length > 0 && ctx.open.has(row.key) && <RowList rows={row.children} ctx={ctx} depth={depth + 1} />}
          </li>
        );
      })}
    </ul>
  );
}
