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
// Every command here changes the places overlay (places.yaml) and no
// light: place.rename, place.group, place.ungroup, and place.move through
// the row's own sender (useMoveSender). Each names the place open here,
// the row's subject (decision 31), and each is one step for Undo. Which
// strips make a place is the config's: no row offers to change it.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { act } from '../api/client.ts';
import type { Sent } from '../api/commands.ts';
import type { Site, TimedLook } from '../api/types.gen.ts';
import { useLights } from '../app/LightsGate.tsx';
import { Button, ButtonRow } from '../kit/Button.tsx';
import { Guarded, useGated } from '../kit/control.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Menu } from '../kit/Overlays.tsx';
import { Subject, useSubjectOf } from '../kit/subject.ts';
import { TextField } from '../kit/TextField.tsx';
import { usePointerDrag } from '../kit/usePointerDrag.ts';
import { WholeList } from '../kit/WholeList.tsx';
import { ZoneMark } from './views/parts.tsx';
import type { Shape } from './views/places.ts';
import { useSetting } from '../kit/useSetting.ts';
import { alsoLine, alsoOf, alsoProblem, deleteQuestion, joinReason, dropAt, lightsLine, listThings, menuOf, moveTo, nameProblem, PLACES, REORDER, shownGroup, siblingsOf, type Action, type Row, type ShownGroup, type Tree } from './places.ts';
import { useMoveSender, type Move } from './useMoveSender.ts';
import type { SaveAction } from './saveWords.ts';
import { answerSave, newDraft, useSaveAnswer } from './answerSave.ts';
import styles from './DeskPlaces.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';

/** A group being made (group '') or changed: its name and places as typed and chosen here, and the group as it was shown when the editing began (null for a new one): what Save names (decision 19). */
export interface GroupEdit {
  group: string;
  name: string;
  places: string[];
  base: ShownGroup | null;
  /** The draft's token (answerSave.ts): kept across its edits, new for each editing begun. */
  id: string;
}

/**
 * A name being typed for a place. It is kept by the page, by the place's id, outside every list's remount (review
 * 1, M3): another screen's reorder ends a drag and draws the list again, and the text typed stays. was is the name
 * shown when the field opened; order, its list's order then, so the field can say the list changed.
 */
export interface RenameDraft {
  value: string;
  was: string;
  order: string | null;
  /** The draft's token (answerSave.ts). */
  id: string;
}

/** Other names being typed for a place (FX1's also), kept by the page as a name is; was: the list shown when the field opened. */
export interface AlsoDraft {
  value: string;
  was: string[];
  /** The draft's token (answerSave.ts). */
  id: string;
}

export interface TreeContext {
  site: Site;
  tree: Tree;
  timed: readonly TimedLook[];
  chosen: string | null;
  choose: (row: Row) => void;
  open: ReadonlySet<string>;
  toggle: (key: string) => void;
  editing: GroupEdit | null;
  setEditing: (e: GroupEdit | null) => void;
  /** A group deleted from this page: should an Undo bring it back, its row is brought into view (FX5c, WR11). */
  deletedHere: (id: string) => void;
  /** A zone's mark, its color and shape as the Places view draws it, by zone place id (FX3c, WS4 and WS46). */
  mark: (id: string) => { color: string; shape: Shape } | null;
  /** Names being typed, by place id (they outlive a row's remount), and setting one (null: none). */
  renames: ReadonlyMap<string, RenameDraft>;
  setRename: (id: string, draft: RenameDraft | null) => void;
  /** The place whose name field has the keyboard, so a remounted field takes it back. */
  focus: { current: string | null };
  /** Other names being typed, by place id, kept as names are. */
  others: ReadonlyMap<string, AlsoDraft>;
  setOther: (id: string, draft: AlsoDraft | null) => void;
  /**
   * A save of a draft completed (FX5c review 2, B4): the draft goes if it is still the revision sent (true); typed on
   * since, it stays, on what was saved (its was, or its base, is the saved value), and the form keeps Save.
   */
  finishRename: (id: string, sent: RenameDraft, saved: string) => boolean;
  finishOther: (id: string, sent: AlsoDraft, saved: string[]) => boolean;
  finishEdit: (sent: GroupEdit, group: string | null, saved: ShownGroup) => boolean;
  /** This visit of the page: the token of a press with no draft (answerSave.ts). */
  visit: string;
  /**
   * Why a reorder can't be pressed now, or null (WP18c): another screen wrote an order this page shows, and the
   * site document the tree is drawn from has not been read again yet, so what is shown is not what the server holds.
   */
  fenced: string | null;
  /** Raised when a tree read again after another hand's write is drawn: every list remounts on it, ending what was under way. */
  epoch: number;
  /** The tree's focus recovery (useTreeFocus): run by each list's rows as they mount (review 2, R2-S1). */
  restoreFocus: () => void;
}

