// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Places at a desk (slice W6a; d-places): what each part of the house is
// called, their order, and the owner's groups. The tree at the left
// (PlaceTree.tsx, its rules in places.ts) beside the house from the front
// and from the back, each strip in its zone's color. Clicking a row
// chooses it: its strips are marked on both houses. Clicking a strip on a
// house chooses its place in the tree, opens its zone and scrolls to it;
// while a group is being made it adds or takes out that place instead.
//
// A group is made with "New group" (one at a time): its row becomes an
// editor with its name, its places as chips that each take one out, Save
// group and Cancel. Save group is disabled with the reason under it.
//
// What the config decides is said in one line at the tree's foot: there
// is no control for which strips make a place, or its zone, enabled or
// disabled. Nothing here changes the lights: every command changes the
// places overlay, shows at once on every screen, and is one step for Undo.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { act } from '../api/client.ts';
import type { Site } from '../api/types.gen.ts';
import { useTopic, useWorkshopTopic } from '../api/useTopic.ts';
import { useCommitted } from '../kit/committed.ts';
import { foreign, storeAttribution } from '../kit/members.ts';
import { HouseStage, type StageAPI } from '../app/HouseStage.tsx';
import type { ScreenPoint } from '../house/house.ts';
import type { Vec } from '../house/camera.ts';
import { useLights } from '../app/LightsGate.tsx';
import { Shape } from '../app/Shape.tsx';
import { useSiteLoad } from '../app/useSite.ts';
import { Button, ButtonRow } from '../kit/Button.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { Subject, useSubjectOf } from '../kit/subject.ts';
import { TextField } from '../kit/TextField.tsx';
import type { Ink } from '../house/frame.ts';
import { cssColor } from '../styles/color.ts';
import { FENCE_FAILED, FENCED, fenceAt, footLines, noticeIn, type Fence, groupFigure, treeThings, groupProblem, nameOf, newGroupWhere, PLACES, sameGroup, shownGroup, treeOf, union, type Row, type ShownGroup, type Tree, markOfPlace, zoneMarksOf, type ZoneMarkOf } from './places.ts';
import { PageHeader } from './PageHeader.tsx';
import { Choose, RowList, rowNamed, THEIRS_UNSURE, useTreeFocus, type GroupEdit, type GroupValue, type RenameValue, type TreeContext } from './PlaceTree.tsx';
import { newDraft } from './answerSave.ts';
import { FormFocus } from './FormFocus.tsx';
import { buttonNamed } from './formFocus.ts';
import { begin, keepMine, list, remake, see, send as sendDraft, typed, useTheirs } from './draft.ts';
import { answerDraft, useDraftBook, useDrafts, type Apply, type DraftBook } from './draftSave.ts';
import { saveWords, type SaveAction } from './saveWords.ts';
import { viewColors, ZoneMark } from './views/parts.tsx';
import { zoneColors as viewZoneColors, zonesOf, type Shape as MarkShape } from './views/places.ts';
import { SideList } from './WorkshopPage.tsx';
import styles from './DeskPlaces.module.css';
import desk from './Desk.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';

type RGB = readonly [number, number, number];

/**
 * inksFor draws each strip in its zone's ink as the Places view draws it (FX3c, WS4: the view's zoneColors over its
 * zones, and its --v-z colors; never a controller's), stepped down when something is chosen and the strip is not in it.
 */
function inksFor(site: Site, colors: readonly RGB[], shown: readonly (readonly [number, number])[] | null): (Ink | null)[] {
  const byStrip = viewZoneColors(site, zonesOf(site));
  const inShown = (first: number, last: number) => !shown || shown.some(([a, b]) => first <= b && last >= a);
  return (site.strips ?? []).map((s, k) => {
    const rgb = byStrip[k] ? colors[byStrip[k]! - 1] : undefined;
    return rgb ? { rgb, dim: !inShown(s.first, s.last) } : null;
  });
}

/** spansOf is a row's lights: a place's or a group's spans, a strip's first to last. */
function spansOf(site: Site, id: string): [number, number][] {
  const p = site.places?.find((x) => x.id === id) ?? site.groups?.find((x) => x.id === id);
  if (p) return (p.spans ?? []).map(([a, b]) => [a, b]);
  const s = site.strips?.find((x) => x.place === id);
  return s ? [[s.first, s.last]] : [];
}

