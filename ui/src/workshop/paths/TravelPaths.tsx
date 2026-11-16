// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Travel paths at a desk (slice W6b; d-travel-paths): the saved ways a
// pattern travels. The list at the left, in the owner's order (each row's
// menu: Move up, Move down, Rename, Duplicate); the chosen path on the
// house, drawn as the Travel view draws it, with the handle the studio
// gives that kind of path (D6's handles, the same grips); and the panel:
// its name with Rename, how it travels, what it reaches, where it comes
// from, and every look that uses it.
//
// Dragging a handle changes this screen only: the path is "Moved, not
// saved", kept on the server as this screen's draft (travel.draft through
// the page's one sender: the first change makes it, nothing opens or
// closes it; decisions 28 and 32), marked in three places (the chip on the
// house, the hollow mark where it is saved, the row's tag). No look
// changes. Save waits for this screen's unanswered moves and names the
// version the move began from (decision 19; saveTravelHeld). When looks
// use the path, Save asks first, in the panel, naming every look; when one
// is on the house the question says so and its first answer is the page's
// one warm button, the only press on these pages that changes the lights
// (a look already on follows its saved path, E4). Discard, Save and
// Delete end the draft through the ending lock (app/lock.ts, ending).
//
// What each control sends: a handle, travel.draft (this screen only);
// Save, travel.save {travel, def, version, ends} (and confirm after the
// question); Save as a new path, travel.save {name, def, ends}; Discard,
// travel.discard; Rename, travel.rename; Duplicate, travel.duplicate;
// Move up and down, travel.move; Delete, travel.delete {ends}; Restore
// original, travel.restore {ends}. Only Save, Delete and Restore of a path
// a look that is on the house uses change light, and they ask first.

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { Link } from '../../app/Link.tsx';
import { act, whenCurrent } from '../../api/client.ts';
import type { Outcome, Sent } from '../../api/commands.ts';
import type { Known } from '../../api/known.ts';
import type { PathDraft, Site, Travel } from '../../api/types.gen.ts';
import { useTopic } from '../../api/useTopic.ts';
import { saveTravelHeld } from '../../app/edits.ts';
import { HouseStage, type StageAPI } from '../../app/HouseStage.tsx';
import { ending, lockedFor } from '../../app/lock.ts';
import { navigate } from '../../app/router.ts';
import { Heading } from '../../app/Screens.tsx';
import { Shape } from '../../app/Shape.tsx';
import { useSite } from '../../app/useSite.ts';
import { Button, ButtonRow } from '../../kit/Button.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { Menu } from '../../kit/Overlays.tsx';
import { Subject, useSubjectOf } from '../../kit/subject.ts';
import { useWholeList } from '../../kit/members.ts';
import { TextField } from '../../kit/TextField.tsx';
import { Handles, OFF_BAND } from '../../studio/Handles.tsx';
import type { Def } from '../../studio/handles.ts';
import { SideList } from '../WorkshopPage.tsx';
import { KeyList, KeyMark, PATH_ICON, ReadFailed, travelParts, viewColors, type OverlayArgs } from '../views/parts.tsx';
import { scaleWords, HOW } from '../views/path.ts';
import { usePathView } from '../views/usePathView.ts';
import { changedOnAnother, checkName, chosenOf, deleteQuestion, listed, moves, nextName, orphans, reach, reachOfView, restoreQuestion, rowLines, saveQuestion, source, usesOf, type Question, type Use } from './paths.ts';
import { usePathSender } from './usePathSender.ts';
import { PageHeader } from '../PageHeader.tsx';
import { goneWords, pathMoves } from './moves.ts';
import { afterDelete, deletedNotice, goneSays } from './deleted.ts';
import { deleting } from './deleting.ts';
import { buttonNamed, formKey, useFormFocus } from '../formFocus.ts';
import { pathLines } from './pathLines.ts';
import { pathWords, settled, tryAgain, type PathAction } from './pathWords.ts';
import { currentLocation, onLocation } from '../../app/router.ts';
import { CONFIRM_MS } from '../../api/commands.ts';
import { loadSite } from '../../api/site.ts';
import { store as appStore } from '../../api/store.ts';
import type { Values } from '../../api/sender.ts';
import type { Phase } from '../../kit/setting.ts';
import styles from './TravelPaths.module.css';
import desk from '../Desk.module.css';
import text from '../../styles/type.module.css';
import read from '../Read.module.css';
import { cx } from '../../styles/cx.ts';
import { count } from '../../words.ts';
import { PART } from '../health.ts';

/**
 * RowParts is a row's line in its parts (FX6c, WT19), as FX5a's Phrases sets them (each part kept whole), with the
 * separator held to the part before it, so a line breaks only after "·", never before it.
 */
function RowParts({ line }: { line: string }) {
  const parts = line.split(PART);
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          <span className={styles.part}>
            {p}
            {i < parts.length - 1 && '\u00a0·'}
          </span>
          {i < parts.length - 1 && ' '}
        </Fragment>
      ))}
    </>
  );
}