/** The grip: a press on it drags the row along its list, and a drop sends place.move; a line shows only where it can land. */
function Grip({ row, list, order, send, disabled, onLanding }: { row: Row; list: readonly string[]; order: string[]; send: ReturnType<typeof useMoveSender>; disabled: string | null; onLanding: (l: Landing | null) => void }) {
  const { claim, touched, guard, report } = useGated({ disabled });
  const at = useRef<HTMLSpanElement>(null);
  const setting = useSetting<Move | null>(null, { things: [], release: true, send: (v, phase) => send(v, phase) });
  // The landing line, reported in the render (kit/committed.ts): an inert grip draws none.
  const land = report('landing', onLanding);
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
  const drag = usePointerDrag<number | null>({
    claim,
    touched,
    settings: [setting],
    view: (v) => land(typeof v === 'number' && row.list ? { list: row.list, slot: v } : null),
    ended: () => land(null),
    act: (a, p) => {
      const slot = slotAt(p.y);
      const lands = slot === null ? null : dropAt(list, row.id, slot);
      if (a === 'tap') return { effects: [{ do: 'view', view: null }] };
      const move = lands ? { before: lands.before, expect: order } : null;
      if (a === 'end') return { effects: [{ do: 'view', view: null }, ...(move ? [{ do: 'give' as const, value: move, end: true }] : [])] };
      return { effects: [{ do: 'view', view: lands ? slot : null }, { do: 'give', value: move, end: false }] };
    },
  });
  return (
    <Guarded guard={guard}>
      <span
        ref={(node) => {
          at.current = node;
          drag.ref(node);
        }}
        className={cx(styles.grip, disabled && styles.gripOff)}
        data-drag
        data-grip={row.id}
        aria-hidden="true"
        onPointerDown={drag.onPointerDown}
      />
    </Guarded>
  );
}

/** The line under a row: what went wrong, in the red line's color. */
function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p className={cx(text.m, styles.error)} role="alert">
      <Icon name="alert" size={18} />
      {error}
    </p>
  ) : null;
}