/** middleOf is the light a place's name is written at: the middle of its longest run of lights. */
function middleOf(spans: readonly (readonly [number, number])[]): number | null {
  let best: readonly [number, number] | null = null;
  for (const sp of spans) if (!best || sp[1] - sp[0] > best[1] - best[0]) best = sp;
  return best ? Math.round((best[0] + best[1]) / 2) : null;
}

/**
 * Names on the house (S1, d-places): the chosen place's name once, or each place of the group being made, written
 * at the middle of its longest run of lights, placed by the renderer's projection on every camera move. A name
 * whose light is behind the picture's edge, or has no known position, is not written on that side.
 */
function Names({ site, ids, project, position, mark }: { site: Site; ids: readonly string[]; project: (points: readonly Vec[]) => ScreenPoint[]; position: ((pixel: number) => Vec | null) | null; mark: (id: string) => { color: string; shape: MarkShape } | null }) {
  if (!position) return null;
  const at = ids.map((id) => {
    const m = middleOf(spansOf(site, id));
    return { id, v: m === null ? null : position(m) };
  }).filter((x): x is { id: string; v: Vec } => x.v !== null);
  const seen = project(at.map((x) => x.v));
  return (
    <>
      {at.map((x, i) => {
        const p = seen[i];
        if (!p?.visible) return null;
        return <NameOn key={x.id} id={x.id} name={nameOf(site, x.id)} x={p.x} y={p.y} mark={mark(x.id)} />;
      })}
    </>
  );
}

/**
 * One name on the house, kept inside its picture (review 2, R2-S1): centered over its light where it fits, else
 * moved along until its whole pill is inside, read again at every placement (each camera move draws it again).
 */
function NameOn({ id, name, x, y, mark }: { id: string; name: string; x: number; y: number; mark: { color: string; shape: MarkShape } | null }) {
  const el = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const label = el.current;
    const box = label?.parentElement;
    if (!label || !box) return;
    const room = box.clientWidth;
    const w = label.offsetWidth;
    const left = x - w / 2;
    const shift = left < 4 ? 4 - left : left + w > room - 4 ? room - 4 - (left + w) : 0;
    label.style.setProperty('--shift', `${Math.round(shift)}px`);
  });
  return (
    <span ref={el} className={cx(text.m, styles.nameOn)} style={vars({ '--x': `${x}px`, '--y': `${y}px` })} data-name-on={id}>
      {mark ? <ZoneMark {...mark} /> : <span className={styles.nameDot} aria-hidden="true" />}
      {name}
    </span>
  );
}

/**
 * The group being made or changed: its name, its places as chips, Save group and Cancel, under its own subject. Its
 * draft is the one unit's (draft.ts): what it says, and whether it may send, are the unit's; this draws them. Its
 * group deleted on another screen (in a list past its own write): it says so, keeps what was typed and chosen, and
 * offers to make it again or to leave (review 2, R2-M2). A new group whose save is not known: only Close.
 */
