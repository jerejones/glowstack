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
import type { Site } from '../api/model.ts';
import { useWorkshopTopic } from '../api/useTopic.ts';
import { HouseStage, type StageAPI } from '../app/HouseStage.tsx';
import type { ScreenPoint } from '../house/house.ts';
import type { Vec } from '../house/camera.ts';
import { useLights } from '../app/LightsGate.tsx';
import { Shape } from '../app/Shape.tsx';
import { useSiteLoad } from '../app/useSite.ts';
import { Button, ButtonRow } from '../kit/Button.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { TextField } from '../kit/TextField.tsx';
import type { Ink } from '../house/frame.ts';
import { cssColor } from '../styles/color.ts';
import { footLines, groupFigure, groupProblem, nameOf, newGroupWhere, PLACES, treeOf, union, type Row, type Tree, markOfPlace, zoneMarksOf, type ZoneMarkOf } from './places.ts';
import { PageHeader } from './PageHeader.tsx';
import { RowList, rowNamed, type GroupEdit, type TreeContext } from './PlaceTree.tsx';
import { FormFocus } from './FormFocus.tsx';
import { buttonNamed } from './formFocus.ts';
import { savedId, useFormSave } from './useFormSave.ts';
import { viewColors, ZoneMark } from './views/parts.tsx';
import { zoneColors as viewZoneColors, zonesOf, type Shape as MarkShape } from './views/places.ts';
import { SideList } from './SideList.tsx';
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
 * The group being made or changed: its name, its places as chips, Save group and Cancel. Save names the group as it
 * was shown when the editing began, so the server refuses it if another screen changed it meanwhile. A new group
 * whose save is not known: only Close.
 */