/** A row's own part: under its subject (the place it names), so everything it sends names that place. */
function RowBody({ row, ctx, depth, setLanding, list }: { row: Row; ctx: TreeContext; depth: number; setLanding: (l: Landing | null) => void; list: readonly string[] }) {
  const { id } = useSubjectOf(['place'], 'RowBody');
  const lights = useLights();
  const off = lights.live ? null : lights.reason;
  // Its saves' answer, kept by the place (answerSave.ts): a row remounted (another hand's write) reads it again.
  const renaming0 = ctx.renames.get(id) ?? null;
  const other0 = ctx.others.get(id) ?? null;
  const answer = useSaveAnswer(`place:${id}`, [renaming0?.id, other0?.id, ctx.visit]);
  const error = answer.words;
  const busy = answer.busy !== null;
  const setError = (_: null) => answer.clear();
  const [asking, setAsking] = useState(false);
  const send = useMoveSender(`place:${id}`, ctx.visit);
  const setting = useSetting<Move | null>(null, { things: [], send: (v, phase) => send(v, phase) });
  const { tree, site, editing } = ctx;
  // Its kind's order as this screen shows it now: what a move names (decision 19).
  const order = siblingsOf(site, id) ?? [];
  const renaming = ctx.renames.get(id) ?? null;
  const setRenaming = (d: RenameDraft | null) => ctx.setRename(id, d);
  const field = useRef<HTMLInputElement>(null);
  // A field remounted under the keyboard (another screen's reorder) takes the keyboard back, its text kept.
  useEffect(() => {
    if (renaming && ctx.focus.current === id) field.current?.focus();
  }, []);
  const strip = row.kind === 'strip';
  // What the press was doing, for the words if it is not done (FX5c, WR7).
  // What is known of it (review 1, M4): checking keeps it busy.
  const answered = (action: SaveAction, sent: Sent, token: string, done?: () => void) => answerSave(`place:${id}`, action, sent, token, done && (() => done()));
  const run = (a: Action) => {
    setError(null);
    if (a === 'also') ctx.setOther(id, { value: row.also.join(', '), was: [...row.also], id: newDraft() });
    else if (a === 'rename') setRenaming({ value: row.name, was: row.name, order: row.list ? JSON.stringify(tree.lists[row.list] ?? []) : null, id: newDraft() });
    else if (a === 'up' || a === 'down') {
      const to = moveTo(tree, row, a);
      if (to) setting.complete({ before: to.before, expect: order });
    } else if (a === 'config-name') answered('rename.config', act('place.rename', { place: id, name: '', expect: row.name }), ctx.visit);
    else if (a === 'delete') setAsking(true);
    else if (a === 'change') {
      const g = shownGroup(site, id);
      if (g) ctx.setEditing({ group: id, name: g.name, places: [...g.places], base: g, id: newDraft() });
    } else if (a === 'new-group') ctx.setEditing({ group: '', name: '', places: [id], base: null, id: newDraft() });
    else if (a.startsWith('add:')) {
      // The group as its menu item shows it now: "Add to {group}" names it whole.
      const g = shownGroup(site, a.slice(4));
      if (g) answered('group.join', act('place.group', { place: a.slice(4), name: g.name, places: [...g.places.filter((p) => p !== id), id], expect: g }), ctx.visit);
    }
  };
  const menu = menuOf(row, tree, REORDER, ctx.fenced);
  const inGroup = editing?.places.includes(id) ?? false;
  // While a group is made, a row that cannot be added says why in its second line (FX3c, WS45).
  const joinWhy = editing ? (row.id === editing.group ? 'Being changed above' : joinReason(site, row, editing.places)) : null;
  const canJoin = (row.kind === 'zone' || row.kind === 'place') && !joinWhy;
  const problem = renaming ? nameProblem(site, id, renaming.value, strip) : null;
  // Renamed on another screen while the field is open: the field stays and says so, and Save, pressed with that
  // shown, names the name shown now. Reordered on another screen: the text typed stays, and the field says so.
  // While this draft's own save is in flight, the name it brings is not another screen's (FX5c review 2, B4).
  const elsewhere = renaming && !busy && renaming.was !== row.name && row.name !== renaming.value.trim() ? `Renamed to ${row.name} on another screen. Save gives it your name instead.` : null;
  const reordered = renaming && renaming.order !== null && row.list && renaming.order !== JSON.stringify(tree.lists[row.list] ?? []) ? 'The order of this list changed on another screen. What you typed is kept.' : null;
  const save = () => {
    if (!renaming || problem) return;
    const sent = renaming;
    const name = renaming.value.trim();
    answered('rename', act('place.rename', { place: id, name, expect: row.name }), sent.id, () => {
      if (ctx.finishRename(id, sent, name)) ctx.focus.current = null;
    });
  };
  // Other names (FX1's also): typed separated by commas, held to the server's rules before Save, naming the list
  // shown at the press; changed on another screen while open, the field says so and keeps what was typed.
  const other = ctx.others.get(id) ?? null;
  const others = other ? alsoOf(other.value) : [];
  const otherProblem = other ? alsoProblem(site, others) : null;
  const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((n, i) => n === b[i]);
  const otherElsewhere = other && !sameList(other.was, row.also) ? `Changed on another screen: now ${row.also.length ? row.also.join(', ') : 'none'}. Save gives it yours instead.` : null;
  const saveOthers = () => {
    if (!other || otherProblem) return;
    const sent = other;
    answered('also', act('place.also', { place: id, also: others, expect: row.also }), sent.id, () => ctx.finishOther(id, sent, others));
  };
  const chosen = ctx.chosen === row.key;
  const zoneMark = row.kind === 'zone' ? ctx.mark(row.id) : null;
  const opens = row.children.length > 0;
  const isOpen = ctx.open.has(row.key);
  return (
    <>
      <div className={cx(styles.line, chosen && styles.chosen, editing && inGroup && styles.inGroup)} style={vars({ '--depth': depth })}>
        {REORDER && row.list && !editing ? <Grip row={row} list={list} order={order} send={send} disabled={off ?? ctx.fenced} onLanding={setLanding} /> : <span className={styles.noGrip} />}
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
            <Button tone={inGroup ? 'gray' : 'quiet'} size="sm" icon={inGroup ? 'check' : 'plus'} label={inGroup ? `Take ${row.name} out of the group` : `Add ${row.name} to the group`} disabled={off}
              onPress={() => ctx.setEditing({ ...editing, places: inGroup ? editing.places.filter((p) => p !== id) : [...editing.places, id] })}>
              {inGroup ? 'In the group' : 'Add'}
            </Button>
          ) : !editing && menu.items.length > 0 ? (
            <Menu label={`What to do with ${row.name}`} {...(menu.title ? { title: menu.title } : {})} actions={menu.items} onAction={(a) => run(a as Action)} disabled={off} />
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
        <form className={styles.rename} style={vars({ '--depth': depth })} data-also-editor={id} onSubmit={(e) => { e.preventDefault(); saveOthers(); }}>
          <TextField label={`Other names for ${row.name}, separated by commas`} value={other.value} onChange={(value) => ctx.setOther(id, { ...other, value })} error={otherProblem} disabled={off} />
          <ButtonRow>
            <Button tone="gray" size="sm" submit disabled={otherProblem ?? off} reasonElsewhere={!!otherProblem} busy={busy}>Save</Button>
            <Button tone="quiet" size="sm" onPress={() => { ctx.setOther(id, null); setError(null); }}>Cancel</Button>
          </ButtonRow>
          <p className={cx(text.m, styles.says)} data-also-says>{otherElsewhere ?? PLACES.alsoSays}</p>
        </form>
      )}
      {renaming && (
        <form className={styles.rename} style={vars({ '--depth': depth })} data-rename={id} onSubmit={(e) => { e.preventDefault(); save(); }}
          onFocus={() => (ctx.focus.current = id)}
          onBlur={(e) => {
            // The keyboard moved elsewhere (not the field going away with its row's remount, which has no next target).
            if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget) && ctx.focus.current === id) ctx.focus.current = null;
          }}>
          <TextField label={`New name for ${row.name}`} value={renaming.value} onChange={(value) => setRenaming({ ...renaming, value })} error={problem} disabled={off} inputRef={field} />
          <ButtonRow>
            <Button tone="gray" size="sm" submit disabled={problem ?? off} reasonElsewhere={!!problem} busy={busy}>Save</Button>
            <Button tone="quiet" size="sm" onPress={() => { ctx.focus.current = null; setRenaming(null); setError(null); }}>Cancel</Button>
          </ButtonRow>
          <p className={cx(text.m, styles.says)} data-rename-says>{elsewhere ?? reordered ?? PLACES.renameSays}</p>
        </form>
      )}
      {asking && (
        <div className={styles.ask} role="group" aria-label={`Delete ${row.name}`} style={vars({ '--depth': depth })}>
          <p className={cx(text.b)}>{deleteQuestion({ id, name: row.name }, ctx.timed)}</p>
          <ButtonRow>
            <Button tone="warn" size="sm" disabled={off} busy={busy} onPress={() => answered('group.delete', act('place.ungroup', { place: id, expect: shownGroup(site, id) ?? { name: row.name, places: [] } }), ctx.visit, () => { setAsking(false); ctx.deletedHere(id); })}>Delete group</Button>
            <Button tone="quiet" size="sm" onPress={() => setAsking(false)}>Cancel</Button>
          </ButtonRow>
        </div>
      )}
      <ErrorLine error={error} />
    </>
  );
}