/** madeId is the path a done save made: from its answer, or from the write the server listed ("travel:<id>"). */
function madeId(k: Known): string | undefined {
  if (k.kind === 'done') return k.reply.ids?.[0];
  if (k.kind === 'saved') return k.things.find((x) => /^travel:[^/]+$/.test(x))?.slice('travel:'.length);
  return undefined;
}

/** chooseCopy opens the new copy a Duplicate made, as the page's chosen path (FX3a, WS56). */
function chooseCopy(k: Known) {
  const id = madeId(k);
  if (id) navigate(`workshop/travel?path=${encodeURIComponent(id)}`);
}

/**
 * SaveLine is the line under a press (pathLines, FX6c WT4 and WT31): pathWords' words, with the path's name as Glowstack
 * has it as it is drawn, and Try again for a press with no form. Being checked, it is said quietly; not done, as an error.
 */
function SaveLine({ place, site, listed: inList }: { place: string; site: Site; listed?: boolean }) {
  const l = useSyncExternalStore(pathLines.subscribe, () => pathLines.get(place));
  if (!l) return null;
  const saved = (site.travels ?? []).find((x) => x.id === l.path)?.name ?? l.name;
  const words = pathWords(l.action, l.known, { saved, typed: l.typed });
  if (!words) return null;
  const done = settled(l.known);
  // Delete again only while the path is still in the list (WT31).
  const again = done && l.retry && tryAgain(l.action) && (l.action !== 'delete' || inList !== false);
  return (
    <div className={styles.saveLine} data-save-line={l.action}>
      <p className={cx(text.m, read.read, done && styles.error)} role={done ? 'alert' : 'status'}>{words}</p>
      {again && l.retry && <Button tone="gray" size="sm" onPress={l.retry}>Try again</Button>}
    </div>
  );
}

/** The shows' patterns, for "A show" beside a look that is one. */
function showsOf(site: Site): Set<string> {
  return new Set((site.patterns ?? []).filter((p) => p.show).map((p) => p.id));
}