function GroupEditor({ site, edit, setEdit, onSaved }: { site: Site; edit: GroupEdit; setEdit: (e: GroupEdit | null) => void; /** The group saved, by id, its editing ended: the page brings its row into view (FX5c, WR11). */ onSaved: (id: string) => void }) {
  const lights = useLights();
  const off = lights.live ? null : lights.reason;
  const saving = useFormSave();
  const id = edit.thing ?? ':new';
  const problem = groupProblem(site, edit.thing ?? '', edit.value.name, edit.value.places);
  const set = (value: GroupEdit['value']) => setEdit({ ...edit, value });
  const save = () => {
    if (problem) return;
    const name = edit.value.name.trim();
    const places = edit.value.places;
    saving.send(
      edit.thing === null ? 'group.make' : 'group.change',
      act('place.group', edit.thing === null ? { name, places } : { place: edit.thing, name, places, expect: edit.base ?? { name: '', places: [] } }),
      (k) => {
        setEdit(null);
        const thing = edit.thing ?? savedId(k, 'group');
        if (thing) onSaved(thing);
      },
    );
  };
  return (
    <form className={styles.editor} aria-label={edit.thing ? `Change ${nameOf(site, edit.thing)}` : 'A new group'} onSubmit={(e) => { e.preventDefault(); save(); }} data-group-editor={id}>
      <div className={styles.editorName}>
        {/* Its name beside its field (the field-label style), so the docked editor keeps its height down (S2). */}
        <span className={cx(text.m, styles.editorField)} aria-hidden="true">Name</span>
        <TextField label="Name" value={edit.value.name} onChange={(name) => set({ ...edit.value, name })} disabled={off} />
      </div>
      <div className={styles.editorPlaces}>
        <span className={cx(text.m, styles.editorLabel)}>
          Its places · <span className={text.num}>{groupFigure(site, edit.value.places)}</span>
        </span>
        <ul className={styles.chips} aria-label="Its places">
          {edit.value.places.map((p) => (
            <li key={p} className={cx(text.m, styles.chip)}>
              {nameOf(site, p)}
              <IconButton icon="x" label={`Take ${nameOf(site, p)} out`} disabled={off} onPress={() => set({ ...edit.value, places: edit.value.places.filter((x) => x !== p) })} />
            </li>
          ))}
        </ul>
      </div>
      {saving.closeOnly ? (
        <>
          <p className={cx(text.m, styles.error)} role="alert">
            {saving.error}
          </p>
          <ButtonRow className={styles.editorButtons}>
            <Button tone="quiet" size="sm" onPress={() => setEdit(null)}>Close</Button>
          </ButtonRow>
        </>
      ) : (
        <ButtonRow className={styles.editorButtons}>
          <Button tone="gray" size="sm" submit disabled={problem ?? off} busy={saving.busy !== null} error={saving.error}>Save group</Button>
          <Button tone="quiet" size="sm" onPress={() => setEdit(null)}>Cancel</Button>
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
function Unread({ failed, retry }: { failed: string; retry: () => void }) {
  return (
    <div className={cx(text.m, styles.unread)} role="status" data-site-load="failed">
      <p>{`The places could not be read. ${failed}`}</p>
      <Button tone="quiet" size="sm" onPress={retry}>
        Read them again
      </Button>
    </div>
  );
}

export default function DeskPlaces({ title }: { title: string }) {
  // The site document and its request's fate (review 1, M3): a failure is said, with Retry.
  const load = useSiteLoad();
  const { site } = load;
  const schedule = useWorkshopTopic('schedule');
  const tree = useMemo(() => (site ? treeOf(site) : null), [site]);
  // The Places view's zone inks (FX3c, WS4): its tokens, read as the renderer takes them.
  const colors = useMemo(() => viewColors().zones, []);
  const marks = useMemo(() => (site ? zoneMarksOf(site) : new Map<string, ZoneMarkOf>()), [site]);
  const [chosen, setChosen] = useState<{ key: string; id: string } | null>(null);
  const [open, setOpen] = useState<Set<string> | null>(null);
  // The group being made or changed (one at a time).
  const [editing, setEditing] = useState<GroupEdit | null>(null);
  const treeBox = useRef<HTMLDivElement>(null);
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
    if (load.failed) return <Unread failed={load.failed} retry={load.retry} />;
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
    setEditing: (e) => {
      setEditing(e);
      if (e && !editing) {
        setChosen(null);
        deleted.current.clear();
      }
    },
    deletedHere: (id) => deleted.current.add(id),
    mark,
  };
  const pick = (strip: number | null) => {
    const row = strip === null ? null : columnOf(tree, site, strip);
    if (editing) {
      if (!row || !site.places?.some((p) => p.id === row.id)) return;
      const has = editing.value.places.includes(row.id);
      setEditing({ ...editing, value: { ...editing.value, places: has ? editing.value.places.filter((p) => p !== row.id) : [...editing.value.places, row.id] } });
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
  const editingNew = !!editing && editing.thing === null;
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
            <div ref={treeBox} className={styles.tree} data-tree data-landing={landOn?.id ?? ''}>
              {/* The group being made or changed stays in view while places are added (FX3c, WS45): docked at the
                  head of the tree's box, the tree scrolling under it beneath a fade. Outside every list, so no remount
                  of a list takes its name, its chips or the keyboard. */}
              {editing && (
                <div className={styles.editorDock} data-editor-dock>
                  {/* What it is editing, in view whatever is typed or scrolled (review 1, S2). */}
                  <p className={cx(text.cap, styles.dockSays)} data-dock-says>
                    {editingNew ? `New group · it goes ${where.words}` : `Changing ${editing.base?.name ?? nameOf(site, editing.thing ?? '')}`} · {PLACES.editorSays}
                  </p>
                  {/* It takes the keyboard as it opens; closed, back to New group, or to the group's row (FX6c, WT9). */}
                  <FormFocus k={`group:${editing.thing ?? ':new'}`} back={() => (editing.thing ? rowNamed(editing.thing) : buttonNamed(treeBox.current, 'New group'))} onEscape={() => setEditing(null)}>
                    <GroupEditor site={site} edit={editing} setEdit={setEditing} onSaved={landOnGroup} />
                  </FormFocus>
                </div>
              )}
              {tree.everything && !editing && <RowList rows={[tree.everything]} ctx={ctx} depth={0} />}
              <div className={styles.heading}>
                <h2 className={cx(text.cap)}>{PLACES.groups}</h2>
                {!editing && (
                  <Button tone="quiet" size="sm" icon="plus" disabled={off} onPress={() => ctx.setEditing({ value: { name: '', places: [] }, thing: null, base: null })}>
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