/** Where a dragged row would land: before the row at slot of its list (slot = its length: last). */
export interface Landing {
  list: string;
  slot: number;
}

/**
 * A list of rows, and the line where a dragged row would land. The lists its rows move in are written whole
 * (decision 31's addendum, item 3; decision 34): another hand's write of their order, as the server lists it, ends
 * what is under way here and draws the lists again from the server, and nothing is sent by ending.
 */
export function RowList({ rows, ctx, depth, label, children }: { rows: readonly Row[]; ctx: TreeContext; depth: number; label?: string; children?: (row: Row) => ReactNode }) {
  const lists = [...new Set(rows.map((r) => r.list).filter((l): l is string => !!l))];
  // What these lists are as the server's writes name them (a places list is no look's: its things are given).
  const things = [...new Set(lists.flatMap((l) => listThings(ctx.site, l, ctx.tree.lists[l] ?? [])))];
  // The rows keyed by the epoch too (WP18c): a tree read again after another hand's write remounts every list as it
  // commits. Inside WholeList, so its own focus memory (K2b, item 6) outlives that remount (review 1, M4); the tree's
  // keeper (useTreeFocus) puts the keyboard back on the control it was on.
  return (
    <WholeList setting="places" things={things}>
      <Rows key={ctx.epoch} rows={rows} ctx={ctx} depth={depth} {...(label ? { label } : {})}>
        {children}
      </Rows>
    </WholeList>
  );
}