function GroupEditor({ site, edit, edits, onSaved, atNow }: { site: Site; edit: GroupEdit; edits: DraftBook<GroupValue, ShownGroup>; /** The group saved, by id, its editing ended: the page brings its row into view (FX5c, WR11). */ onSaved: (id: string) => void; atNow: () => number }) {
  const { id } = useSubjectOf(['group'], 'GroupEditor');
  const lights = useLights();
  const off = lights.live ? null : lights.reason;
  // An event on its draft (from a press, never the render): the draft's book applies it if the draft is still this one.
  const apply: Apply<GroupValue, ShownGroup> = (fn) => edits.apply('group', edit.token)(fn);
  const v = see(edit);
  const action: SaveAction = edit.makes ? 'group.make' : 'group.change';
  const words = edit.checking ? saveWords(action, { kind: 'checking' }) : edit.outcome ? saveWords(action, edit.outcome) : null;
  const problem = groupProblem(site, edit.makes ? '' : (edit.thing ?? ''), edit.value.name, edit.value.places);
  // The one place it sends (draft.ts, rule 4): Save group, Make it again, Enter in the name, the form's own submit.
  const save = (again = false) => {
    const d = again ? remake(edit) : edit;
    if (problem && !again) return;
    const s = sendDraft(d);
    if (!s.send) return;
    apply(() => s.draft);
    const name = d.value.name.trim();
    const places = d.value.places;
    // The group it names is its subject's (':new' for one being made): the dock opens the subject from its draft.
    answerDraft(act('place.group', id === ':new' ? { name, places } : { place: id, name, places, expect: s.draft.base ?? { name: '', places: [] } }), {
      apply, kind: 'group', at: (r) => r.wrote?.gen ?? 0, atNow,
      wrote: (r) => (r.wrote?.group ? { name: r.wrote.group.name, places: [...(r.wrote.group.places ?? [])] } : null),
      showing: () => edits.showing(s.draft.token),
      ended: (thing) => onSaved(thing),
    });
  };
  const theirs = edit.theirs;
  return (
    <form className={styles.editor} aria-label={v.says === 'gone' ? 'A deleted group, kept here' : edit.thing ? `Change ${nameOf(site, edit.thing)}` : 'A new group'} onSubmit={(e) => { e.preventDefault(); save(); }} data-group-editor={id} data-says={v.says ?? ''} data-own-at={edit.ownAt ?? ''}>
      <div className={styles.editorName}>
        {/* Its name beside its field (the field-label style), so the docked editor keeps its height down (S2). */}
        <span className={cx(text.m, styles.editorField)} aria-hidden="true">Name</span>
        <TextField label="Name" value={edit.value.name} onChange={(name) => apply((d) => typed(d, { ...d.value, name }))} disabled={off} />
      </div>
      <div className={styles.editorPlaces}>
        <span className={cx(text.m, styles.editorLabel)}>
          Its places · <span className={text.num}>{groupFigure(site, edit.value.places)}</span>
        </span>
        <ul className={styles.chips} aria-label="Its places">
          {edit.value.places.map((p) => (
            <li key={p} className={cx(text.m, styles.chip)}>
              {nameOf(site, p)}
              <IconButton icon="x" label={`Take ${nameOf(site, p)} out`} disabled={off} onPress={() => apply((d) => typed(d, { ...d.value, places: d.value.places.filter((x) => x !== p) }))} />
            </li>
          ))}
        </ul>
      </div>
      {v.says === 'gone' && (
        <div className={cx(text.m, styles.conflict)} role="status" data-group-gone>
          <p>The group was deleted on another screen while you were changing it. What you typed and chose is still here: make it again, or cancel.</p>
        </div>
      )}
      {v.says === 'waiting' && (
        <p className={cx(text.m, styles.waiting)} role="status" data-group-waiting>
          Saved. The groups show it once Glowstack has it; what you typed since is still here.
        </p>
      )}
      {v.says === 'theirs' && (
        <div className={cx(text.m, styles.conflict)} role="status" data-group-conflict>
          <p>
            {edit.base === null || !theirs ? THEIRS_UNSURE : `Changed on another screen while you were changing it: now ${theirs.name}, ${theirs.places.map((p) => nameOf(site, p)).join(', ')}.`}
          </p>
          <Choose onTheirs={() => apply((d) => (d.theirs ? useTheirs(d, { name: d.theirs.name, places: [...d.theirs.places] }) : d))} onMine={() => apply(keepMine)} />
        </div>
      )}
      {v.closeOnly ? (
        <>
          <p className={cx(text.m, styles.error)} role="alert">
            {words}
          </p>
          <ButtonRow className={styles.editorButtons}>
            <Button tone="quiet" size="sm" onPress={() => edits.put('group', null)}>Close</Button>
          </ButtonRow>
        </>
      ) : (
        <ButtonRow className={styles.editorButtons}>
          {v.says === 'gone' ? (
            <Button tone="gray" size="sm" disabled={problem ?? off} busy={v.busy} error={words} onPress={() => save(true)}>Make it again</Button>
          ) : (
            <Button tone="gray" size="sm" submit disabled={problem ?? off ?? (v.says === 'theirs' ? 'Choose which to keep first' : null)} busy={v.busy} error={words}>Save group</Button>
          )}
          <Button tone="quiet" size="sm" onPress={() => edits.put('group', null)}>Cancel</Button>
        </ButtonRow>
      )}
      <p className={cx(text.m, styles.says)}>{PLACES.editorSays}</p>
    </form>
  );
}