export default function TravelPaths({ title, query }: { title: string; query: { path?: string } }) {
  const site = useSite();
  const house = useTopic('house');
  const library = useTopic('looks');
  const mine = useTopic('mine');
  // The list as published, for this screen's unanswered deletes and a refusal's life (deleting.ts): a read of now.
  const ids = (site?.travels ?? []).map((t) => t.id).join(' ');
  useEffect(() => {
    if (site) deleting.saw(ids ? ids.split(' ') : []);
  }, [ids]); // site is read as it stands when its list of ids changes
  if (!site) return <Shape kind="workshop" site />;
  const paths = listed(site);
  const chosen = chosenOf(paths, query.path);
  const path = chosen && 'travel' in chosen ? chosen.travel : null;
  const gone = chosen && 'gone' in chosen ? chosen.gone : null;
  const drafts = new Map((mine?.paths ?? []).map((d) => [d.travel, d]));
  const lost = orphans(mine?.paths ?? [], site);
  const shows = showsOf(site);
  const order = paths.map((t) => t.id);
  return (
    <div className={cx(desk.frame, styles.frame)}>
      <SideList current="travel" />
      <div className={styles.page}>
        <PageHeader title={title} says="The saved ways a pattern travels across the house, and the looks that use each." />
        {paths.length === 0 && !gone && lost.length === 0 ? (
          <div className={styles.empty}>
            {/* The only path deleted here: the empty list, with what was deleted and where Undo is above it (review 1, M1). */}
            <DeletedNotice site={site} shown={null} />
            <p className={cx(text.b)}>No saved paths yet. A path is a way a pattern travels across the house: along the roofline, out from a point, around it.</p>
            <Button tone="gray" onPress={() => navigate('')}>Open the studio</Button>
          </div>
        ) : (
          <div className={styles.columns}>
            <section className={styles.list} aria-label="Saved paths">
              <ul className={styles.rows}>
                {paths.map((t) => (
                  <Subject key={t.id} kind="travel" id={t.id}>
                    <PathRow travel={t} chosen={t.id === path?.id} moved={drafts.has(t.id)} uses={usesOf(t.id, house, library, shows).length} order={order} site={site} />
                  </Subject>
                ))}
                {lost.map((d) => (
                  <LostRow key={d.travel} draft={d} chosen={d.travel === gone} />
                ))}
              </ul>
              <p className={cx(text.m, read.read, styles.foot)}>A new path is drawn in the studio: try a look on, aim how it travels on the house, and save it.</p>
            </section>
            {path && (
              <Subject kind="travel" id={path.id}>
                <Chosen site={site} travel={path} draft={drafts.get(path.id)} uses={usesOf(path.id, house, library, shows)} />
              </Subject>
            )}
            {gone && (
              <Subject kind="travel" id={gone}>
                <Gone site={site} draft={drafts.get(gone)} />
              </Subject>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** travelAddress is the path the address names while the app is on Travel paths, or null anywhere else (rule 5). */
function travelAddress(): string | null {
  const l = currentLocation();
  if (l.parts.join('/') !== 'workshop/travel') return null;
  return new URLSearchParams(l.search).get('path');
}

/** DeletedNotice is the line over a panel or the empty list while this screen's Undo offer is a deletion (rule 2). */
function DeletedNotice({ site, shown }: { site: Site; shown: string | null }) {
  const offer = useTopic('mine')?.undo_of ?? null;
  const notice = deletedNotice(offer, (site.travels ?? []).map((x) => x.id), shown);
  return notice ? <p className={cx(text.b, styles.deletedHere)} role="status" data-deleted-here>{notice}</p> : null;
}

/** A row for this screen's move of a path deleted on another screen (review 1, M4): it opens the move, to save it as a new path or discard it. */
function LostRow({ draft: d, chosen }: { draft: PathDraft; chosen: boolean }) {
  return (
    <li className={styles.row} data-path={d.travel} data-lost data-chosen={chosen || undefined}>
      <div className={styles.rowMain}>
        <Icon name="travel-route" />
        <Link className={cx(styles.rowLink)} to={`workshop/travel?path=${encodeURIComponent(d.travel)}`} current={chosen}>
          <span className={cx(text.b, styles.rowName)}>{d.name}</span>
          {/* Who deleted it is not this screen's to know (FX5a review 2, rule 4). */}
          <span className={cx(text.m, styles.rowSub)}>No longer saved</span>
          <span className={styles.tags}>
            <span className={cx(text.m, styles.tag, styles.cool)} data-tag="moved">Moved, not saved</span>
          </span>
        </Link>
      </div>
    </li>
  );
}

/**
 * The path the address names is not saved: deleted on this screen, on
 * another, or never saved here (deleted.ts, goneWhy: WR6), each said in its
 * own words. No other path stands in, and it has no handle. This
 * screen's move of it, if any, stays: Save as a new path keeps it, Discard
 * throws it away (review 1, M4).
 */
function Gone({ site, draft }: { site: Site; draft: PathDraft | undefined }) {
  const open = useSubjectOf(['travel'], 'Gone');
  // This screen's moves of it still on their way, or the last not kept (review 2, R2-M1): Save as a new path waits
  // for every answer, and the words say which move is kept.
  const m = useSyncExternalStore(pathMoves.subscribe, () => pathMoves.get(open.id));
  const [newName, setNewName] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const taken = (site.travels ?? []).map((x) => x.name);
  const nameBad = newName === null ? null : checkName(newName, '', site.travels ?? []);
  const held = saveTravelHeld({ pending: false }, m.out === 0, lockedFor());
  useEffect(() => pathLines.shown(open.id), [open.id]);
  const finish = (name: 'new' | 'discard', sent: Sent, typed?: string) => {
    setBusy(name);
    void ending(sent.outcome);
    pathLines.follow(`gone:${open.id}`, { path: open.id, name: draft?.name ?? open.id, action: name === 'new' ? 'save.new' : 'discard', typed }, sent, (k, done) => {
      setBusy(null);
      if (!done) return;
      setNewName(null);
      pathMoves.forget(open.id);
      const id = name === 'new' ? madeId(k) : undefined;
      if (id) navigate(`workshop/travel?path=${encodeURIComponent(id)}`);
    });
  };
  const keepLost = () => {
    if (!draft || newName === null || held) return;
    finish('new', act('travel.save', { name: newName.trim(), def: draft.def ?? {}, ends: open.id }), newName.trim());
  };
  const first = listed(site)[0];
  // Which of the three is true, from what this screen did and saw (WR6): deleted here, elsewhere, or never saved here.
  // What is so, from what the server says now (FX5a review 2): this screen's Undo offer, this screen's delete of it if
  // unanswered, and the list (the path is not in it). Never a history kept here.
  const offer = useTopic('mine')?.undo_of ?? null;
  const asked = useSyncExternalStore(deleting.subscribe, deleting.asked);
  const refusal = useSyncExternalStore(deleting.subscribe, deleting.refusal);
  const says = goneSays(open.id, offer, asked.get(open.id) ?? null, !!draft || m.out > 0 || !!m.lost);
  return (
    <section className={styles.panel} aria-label="The path" data-gone={says.kind}>
      <div className={styles.panelHead}>
        <span className={text.cap}>Path</span>
        <h2 className={cx(text.d2, styles.pathName)}>{draft?.name ?? says.title}</h2>
      </div>
      <p className={cx(text.b)} role="status">{says.line}</p>
      {/* This screen's refused delete of it, said here: the panel it was pressed in may be gone (review 2, rule 4). */}
      {refusal && refusal.id === open.id && <p className={cx(text.m, read.read, styles.error)} role="alert" data-refused>{refusal.text}</p>}
      {(m.lost || m.out > 0) && !draft && (
        <p className={cx(text.m, m.lost && styles.error)} role={m.lost ? 'alert' : undefined} data-gone-moves>{goneWords(m, false)}</p>
      )}
      {draft ? (
        <div className={cx(styles.question)} data-question="gone">
          <p className={cx(text.m, m.lost && styles.error)} role={m.lost ? 'alert' : undefined} data-gone-moves>{goneWords(m, true)}</p>
          <div className={styles.answers}>
            {newName === null && <Button tone="gray" onPress={() => setNewName(nextName(draft.name, taken))}>Save as a new path</Button>}
            <Button tone="quiet" busy={busy === 'discard'} onPress={() => finish('discard', act('travel.discard', { travel: open.id }))}>Discard</Button>
          </div>
          {newName !== null && <SaveAsNew name={newName} setName={setNewName} bad={nameBad} held={held} busy={busy === 'new'} onSave={keepLost} />}
        </div>
      ) : (
        says.undo && <p className={cx(text.m, read.read)}>{says.undo}</p>
      )}
      {first && <Link to={`workshop/travel?path=${encodeURIComponent(first.id)}`}>Show {first.name}</Link>}
      <SaveLine place={`gone:${open.id}`} site={site} />
    </section>
  );
}

/** A row of the list: the path's pictogram, name, how it travels, its length and how many looks use it, its tags, its menu. */
function PathRow({ travel: t, chosen, moved, uses, order, site }: { travel: Travel; chosen: boolean; moved: boolean; uses: number; order: readonly string[]; site: Site }) {
  const open = useSubjectOf(['travel'], 'PathRow');
  const [renaming, setRenaming] = useState(false);
  const m = moves(order, open.id);
  const [how, more] = rowLines(t, uses);
  const place = `row:${open.id}`;
  // Each press's line is at the row (pathLines); not answered, Try again is the same press (WT31).
  const moveIt = (action: PathAction, before: string): void =>
    pathLines.follow(place, { path: open.id, name: t.name, action, retry: () => moveIt(action, before) }, act('travel.move', { travel: open.id, before }));
  const copyRow = (): void =>
    pathLines.follow(place, { path: open.id, name: t.name, action: 'duplicate', retry: copyRow }, act('travel.duplicate', { travel: open.id }), (k, done) => {
      if (done) chooseCopy(k);
    });
  return (
    <li className={styles.row} data-path={t.id} data-chosen={chosen || undefined}>
      <div className={styles.rowMain}>
        <Icon name={PATH_ICON[t.kind] ?? 'travel-route'} />
        <Link className={cx(styles.rowLink)} to={`workshop/travel?path=${encodeURIComponent(open.id)}`} current={chosen}>
          <span className={cx(text.b, styles.rowName)}>{t.name}</span>
          <span className={cx(text.m, read.read, styles.rowSub)}>{how}</span>
          {/* Its parts whole, breaking only after a separator (FX6c, WT19): never "look" or "· in 1" alone. */}
          <span className={cx(text.m, read.read, styles.rowSub)}><RowParts line={more} /></span>
          {(moved || t.changed_here || t.fallback) && (
            <span className={styles.tags}>
              {moved && <span className={cx(text.m, styles.tag, styles.cool)} data-tag="moved">Moved, not saved</span>}
              {t.changed_here && <span className={cx(text.m, styles.tag)} data-tag="changed">Changed here</span>}
              {t.fallback && <span className={cx(text.m, styles.tag, styles.warnTag)} data-tag="fallback">Doesn’t fit the house</span>}
            </span>
          )}
        </Link>
        <Menu
          label={`${t.name}: more`}
          actions={[
            { id: 'up', label: 'Move up', disabled: m.up === null ? 'It is first.' : undefined },
            { id: 'down', label: 'Move down', disabled: m.down === null ? 'It is last.' : undefined },
            { id: 'rename', label: 'Rename' },
            { id: 'duplicate', label: 'Duplicate', says: 'A copy no look uses' },
          ]}
          onAction={(a) => {
            if (a === 'up' && m.up !== null) moveIt('order.up', m.up);
            if (a === 'down' && m.down !== null) moveIt('order.down', m.down);
            if (a === 'rename') setRenaming(true);
            if (a === 'duplicate') copyRow();
          }}
        />
      </div>
      {renaming && <Rename travel={t} site={site} where="row" onDone={() => setRenaming(false)} />}
      <SaveLine place={place} site={site} />
    </li>
  );
}

/**
 * Rename: the name as a field in place, with Save and Cancel. A path's name is 1 to 40 characters and no other path's.
 * It takes the keyboard as it opens, the name selected; closed, the keyboard goes back to its row (opened from the row's
 * menu, which is gone) or to the panel's Rename (FX6c, WT9).
 */
function Rename({ travel: t, site, where, onDone }: { travel: Travel; site: Site; where: 'row' | 'panel'; onDone: () => void }) {
  const open = useSubjectOf(['travel'], 'Rename');
  const formRef = useRef<HTMLFormElement>(null);
  const key = `travel-rename:${where}:${open.id}`;
  useFormFocus(formRef, key, () =>
    where === 'row'
      ? document.querySelector<HTMLElement>(`li[data-path="${CSS.escape(open.id)}"] a`)
      : buttonNamed(document.querySelector('section[aria-label="The path"]'), 'Rename'), { select: true });
  const [name, setName] = useState(t.name);
  const [busy, setBusy] = useState(false);
  const bad = checkName(name, t.id, site.travels ?? []);
  const place = `rename:${open.id}`;
  // The name Glowstack has now, for a save not answered (FX6c, WT4): read when it is settled, never at the press.
  const nameNow = useRef(t.name);
  useLayoutEffect(() => {
    nameNow.current = t.name;
  }, [t.name]);
  const close = () => {
    pathLines.clear(place);
    onDone();
  };
  const save = () => {
    setBusy(true);
    const typed = name.trim();
    pathLines.follow(place, { path: open.id, name: t.name, action: 'rename', typed }, act('travel.rename', { travel: open.id, name: typed }), (k, done) => {
      setBusy(false);
      // Done, or not known with the typed name the one Glowstack has now: renamed, by whichever hand. Nothing to send.
      if (done || (k.kind !== 'refused' && nameNow.current === typed)) close();
    });
  };
  // While its save is answered, the path may already carry the new name (by the topic): no reason is said then, only the
  // busy Save, until the outcome is known (FX3a review 2, should fix 1).
  const unchanged = busy ? null : name.trim() === t.name ? 'It already has that name.' : bad;
  // A form: Enter in the field saves, Escape cancels, as the Places page's rename (FX3a, WS34).
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!unchanged && !busy) save();
  };
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    close();
  };
  return (
    <form ref={formRef} className={styles.rename} onSubmit={submit} onKeyDown={escape} data-rename-path={t.id} data-form-key={key}>
      <TextField label={`${t.name}: its new name`} value={name} onChange={setName} error={name === t.name ? null : bad} />
      <ButtonRow>
        <Button tone="gray" size="sm" submit disabled={unchanged} busy={busy}>Save</Button>
        <Button tone="quiet" size="sm" onPress={close}>Cancel</Button>
      </ButtonRow>
      <p className={cx(text.m, read.read, styles.note)}>No look changes. Ctrl Z puts the old name back.</p>
      <SaveLine place={place} site={site} />
    </form>
  );
}

/** The chosen path: the house with its handle, and its panel. */
function Chosen({ site, travel: t, draft, uses }: { site: Site; travel: Travel; draft: PathDraft | undefined; uses: readonly Use[] }) {
  const open = useSubjectOf(['travel'], 'Chosen');
  const set = usePathSender();
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [overlay, setOverlay] = useState<HTMLElement | null>(null);
  const [stage, setStage] = useState<StageAPI | null>(null);
  const colors = useMemo(() => viewColors(), []);
  const def = ((draft?.def ?? t.def) ?? {}) as Def;
  const { pv, error, retry } = usePathView(draft ? { def: draft.def ?? {} } : { path: t.id }, site.gen);
  const parts = travelParts({ site, health: null, progress: null, colors, geometry: stage?.geometry() ?? null, path: t, pv, pathError: error });
  const lock = lockedFor();
  const box = useRef<HTMLElement | null>(null);
  const moved = !!draft;
  const savedAt = t.handle.start?.at ?? null;
  // Another hand's write of this path (a save, a delete, a restore elsewhere: the server lists it, decision 34) ends a
  // press held on the handle and remounts it on the saved path; nothing is sent by ending (K2d; review 1, N2).
  const whole = useWholeList([`travel:${t.id}`, `travel:${t.id}/def`], box);
  // Shown again (brought back by Undo, say): what was lost while it was gone is no longer this page's to say.
  useEffect(() => pathMoves.forget(t.id), [t.id]);
  // Another path shown: a line about the one before goes (WT31).
  useEffect(() => pathLines.shown(t.id), [t.id]);
  return (
    <>
      <section className={styles.house} aria-label="The path on the house" ref={box}>
        <div className={styles.houseTop}>
          <div className={styles.sides} role="group" aria-label="Which side">
            {(['front', 'back'] as const).map((s) => (
              <AriaButton key={s} className={cx(text.m, styles.side)} aria-pressed={side === s} onPress={() => setSide(s)}>
                {side === s && <Icon name="check" size={14} />}
                {s === 'front' ? 'From the front' : 'From the back'}
              </AriaButton>
            ))}
          </div>
          {moved && (
            <span className={cx(text.m, styles.movedChip)} data-moved-chip>
              <Icon name="eye" size={18} />
              Moved on this screen only
            </span>
          )}
        </div>
        <HouseStage
          shell="desktop"
          show="view"
          ink={parts.ink}
          lightInk={parts.lightInk}
          side={side}
          keyLine={false}
          keysLabel="Ctrl and an arrow turn the picture. The path’s handle takes the arrow keys."
          onReady={setStage}
          onOverlay={setOverlay}
          overlay={(project) => {
            const el = box.current?.querySelector('canvas');
            const a: OverlayArgs = { project, position: stage?.position ?? null, box: { w: el?.clientWidth ?? 0, h: el?.clientHeight ?? 0 }, pointed: null, fewWords: true, side, edge: OFF_BAND };
            const saved = moved && savedAt ? project([[savedAt.x, savedAt.y, savedAt.z]])[0] : null;
            return (
              <>
                {parts.overlay?.(a)}
                {saved?.visible && (
                  <svg className={styles.savedMark} aria-hidden="true">
                    <circle cx={saved.x} cy={saved.y} r={10} data-saved-mark />
                  </svg>
                )}
              </>
            );
          }}
        />
        {overlay && stage && (
          <Handles key={`${open.id}|${t.kind}|${whole.gen}`} el={overlay} stage={stage} def={def} nodes={site.nodes ?? []} set={(values: Values, phase: Phase) => set.move({ ...values, version: t.version }, phase)} disabled={lock} speed={null} gen={site.gen} cue={false} labels={false} />
        )}
        <div className={styles.key}>
          {pv ? (
            <KeyList items={[
              { id: 'scale', mark: <KeyMark kind="ramp" />, text: scaleWords(pv) },
              { id: 'arrow', mark: <KeyMark kind="arrow" />, text: 'The way a pattern travels' },
              ...(t.handle.kind !== 'none' ? [{ id: 'handle', mark: <KeyMark kind="pin" />, text: handleWords(t.kind) }] : []),
              ...(moved && savedAt ? [{ id: 'saved', mark: <KeyMark kind="ring" />, text: 'Where it is saved' }] : []),
              ...((site.strips ?? []).some((s) => s.condition === 'not_wired') ? [{ id: 'dash', mark: <KeyMark kind="dash" />, text: 'Dashes: not wired yet' }] : []),
            ]} />
          ) : (
            error ? <ReadFailed text={error} retry={retry} /> : <p className={cx(text.m, styles.note)}>Reading the path…</p>
          )}
        </div>
        {set.said && <p className={cx(text.m, styles.error)} role="alert">{set.said}</p>}
      </section>
      <Panel site={site} travel={t} draft={draft} uses={uses} idle={set.idle()} pvStrips={pv ? (pv.strips ?? []).length : null} moving={moved ? (pv ? reachOfView(pv) ?? '' : null) : undefined} />
    </>
  );
}

/** Save as a new path: its name, offered as Duplicate's would be, and its button, held while this screen's moves are unanswered (review 1, M3). */
function SaveAsNew({ name, setName, bad, held, busy, onSave, onCancel }: { name: string; setName: (n: string | null) => void; bad: string | null; held: string | null; busy: boolean; onSave: () => void; onCancel?: () => void }) {
  // It takes the keyboard, the offered name selected; closed, back to the question's first answer (FX6c, WT9).
  const box = useRef<HTMLDivElement>(null);
  const [key] = useState(() => `save-as-new:${formKey()}`);
  useFormFocus(box, key, () => document.querySelector<HTMLElement>('[data-question] button'), { select: true });
  return (
    <div ref={box} className={styles.rename} data-save-as-new data-form-key={key}>
      <TextField label="The new path’s name" showLabel value={name} onChange={setName} error={bad} />
      <ButtonRow>
        <Button tone="gray" size="sm" disabled={held ?? bad} busy={busy} onPress={onSave}>Save as a new path</Button>
        <Button tone="quiet" size="sm" onPress={onCancel ?? (() => setName(null))}>Cancel</Button>
      </ButtonRow>
      <p className={cx(text.m, styles.note)}>No look uses the new path, so no light changes; the path moved from stays as it is saved.</p>
    </div>
  );
}

/** What the handle of a kind of path is, for the key. */
function handleWords(kind: string): string {
  switch (kind) {
    case 'flow':
      return 'Where it starts: drag it';
    case 'radial':
    case 'angular':
      return 'The middle: drag it';
    case 'axis':
      return 'Its direction: turn it';
    case 'route':
      return 'Its points, in order: click strips to add them';
  }
  return 'Its handle';
}

/** The panel: name and Rename, how it travels, what it reaches, where it comes from, Used by; the question; its foot. */
function Panel({ site, travel: t, draft, uses, idle, pvStrips, moving }: { site: Site; travel: Travel; draft: PathDraft | undefined; uses: readonly Use[]; idle: boolean; pvStrips: number | null; moving: string | null | undefined }) {
  const open = useSubjectOf(['travel'], 'Panel');
  const [renaming, setRenaming] = useState(false);
  const [asking, setAsking] = useState<'save' | 'mine' | 'delete' | 'restore' | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Another path, or the draft gone: no question stands.
  useEffect(() => setAsking(null), [draft?.base, t.version]);
  const moved = !!draft;
  const other = changedOnAnother(draft, t);
  const held = saveTravelHeld({ pending: false }, idle, lockedFor());
  const end = (name: 'save' | 'new' | 'discard' | 'delete' | 'restore', sent: Sent) => {
    // A delete is this screen's ask from its sending until it settles (deleting.ts); done, the page goes to a neighbor
    // only if it is still at this path's address then, chosen from the list as it is then (FX5a review 2, rule 5).
    const pressed = listed(site).map((x) => x.id);
    const outcome = name === 'delete' ? deleting.sent(t.id, t.name, ending(sent.outcome), (out) => pathWords('delete', out, { saved: t.name })) : ending(sent.outcome);
    setBusy(name);
    // Its line (FX6c, WT4): Delete and Restore under the foot's buttons, with Try again; the move's saves by the question.
    const action: PathAction = name === 'new' ? 'save.new' : name;
    const foot = name === 'delete' || name === 'restore';
    pathLines.follow(foot ? `foot:${t.id}` : `panel:${t.id}`, { path: t.id, name: t.name, action, typed: name === 'new' ? newName?.trim() : undefined, retry: foot ? () => ask(name) : undefined }, sent, (_k, done) => {
      setBusy(null);
      if (done) {
        setAsking(null);
        setNewName(null);
      }
    });
    void outcome.then(async (out) => {
      if (name === 'delete' && out.kind === 'done') {
        // What the server says now, not as of this answer: an Undo, a second delete or a move since are in it. The wait
        // ends if the page leaves this path's address, and at CONFIRM_MS, a command's own bound; then nothing moves.
        const left = new AbortController();
        const off = onLocation(() => {
          if (travelAddress() !== t.id) left.abort();
        });
        try {
          const current = await whenCurrent(Date.now(), { signal: left.signal, within: CONFIRM_MS });
          if (!current || left.signal.aborted) return;
          const now = await loadSite().then((s) => listed(s).map((x) => x.id), () => null);
          const to = now && afterDelete(t.id, travelAddress(), appStore.getSnapshot().topics.mine?.undo_of, pressed, now);
          if (to) navigate(to);
        } finally {
          off();
          deleting.decide();
        }
      }
    });
  };
  // Save names the version the move began from; keeping this screen's over another's save names the version now shown
  // (review 1, M2), and asks first, as Save does, when looks use the path.
  const save = (confirm: boolean, version: string) => {
    if (!draft) return;
    end('save', act('travel.save', { travel: open.id, def: draft.def ?? {}, version, ends: open.id }, confirm ? { confirm: true } : {}));
  };
  const saveAsNew = () => {
    // Waits for this screen's moves, as Save does (review 1, M3): the button is held while one is unanswered.
    if (!draft || newName === null || held) return;
    end('new', act('travel.save', { name: newName.trim(), def: draft.def ?? {}, ends: open.id }));
  };
  const q: Question | null = asking === 'save' || asking === 'mine' ? saveQuestion(t.kind, uses) : asking === 'delete' ? deleteQuestion(uses) : asking === 'restore' ? restoreQuestion(uses) : null;
  // Duplicate's line is under the foot's buttons; not answered, Try again is the same press (WT31).
  const copyPanel = (): void =>
    pathLines.follow(`foot:${open.id}`, { path: open.id, name: t.name, action: 'duplicate', retry: copyPanel }, act('travel.duplicate', { travel: open.id }), (k, done) => {
      if (done) chooseCopy(k);
    });
  const ask = (what: 'save' | 'mine' | 'delete' | 'restore') => {
    pathLines.clear(`panel:${t.id}`);
    pathLines.clear(`foot:${t.id}`);
    const question = what === 'save' || what === 'mine' ? saveQuestion(t.kind, uses) : what === 'delete' ? deleteQuestion(uses) : restoreQuestion(uses);
    if (question) return setAsking(what);
    if (what === 'save' && draft) save(false, draft.base);
    if (what === 'mine') save(false, t.version);
    if (what === 'delete') end('delete', act('travel.delete', { travel: open.id, version: t.version, ends: open.id }));
    if (what === 'restore') end('restore', act('travel.restore', { travel: open.id, version: t.version, ends: open.id }));
  };
  const yes = () => {
    if (asking === 'save' && draft) save(true, draft.base);
    if (asking === 'mine') save(true, t.version);
    if (asking === 'delete') end('delete', act('travel.delete', { travel: open.id, version: t.version, ends: open.id }, { confirm: true }));
    if (asking === 'restore') end('restore', act('travel.restore', { travel: open.id, version: t.version, ends: open.id }, { confirm: true }));
  };
  const taken = (site.travels ?? []).map((x) => x.name);
  const nameBad = newName === null ? null : checkName(newName, '', site.travels ?? []);
  const fact = moving === undefined ? reach(t) : moving === null ? 'Reading…' : moving ? `${moving}, as moved` : null;
  return (
    <section className={styles.panel} aria-label="The path">
      {/* What this screen deleted and where Undo is, while its Undo offer is that deletion (FX5a review 2, rule 2). */}
      <DeletedNotice site={site} shown={t.id} />
      <div className={styles.panelHead}>
        <span className={text.cap}>Path</span>
        <div className={styles.nameRow}>
          <h2 className={cx(text.d2, styles.pathName)}>{t.name}</h2>
          {!renaming && <Button tone="gray" size="sm" onPress={() => setRenaming(true)}>Rename</Button>}
        </div>
        {renaming && <Rename travel={t} site={site} where="panel" onDone={() => setRenaming(false)} />}
      </div>
      <dl className={cx(text.m, styles.facts)}>
        <div><dt>Travels</dt><dd><Icon name={PATH_ICON[t.kind] ?? 'travel-route'} size={18} />{(HOW as Record<string, string>)[t.kind] ?? t.kind}</dd></div>
        {/* A moved path's figures are the move's, read from its view, and say so; the saved ones would mix with its picture (review 1, S6). */}
        {fact && (
          <div data-fact="reach"><dt>{t.kind === 'radial' ? 'Farthest light' : t.kind === 'axis' ? 'Across' : t.kind === 'angular' || (t.kind === 'route' && t.handle.closed) ? 'One lap' : 'Length'}</dt><dd>{fact}</dd></div>
        )}
        {pvStrips !== null && <div><dt>{moved ? 'Reaches, as moved' : 'Reaches'}</dt><dd>{pvStrips === (site.strips ?? []).length ? `All ${count(pvStrips)} strips` : `${count(pvStrips)} of ${count((site.strips ?? []).length)} strips`}</dd></div>}
        <div><dt>Comes from</dt><dd>{source(t)}</dd></div>
      </dl>
      <h3 className={cx(text.cap, styles.usedBy)}>Used by · {uses.length === 1 ? '1 look' : `${count(uses.length)} looks`}</h3>
      {uses.length === 0 ? (
        <p className={cx(text.m, styles.note)}>No look uses it yet.</p>
      ) : (
        <ul className={styles.uses}>
          {uses.map((u) => (
            <li key={u.id} className={cx(text.m)}>
              <span className={text.b}>{u.name}</span>
              <span className={cx(styles.useSays, u.on && styles.on)}>{[u.show ? 'A show' : null, u.on ? 'on the house now' : 'not on the house now'].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      )}
      {moved && (
        <div className={cx(styles.question, q?.warm && styles.warm)} data-question={asking ?? (other ? 'changed' : 'moved')}>
          {other ? (
            <p className={cx(text.b)} data-changed-elsewhere>
              Saved on another screen since this screen moved it. Keep this screen’s move to save it over that one, keep theirs to throw this move away, or keep both as a new path.
            </p>
          ) : (
            <p className={cx(text.m)}>Moved on this screen only. No look changes until it is saved.</p>
          )}
          {q ? (
            <>
              <p className={cx(text.b)}>{q.title}</p>
              <p className={cx(text.m)}>{q.text}</p>
              <div className={styles.answers}>
                <Button tone={q.warm ? 'primary' : 'gray'} changesLights={q.warm} busy={busy === 'save'} disabled={held} onPress={yes}>{q.yes}</Button>
                {newName === null && <Button tone="gray" onPress={() => setNewName(nextName(t.name, taken))}>Save as a new path</Button>}
                <Button tone="quiet" busy={busy === 'discard'} onPress={() => end('discard', act('travel.discard', { travel: open.id }))}>{other ? 'Keep theirs' : 'Discard'}</Button>
              </div>
            </>
          ) : (
            <div className={styles.answers}>
              {other ? (
                <>
                  <Button tone="gray" busy={busy === 'save'} disabled={held} onPress={() => ask('mine')}>Keep this screen’s</Button>
                  <Button tone="quiet" busy={busy === 'discard'} onPress={() => end('discard', act('travel.discard', { travel: open.id }))}>Keep theirs</Button>
                </>
              ) : (
                <>
                  <Button tone="gray" busy={busy === 'save'} disabled={held} onPress={() => ask('save')}>Save</Button>
                  <Button tone="quiet" busy={busy === 'discard'} onPress={() => end('discard', act('travel.discard', { travel: open.id }))}>Discard</Button>
                </>
              )}
              {newName === null && <Button tone="gray" onPress={() => setNewName(nextName(t.name, taken))}>Save as a new path</Button>}
            </div>
          )}
          {newName !== null && <SaveAsNew name={newName} setName={setNewName} bad={nameBad} held={held} busy={busy === 'new'} onSave={saveAsNew} />}
        </div>
      )}
      {!moved && q && (
        <div className={cx(styles.question, q.warm && styles.warm)} data-question={asking ?? ''}>
          <p className={cx(text.b)}>{q.title}</p>
          <p className={cx(text.m)}>{q.text}</p>
          <div className={styles.answers}>
            <Button tone={q.warm ? 'primary' : 'gray'} changesLights={q.warm} busy={busy !== null} onPress={yes}>{q.yes}</Button>
            <Button tone="quiet" onPress={() => setAsking(null)}>Cancel</Button>
          </div>
        </div>
      )}
      <SaveLine place={`panel:${t.id}`} site={site} />
      <div className={styles.panelFoot}>
        <ButtonRow>
          <Button tone="gray" onPress={copyPanel}>Duplicate</Button>
          {t.source === 'saved' && <Button tone="gray" busy={busy === 'delete'} onPress={() => ask('delete')}>Delete</Button>}
          {t.changed_here && <Button tone="gray" busy={busy === 'restore'} onPress={() => ask('restore')}>Restore original</Button>}
        </ButtonRow>
        <SaveLine place={`foot:${t.id}`} site={site} listed />
        {t.source !== 'saved' && <p className={cx(text.m, styles.note)}>It comes from the config files, so it can’t be deleted here.</p>}
      </div>
    </section>
  );
}