/** A list's rows, inside its WholeList's keyed element: the landing line is theirs, so a remount clears it with them. */
function Rows({ rows, ctx, depth, label, children }: { rows: readonly Row[]; ctx: TreeContext; depth: number; label?: string; children?: ((row: Row) => ReactNode) | undefined }) {
  const [landing, setLanding] = useState<Landing | null>(null);
  // Mounted anew (a remount of its list): the keyboard back on the control it was on, before WholeList's keeper looks.
  const restore = ctx.restoreFocus;
  useLayoutEffect(() => {
    restore();
  }, [restore]);
  // An inert grip reports nothing, its ending included: the line goes with the link (a press ends with it, press.ts).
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
                <Subject kind="place" id={row.id}>
                  <RowBody row={row} ctx={ctx} depth={depth} setLanding={setLanding} list={list} />
                </Subject>
                {children?.(row)}
                {row.children.length > 0 && ctx.open.has(row.key) && <RowList rows={row.children} ctx={ctx} depth={depth + 1} />}
              </li>
            );
          })}
        </ul>
  );
}

/** What can take the keyboard, in the order Tab reaches it. */
const FOCUSABLE = 'button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])';
/** What a control is found again by: the row or the group editor it is in. */
const HOLDER = '[data-row], [data-group-editor]';

/** Where the keyboard was in the tree: its row's or editor's selector, its place among that one's controls, a caret. */
interface FocusSpot {
  holder: string | null;
  at: number;
  caret: [number, number] | null;
}

function spotOf(tree: HTMLElement, el: HTMLElement): FocusSpot {
  const holder = el.closest<HTMLElement>(HOLDER);
  const within = holder && tree.contains(holder) ? holder : tree;
  const sel = holder && within === holder ? (holder.dataset.row !== undefined ? `[data-row="${CSS.escape(holder.dataset.row)}"]` : `[data-group-editor="${CSS.escape(holder.dataset.groupEditor ?? '')}"]`) : null;
  const caret = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? ([el.selectionStart ?? 0, el.selectionEnd ?? 0] as [number, number]) : null;
  return { holder: sel, at: [...within.querySelectorAll<HTMLElement>(FOCUSABLE)].indexOf(el), caret };
}

/** Whether the keyboard is nowhere (its control removed). */
function lostNow(): boolean {
  const active = document.activeElement;
  return !active || active === document.body || !document.contains(active);
}