/** columnOf is the row a strip on the house chooses: the column it is in under its zone. */
function columnOf(tree: Tree, site: Site, strip: number): Row | null {
  const s = site.strips?.[strip];
  if (!s) return null;
  for (const z of tree.zones) {
    for (const r of z.children) {
      if (!r.column) continue;
      const p = site.places?.find((x) => x.id === r.id);
      if ((p && (p.strips ?? []).includes(strip)) || r.id === s.place) return r;
    }
  }
  return null;
}

/**
 * Unread says the places are being read again, or could not be (review 1, M3), with a way to ask again that replaces
 * the request, failed or never answered. first: the page has no document at all yet.
 */
function Unread({ failed, retry, first = false }: { failed: string | null; retry: () => void; first?: boolean }) {
  return (
    <div className={cx(text.m, styles.unread)} role="status" data-site-load={failed ? 'failed' : 'loading'}>
      <p>{failed ? `The places could not be read${first ? '' : ' again'}. ${failed}` : 'The order changed on another screen. Reading the places again…'}</p>
      <Button tone="quiet" size="sm" onPress={retry}>
        Read them again
      </Button>
    </div>
  );
}

export default function DeskPlaces({ title }: { title: string }) {
  // The site document and its request's fate (review 1, M3): a failure is said, with Retry, while the fence holds.
  const load = useSiteLoad();
  const { site } = load;
  const schedule = useWorkshopTopic('schedule');
  const tree = useMemo(() => (site ? treeOf(site) : null), [site]);
  // The Places view's zone inks (FX3c, WS4): its tokens, read as the renderer takes them.
  const colors = useMemo(() => viewColors().zones, []);
  const marks = useMemo(() => (site ? zoneMarksOf(site) : new Map<string, ZoneMarkOf>()), [site]);
  const [chosen, setChosen] = useState<{ key: string; id: string } | null>(null);
  const [open, setOpen] = useState<Set<string> | null>(null);
  // The page's drafts (draft.ts), each kept in its book for this visit, outside every list's remount (review 1, M3):
  // the group being made or changed, names being typed, other names being typed, by place.
  // Each book lives as the page does (useDraftBook, review 4, M1): left, its drafts end, and a save still on the way
  // changes nothing on a later visit.
  const edits = useDraftBook<GroupValue, ShownGroup>();
  const editing = useDrafts(edits).get('group') ?? null;
  useEffect(() => edits.show(editing?.token ?? null), [edits, editing?.token]);
  const renameBook = useDraftBook<RenameValue, string>();
  const renames = useDrafts(renameBook);
  const otherBook = useDraftBook<string, string[]>();
  const others = useDrafts(otherBook);
  // This visit of the page: what a press with no draft said is said only on it (answerSave.ts; review 2, S1).
  const [visit] = useState(newDraft);
  const renameFocus = useRef<string | null>(null);
  // Where the page's list is now, for a save found done with no answer (the screen is current then).
  const serverGen = useCommitted(useTopic('server')?.gen ?? 0);
  // What each list drawn shows of a draft's thing, told to the draft (draft.ts): it compares only once the list is
  // past its own write (rule 3), and says another screen's version, or its thing gone, only then.
  useEffect(() => {
    if (!site || !tree) return;
    const rows = new Map<string, Row>();
    const walk = (rs: readonly Row[]) => rs.forEach((r) => (rows.set(r.id, r), walk(r.children)));
    walk([...(tree.everything ? [tree.everything] : []), ...tree.groups, ...tree.zones, ...tree.across]);
    const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((n, i) => n === b[i]);
    for (const [id, d] of renameBook.all()) renameBook.apply(id, d.token)((x) => list(x, site.gen, rows.get(id)?.name ?? null, (a, b) => a === b));
    for (const [id, d] of otherBook.all()) otherBook.apply(id, d.token)((x) => list(x, site.gen, rows.has(id) ? [...rows.get(id)!.also] : null, sameList));
    const e = edits.get('group');
    if (e?.thing) edits.apply('group', e.token)((x) => list(x, site.gen, x.thing ? shownGroup(site, x.thing) : null, (a, b) => sameGroup(a, b)));
  }, [site, tree, renames, others, editing, renameBook, otherBook, edits]);
  // The fence (WP18c): another screen's write of an order shown here, noticed at the site document's generation then;
  // until a document read after it is drawn a reorder waits, and when it is drawn every list remounts on it.
  const shownGen = useCommitted(site?.gen ?? 0);
  const things = useCommitted(site && tree ? treeThings(site, tree) : []);
  const [fence, setFence] = useState<Fence>({ noticed: null, epoch: 0 });
  useEffect(
    () =>
      storeAttribution.onTouched((touched, gap) => {
        if (foreign(touched, gap, things(), storeAttribution.me())) setFence((f) => noticeIn(f, shownGen()));
      }),
    [things, shownGen],
  );
  // In the render that lets a notice go (a newer document drawn, or nothing to wait for), every list remounts (the
  // epoch) and the fence lifts together, so no render shows the new tree with live grips under the old lists.
  const at = fenceAt(fence, site?.gen ?? 0, load.gen ?? site?.gen ?? 0);
  const fenced = !!site && at.fenced;
  if (at.fence !== fence) setFence(at.fence);
  const { epoch } = at.fence;
  const treeBox = useRef<HTMLDivElement>(null);
  const restoreFocus = useTreeFocus(treeBox, !!site && !!tree);
  const lights = useLights();
  const off = lights.live ? null : lights.reason;
  const [scrollTo, setScrollTo] = useState<string | null>(null);
  // After "Save group" (FX5c, WR11): the group's row, once it is in the tree read again, is chosen, scrolled into view
  // inside the tree's box, and has the keyboard. After an Undo brings back a group deleted from this page: its row is
  // brought into view. The dock that was open while places were added left the tree scrolled to them.
  //
  // A landing belongs to its save and to the task still current (review 1, M5): it ends when a site document read
  // after the save (a later generation) has no such group (it was deleted on another screen before its row arrived),
  // or when the person clicks or types anything on the page first: they have started something else. So a later
  // Undo elsewhere that brings the group back never moves the keyboard. gen: the document shown when it was saved.
  const [landOn, setLandOn] = useState<{ id: string; choose: boolean; gen: number } | null>(null);
  const deleted = useRef(new Set<string>());
  const shownGenNow = site?.gen ?? 0;
  const landOnGroup = useCallback((id: string) => setLandOn({ id, choose: true, gen: shownGenNow }), [shownGenNow]);
  useEffect(() => {
    if (!landOn) return;
    const retire = () => setLandOn(null);
    // A click or a key anywhere on the page (never its pointerdown, which is a control's own: decision 29).
    document.addEventListener('click', retire, true);
    document.addEventListener('keydown', retire, true);
    return () => {
      document.removeEventListener('click', retire, true);
      document.removeEventListener('keydown', retire, true);
    };
  }, [landOn]);
  useEffect(() => {
    if (!landOn || !tree) return;
    const row = tree.groups.find((g) => g.id === landOn.id);
    if (!row) {
      // A document after the save without it: the group is gone, and so is the landing.
      if (shownGenNow > landOn.gen) setLandOn(null);
      return;
    }
    if (landOn.choose) setChosen({ key: row.key, id: row.id });
    const el = treeBox.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.key)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
    if (landOn.choose) el?.querySelector<HTMLElement>('[data-name]')?.focus({ preventScroll: true });
    setLandOn(null);
  }, [landOn, tree, shownGenNow]);
  // A group deleted here and back again (an Undo): into view. Only while nothing else was started here: opening an
  // editor or choosing a row lets it go (review 1, M5).
  useEffect(() => {
    if (!tree) return;
    const back = tree.groups.find((g) => deleted.current.has(g.id));
    if (back) {
      deleted.current.delete(back.id);
      setLandOn({ id: back.id, choose: false, gen: site?.gen ?? 0 });
    }
  }, [tree]);
  const [stages, setStages] = useState<{ front?: StageAPI | null; back?: StageAPI | null }>({});
  useEffect(() => {
    if (!scrollTo) return;
    treeBox.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(scrollTo)}"]`)?.scrollIntoView({ block: 'nearest' });
    setScrollTo(null);
  }, [scrollTo]);

  if (!site || !tree) {
    if (load.failed) return <Unread failed={load.failed} retry={load.retry} first />;
    return <Shape kind="workshop" />;
  }
  // Every zone open at first; a place of several strips closed.
  const opened = open ?? new Set(tree.zones.map((z) => z.key));
  const shown = editing ? union(editing.value.places.map((p) => spansOf(site, p))) : chosen ? spansOf(site, chosen.id) : null;
  const ink = inksFor(site, colors, shown && shown.length > 0 ? shown : null);
  // A zone's mark, its color and shape (WS46: color never tells zones apart alone), by the zone's place id.
  const mark = (id: string) => {
    const m = marks.get(id);
    const c = m ? colors[m.color - 1] : undefined;
    return m && c ? { color: cssColor(c[0], c[1], c[2]), shape: m.shape } : null;
  };
  const ctx: TreeContext = {
    site,
    tree,
    timed: schedule?.timed ?? [],
    chosen: chosen?.key ?? null,
    choose: (row) => {
      deleted.current.clear();
      setChosen(chosen?.key === row.key ? null : { key: row.key, id: row.id });
    },
    open: opened,
    toggle: (key) => {
      const next = new Set(opened);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      setOpen(next);
    },
    editing,
    edits,
    startEditing: (e) => {
      edits.put('group', e);
      if (e) {
        setChosen(null);
        deleted.current.clear();
      }
    },
    deletedHere: (id) => deleted.current.add(id),
    mark,
    renames,
    renameBook,
    focus: renameFocus,
    restoreFocus,
    fenced: fenced ? (load.failed ? FENCE_FAILED : FENCED) : null,
    epoch,
    others,
    otherBook,
    atNow: serverGen,
    visit,
  };
  // A name typed for a place that is gone (another screen's reload or rename of the config): said, never dropped.
  const rowIds = new Set<string>();
  const walk = (rows: readonly Row[]) => rows.forEach((r) => (rowIds.add(r.id), walk(r.children)));
  walk([...(tree.everything ? [tree.everything] : []), ...tree.groups, ...tree.zones, ...tree.across]);
  const orphans = [...renames].filter(([id]) => !rowIds.has(id));
  const pick = (strip: number | null) => {
    const row = strip === null ? null : columnOf(tree, site, strip);
    if (editing) {
      if (!row || !site.places?.some((p) => p.id === row.id)) return;
      const has = editing.value.places.includes(row.id);
      edits.apply('group', editing.token)((d) => typed(d, { ...d.value, places: has ? d.value.places.filter((p) => p !== row.id) : [...d.value.places, row.id] }));
      return;
    }
    if (!row) {
      setChosen(null);
      return;
    }
    const zone = tree.zones.find((z) => z.children.includes(row));
    if (zone && !opened.has(zone.key)) ctx.toggle(zone.key);
    setChosen({ key: row.key, id: row.id });
    setScrollTo(row.key);
  };
  const [configLine, orderLine] = footLines(tree);
  const named = editing ? editing.value.places : chosen ? [chosen.id] : [];
  const house = (side: 'front' | 'back') => (
    <figure className={styles.side} data-side={side}>
      <figcaption className={cx(text.cap, styles.sideName)}>{side === 'front' ? 'From the front' : 'From the back'}</figcaption>
      <HouseStage shell="desktop" show="view" ink={ink} side={side} chosen={shown && shown.length > 0 ? shown : null} keyLine={false} fill
        keysLabel="Click a strip to choose its place. Ctrl and an arrow turn the picture." onPick={(e) => pick(e.strip)}
        onReady={(api) => setStages((m) => (side === 'front' ? { ...m, front: api } : { ...m, back: api }))}
        overlay={(project) => <Names site={site} ids={named} project={project} position={stages[side]?.position ?? null} mark={(id) => { const m = markOfPlace(site, marks, id); const c = m ? colors[m.color - 1] : undefined; return m && c ? { color: cssColor(c[0], c[1], c[2]), shape: m.shape } : null; }} />} />
    </figure>
  );
  // The group being made (no id yet), or being changed and gone (the unit's: a list past its own write without it).
  const editingNew = !!editing && editing.thing === null;
  const editingGone = !!editing && see(editing).says === 'gone';
  // Where a group made now will be (FX6c, WT2): the server's word, said in the dock and shown in the list.
  const where = newGroupWhere(site);
  return (
    <div className={cx(desk.frame)}>
      <SideList current="places" />
      <div className={styles.page} data-places="drawn">
        {/* The Workshop's one header (FX3c, WS52; FX3a's PageHeader): the name, no eyebrow, its line under it; the
            zones' key beside it. */}
        <div className={styles.top}>
          <PageHeader title={title} says={PLACES.says} />
          <ul className={styles.key} aria-label="Zones on the house">
            {(site.zones ?? []).map((z) => (
              <li key={z.id} className={cx(text.m)}>
                {mark(z.place) && <ZoneMark {...mark(z.place)!} />}
                {nameOf(site, z.place)}
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.body}>
          <section className={styles.treePanel} aria-label="The places">
            <div ref={treeBox} className={styles.tree} data-tree data-epoch={epoch} data-fenced={fenced || undefined} data-landing={landOn?.id ?? ''}>
              {fenced && <Unread failed={load.failed} retry={load.retry} />}
              {/* The group being made or changed stays in view while places are added (FX3c, WS45): docked at the
                  head of the tree's box, the tree scrolling under it beneath a fade. Outside every list, so no remount
                  of a list takes its name, its chips or the keyboard. */}
              {editing && (
                <div className={styles.editorDock} data-editor-dock>
                  {/* What it is editing, in view whatever is typed or scrolled (review 1, S2). */}
                  <p className={cx(text.cap, styles.dockSays)} data-dock-says>
                    {editingNew || editingGone ? `New group · it goes ${where.words}` : `Changing ${editing.base?.name ?? nameOf(site, editing.thing ?? '')}`} · {PLACES.editorSays}
                  </p>
                  <Subject kind="group" id={editingNew || editingGone ? ':new' : editing.thing!}>
                    {/* It takes the keyboard as it opens; closed, back to New group, or to the group's row (FX6c, WT9). */}
                    <FormFocus k={`group:${editing.token}`} back={() => (editing.thing ? rowNamed(editing.thing) : buttonNamed(treeBox.current, 'New group'))} onEscape={() => edits.put('group', null)}>
                      <GroupEditor site={site} edit={editing} edits={edits} onSaved={landOnGroup} atNow={serverGen} />
                    </FormFocus>
                  </Subject>
                </div>
              )}
              {orphans.map(([id, d]) => (
                <div key={id} className={cx(text.m, styles.conflict)} role="status" data-rename-orphan={id}>
                  <p>“{d.value.text}” was typed as a new name for {d.base ?? id}, which is no longer a place here.</p>
                  <Button tone="quiet" size="sm" onPress={() => renameBook.put(id, null)}>Dismiss</Button>
                </div>
              ))}
              {tree.everything && !editing && <RowList rows={[tree.everything]} ctx={ctx} depth={0} />}
              <div className={styles.heading}>
                <h2 className={cx(text.cap)}>{PLACES.groups}</h2>
                {!editing && (
                  <Button tone="quiet" size="sm" icon="plus" disabled={off} onPress={() => ctx.startEditing(begin<GroupValue, ShownGroup>(newDraft(), { name: '', places: [] }, null, null))}>
                    New group
                  </Button>
                )}
              </div>
              {tree.groups.length === 0 && !editing && <p className={cx(text.b, styles.empty)}>{PLACES.noGroups}</p>}
              {/* While a group is made or changed, the rows that cannot be added (Everything, the groups) are left out, so the
                  places that can come first under the editor; one line says why (FX6c, WT3). Where a new group goes is
                  the dock's to say. */}
              {editing ? (
                <p className={cx(text.m, styles.newSpot)} data-groups-left-out>{PLACES.leftOut}</p>
              ) : (
                <RowList rows={tree.groups} ctx={ctx} depth={0} label="Groups" />
              )}
              <h2 className={cx(text.cap, styles.heading)}>{PLACES.zones}</h2>
              {tree.zones.length === 0 && <p className={cx(text.b, styles.empty)}>{PLACES.noPlaces}</p>}
              <RowList rows={tree.zones} ctx={ctx} depth={0} label="Zones" />
              {tree.across.length > 0 && (
                <>
                  <h2 className={cx(text.cap, styles.heading)}>{PLACES.across}</h2>
                  <RowList rows={tree.across} ctx={ctx} depth={0} label={PLACES.across} />
                </>
              )}
            </div>
            <footer className={cx(text.m, styles.foot)} data-foot>
              <p>{configLine}</p>
              <p>{orderLine}</p>
            </footer>
          </section>
          <div className={styles.houses}>
            {house('front')}
            {house('back')}
          </div>
        </div>
      </div>
    </div>
  );
}