/** The control a spot names in the tree now, or null when it is gone. */
function exact(el: HTMLElement, was: FocusSpot): HTMLElement | null {
  const holder = was.holder ? el.querySelector<HTMLElement>(was.holder) : el;
  return holder ? ([...holder.querySelectorAll<HTMLElement>(FOCUSABLE)][was.at] ?? null) : null;
}

/** The keyboard on a control, its caret as it stood. */
function give(to: HTMLElement, was: FocusSpot): void {
  to.focus();
  if (was.caret && (to instanceof HTMLInputElement || to instanceof HTMLTextAreaElement)) to.setSelectionRange(...was.caret);
}

/**
 * useTreeFocus keeps the keyboard in the place tree across a remount of its lists (WP18c review 1, M4): the epoch's,
 * and WholeList's on another hand's write. It is the tree's one recovery owner (review 2, R2-S1): its memory is the
 * tree's, outside every key those replace, and it gives back the restore that the lists' rows run as they mount
 * (Rows), inside the new keyed element, in the commit that removed the control: before WholeList's own keeper (an
 * outer component's layout effect) looks, so that keeper finds the keyboard in place and moves nothing, and focus
 * goes once, to the same control of the same row or group editor, its caret as it stood when focus left. Only when
 * that control is gone does a fallback act, once the commit is done: where WholeList's keeper put it, else its row's
 * first control, else the tree's first. Focus that left the tree, or a control still there, is never taken. drawn:
 * the tree is on the page (it is not while the site document is first read).
 */
export function useTreeFocus(tree: RefObject<HTMLElement | null>, drawn: boolean): () => void {
  const spot = useRef<FocusSpot | null>(null);
  // The control removed under the keyboard, waiting to be given it back; null when there is none.
  const lostAt = useRef<FocusSpot | null>(null);
  // The rows' restore, as they mount: the exact control, if it is there and the keyboard is nowhere.
  const restore = useCallback(() => {
    const el = tree.current;
    const was = lostAt.current;
    if (!el || !was || !lostNow()) return;
    const to = exact(el, was);
    if (!to) return;
    lostAt.current = null;
    give(to, was);
  }, [tree]);
  useLayoutEffect(() => {
    const el = tree.current;
    if (!el) return;
    const on = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement) spot.current = spotOf(el, e.target);
    };
    const off = (e: FocusEvent) => {
      const next = e.relatedTarget;
      // The caret as focus leaves (it moved since focus came: typing, an arrow).
      const t = e.target;
      const was = spot.current && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) ? { ...spot.current, caret: [t.selectionStart ?? 0, t.selectionEnd ?? 0] as [number, number] } : spot.current;
      if (next instanceof Node) {
        if (!el.contains(next)) spot.current = null;
        return;
      }
      // Nowhere next: a click on the page (it left the tree), or the control removed under it (a remount). The rows
      // that mount in the same commit give it back (restore); what is left is decided once the commit is done.
      lostAt.current = was;
      const from = e.target;
      queueMicrotask(() => {
        const left = lostAt.current;
        lostAt.current = null;
        if (!left) return; // given back as the rows mounted
        if (!(from instanceof Node) || from.isConnected || !el.isConnected) {
          if (from instanceof Node && from.isConnected && document.activeElement !== from) spot.current = null;
          return;
        }
        const lost = lostNow();
        const active = document.activeElement;
        if (!lost && !el.contains(active)) return; // somewhere else now: not the tree's to take
        const there = exact(el, left);
        if (there) {
          if (there !== active) give(there, left);
          return;
        }
        // The control is gone: WholeList's keeper's choice stands; with none, the row's first, else the tree's.
        if (!lost) return;
        const holder = left.holder ? el.querySelector<HTMLElement>(left.holder) : null;
        const to = holder?.querySelector<HTMLElement>(FOCUSABLE) ?? el.querySelector<HTMLElement>(FOCUSABLE);
        to?.focus();
      });
    };
    el.addEventListener('focusin', on);
    el.addEventListener('focusout', off);
    return () => {
      el.removeEventListener('focusin', on);
      el.removeEventListener('focusout', off);
    };
  }, [tree, drawn]);
  return restore;
}
