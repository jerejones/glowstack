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

import { useEffect, useMemo, useRef, useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { Link } from '../../app/Link.tsx';
import { act } from '../../api/client.ts';
import type { Outcome } from '../../api/commands.ts';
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
import { TextField } from '../../kit/TextField.tsx';
import { Handles } from '../../studio/Handles.tsx';
import type { Def } from '../../studio/handles.ts';
import { SideList } from '../WorkshopPage.tsx';
import { KeyList, KeyMark, PATH_ICON, travelParts, viewColors, type OverlayArgs } from '../views/parts.tsx';
import { scaleWords, HOW } from '../views/path.ts';
import { usePathView } from '../views/usePathView.ts';
import { changedOnAnother, checkName, deleteQuestion, listed, moves, nextName, reach, restoreQuestion, rowLines, saveQuestion, source, usesOf, type Question, type Use } from './paths.ts';
import { usePathSender } from './usePathSender.ts';
import styles from './TravelPaths.module.css';
import desk from '../Desk.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';
import { count } from '../../words.ts';

/** said is an outcome in words for the line under what was pressed, or null when it was done. */
function said(out: Outcome): string | null {
  switch (out.kind) {
    case 'done':
      return null;
    case 'refused':
      return [out.text, out.fix].filter(Boolean).join(' ');
    case 'unconfirmed':
      return "We couldn't confirm it. This shows what is saved now.";
    case 'restarted':
      return 'Glowstack restarted, so that was not done.';
  }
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
  if (!site) return <Shape kind="workshop" />;
  const paths = listed(site);
  const path = paths.find((t) => t.id === query.path) ?? paths[0] ?? null;
  const drafts = new Map((mine?.paths ?? []).map((d) => [d.travel, d]));
  const shows = showsOf(site);
  const order = paths.map((t) => t.id);
  return (
    <div className={cx(desk.frame, styles.frame)}>
      <SideList current="travel" />
      <div className={styles.page}>
        <header className={styles.top}>
          <div className={styles.name}>
            <span className={text.cap}>Workshop</span>
            <Heading className={cx(text.d2, styles.title)}>{title}</Heading>
          </div>
          <p className={cx(text.m, styles.says)}>The saved ways a pattern travels across the house, and the looks that use each.</p>
        </header>
        {paths.length === 0 ? (
          <div className={styles.empty}>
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
              </ul>
              <p className={cx(text.m, styles.foot)}>A new path is drawn in the studio: try a look on, aim how it travels on the house, and save it.</p>
            </section>
            {path && (
              <Subject kind="travel" id={path.id}>
                <Chosen site={site} travel={path} draft={drafts.get(path.id)} uses={usesOf(path.id, house, library, shows)} />
              </Subject>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** A row of the list: the path's pictogram, name, how it travels, its length and how many looks use it, its tags, its menu. */
function PathRow({ travel: t, chosen, moved, uses, order, site }: { travel: Travel; chosen: boolean; moved: boolean; uses: number; order: readonly string[]; site: Site }) {
  const open = useSubjectOf(['travel'], 'PathRow');
  const [line, setLine] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const m = moves(order, open.id);
  const [how, more] = rowLines(t, uses);
  const run = (sent: { outcome: Promise<Outcome> }) => void sent.outcome.then((out) => setLine(said(out)));
  return (
    <li className={styles.row} data-path={t.id} data-chosen={chosen || undefined}>
      <div className={styles.rowMain}>
        <Icon name={PATH_ICON[t.kind] ?? 'travel-route'} />
        <Link className={cx(styles.rowLink)} to={`workshop/travel?path=${encodeURIComponent(open.id)}`} current={chosen}>
          <span className={cx(text.b, styles.rowName)}>{t.name}</span>
          <span className={cx(text.m, styles.rowSub)}>{how}</span>
          <span className={cx(text.m, styles.rowSub)}>{more}</span>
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
            if (a === 'up' && m.up !== null) run(act('travel.move', { travel: open.id, before: m.up }));
            if (a === 'down' && m.down !== null) run(act('travel.move', { travel: open.id, before: m.down }));
            if (a === 'rename') setRenaming(true);
            if (a === 'duplicate') run(act('travel.duplicate', { travel: open.id }));
          }}
        />
      </div>
      {renaming && <Rename travel={t} site={site} onDone={() => setRenaming(false)} />}
      {line && <p className={cx(text.m, styles.error)} role="alert">{line}</p>}
    </li>
  );
}

/** Rename: the name as a field in place, with Save and Cancel. A path's name is 1 to 40 characters and no other path's. */
function Rename({ travel: t, site, onDone }: { travel: Travel; site: Site; onDone: () => void }) {
  const open = useSubjectOf(['travel'], 'Rename');
  const [name, setName] = useState(t.name);
  const [line, setLine] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bad = checkName(name, t.id, site.travels ?? []);
  const save = () => {
    setBusy(true);
    void act('travel.rename', { travel: open.id, name: name.trim() }).outcome.then((out) => {
      setBusy(false);
      const why = said(out);
      if (why) setLine(why);
      else onDone();
    });
  };
  return (
    <div className={styles.rename}>
      <TextField label={`${t.name}: its new name`} value={name} onChange={setName} error={name === t.name ? null : bad} />
      <ButtonRow>
        <Button tone="gray" size="sm" disabled={name.trim() === t.name ? 'It already has that name.' : bad} busy={busy} onPress={save}>Save</Button>
        <Button tone="quiet" size="sm" onPress={onDone}>Cancel</Button>
      </ButtonRow>
      <p className={cx(text.m, styles.note)}>No look changes. Undo puts the old name back.</p>
      {line && <p className={cx(text.m, styles.error)} role="alert">{line}</p>}
    </div>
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
  const { pv, error } = usePathView(draft ? { def: draft.def ?? {} } : { path: t.id }, site.gen);
  const parts = travelParts({ site, health: null, progress: null, colors, geometry: stage?.geometry() ?? null, path: t, pv, pathError: error });
  const lock = lockedFor();
  const box = useRef<HTMLElement | null>(null);
  const moved = !!draft;
  const savedAt = t.handle.start?.at ?? null;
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
          keysLabel="Ctrl and an arrow turn the picture. The path's handle takes the arrow keys."
          onReady={setStage}
          onOverlay={setOverlay}
          overlay={(project) => {
            const el = box.current?.querySelector('canvas');
            const a: OverlayArgs = { project, position: stage?.position ?? null, box: { w: el?.clientWidth ?? 0, h: el?.clientHeight ?? 0 }, pointed: null, noWords: true };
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
          <Handles key={`${open.id}|${t.kind}`} el={overlay} stage={stage} def={def} nodes={site.nodes ?? []} set={set} disabled={lock} speed={null} gen={site.gen} cue={false} labels={false} />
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
            <p className={cx(text.m, styles.note)}>{error ?? 'Reading the path…'}</p>
          )}
        </div>
        {set.said && <p className={cx(text.m, styles.error)} role="alert">{set.said}</p>}
      </section>
      <Panel site={site} travel={t} draft={draft} uses={uses} idle={set.idle()} pvStrips={pv ? (pv.strips ?? []).length : null} />
    </>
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
function Panel({ site, travel: t, draft, uses, idle, pvStrips }: { site: Site; travel: Travel; draft: PathDraft | undefined; uses: readonly Use[]; idle: boolean; pvStrips: number | null }) {
  const open = useSubjectOf(['travel'], 'Panel');
  const [renaming, setRenaming] = useState(false);
  const [asking, setAsking] = useState<'save' | 'delete' | 'restore' | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Another path, or the draft gone: no question stands.
  useEffect(() => setAsking(null), [draft?.base, t.version]);
  const moved = !!draft;
  const other = changedOnAnother(draft, t);
  const held = saveTravelHeld({ pending: false }, idle, lockedFor());
  const end = (name: string, sent: { outcome: Promise<Outcome> }) => {
    setBusy(name);
    void ending(sent.outcome).then((out) => {
      setBusy(null);
      const why = said(out);
      setLine(why);
      if (!why) {
        setAsking(null);
        setNewName(null);
      }
    });
  };
  const save = (confirm: boolean) => {
    if (!draft) return;
    end('save', act('travel.save', { travel: open.id, def: draft.def ?? {}, version: draft.base, ends: open.id }, confirm ? { confirm: true } : {}));
  };
  const saveAsNew = () => {
    if (!draft || newName === null) return;
    end('new', act('travel.save', { name: newName.trim(), def: draft.def ?? {}, ends: open.id }));
  };
  const q: Question | null = asking === 'save' ? saveQuestion(t.kind, uses) : asking === 'delete' ? deleteQuestion(uses) : asking === 'restore' ? restoreQuestion(uses) : null;
  const ask = (what: 'save' | 'delete' | 'restore') => {
    setLine(null);
    const question = what === 'save' ? saveQuestion(t.kind, uses) : what === 'delete' ? deleteQuestion(uses) : restoreQuestion(uses);
    if (question) return setAsking(what);
    if (what === 'save') save(false);
    if (what === 'delete') end('delete', act('travel.delete', { travel: open.id, version: t.version, ends: open.id }));
    if (what === 'restore') end('restore', act('travel.restore', { travel: open.id, version: t.version, ends: open.id }));
  };
  const yes = () => {
    if (asking === 'save') save(true);
    if (asking === 'delete') end('delete', act('travel.delete', { travel: open.id, version: t.version, ends: open.id }, { confirm: true }));
    if (asking === 'restore') end('restore', act('travel.restore', { travel: open.id, version: t.version, ends: open.id }, { confirm: true }));
  };
  const taken = (site.travels ?? []).map((x) => x.name);
  const nameBad = newName === null ? null : checkName(newName, '', site.travels ?? []);
  return (
    <section className={styles.panel} aria-label="The path">
      <div className={styles.panelHead}>
        <span className={text.cap}>Path</span>
        <div className={styles.nameRow}>
          <h2 className={cx(text.d2, styles.pathName)}>{t.name}</h2>
          {!renaming && <Button tone="gray" size="sm" onPress={() => setRenaming(true)}>Rename</Button>}
        </div>
        {renaming && <Rename travel={t} site={site} onDone={() => setRenaming(false)} />}
      </div>
      <dl className={cx(text.m, styles.facts)}>
        <div><dt>Travels</dt><dd><Icon name={PATH_ICON[t.kind] ?? 'travel-route'} size={18} />{(HOW as Record<string, string>)[t.kind] ?? t.kind}</dd></div>
        {reach(t) && <div><dt>{t.kind === 'radial' ? 'Farthest light' : t.kind === 'axis' ? 'Across' : t.kind === 'angular' || (t.kind === 'route' && t.handle.closed) ? 'One lap' : 'Length'}</dt><dd>{reach(t)}</dd></div>}
        {pvStrips !== null && <div><dt>Reaches</dt><dd>{pvStrips === (site.strips ?? []).length ? `All ${count(pvStrips)} strips` : `${count(pvStrips)} of ${count((site.strips ?? []).length)} strips`}</dd></div>}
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
        <div className={cx(styles.question, q?.warm && styles.warm)} data-question={asking ?? 'moved'}>
          {other && <p className={cx(text.b)} data-changed-elsewhere>Changed on another screen. Save keeps this screen’s; Discard keeps the other’s.</p>}
          {q ? (
            <>
              <p className={cx(text.b)}>{q.title}</p>
              <p className={cx(text.m)}>{q.text}</p>
              <div className={styles.answers}>
                <Button tone={q.warm ? 'primary' : 'gray'} changesLights={q.warm} busy={busy === 'save'} disabled={held} onPress={yes}>{q.yes}</Button>
                {asking === 'save' && newName === null && <Button tone="gray" onPress={() => setNewName(nextName(t.name, taken))}>Save as a new path</Button>}
                <Button tone="quiet" busy={busy === 'discard'} onPress={() => end('discard', act('travel.discard', { travel: open.id }))}>Discard</Button>
              </div>
            </>
          ) : (
            <>
              <p className={cx(text.m)}>Moved on this screen only. No look changes until it is saved.</p>
              <div className={styles.answers}>
                <Button tone="gray" busy={busy === 'save'} disabled={held} onPress={() => ask('save')}>Save</Button>
                <Button tone="quiet" busy={busy === 'discard'} onPress={() => end('discard', act('travel.discard', { travel: open.id }))}>Discard</Button>
              </div>
            </>
          )}
          {newName !== null && (
            <div className={styles.rename}>
              <TextField label="The new path's name" showLabel value={newName} onChange={setNewName} error={nameBad} />
              <ButtonRow>
                <Button tone="gray" size="sm" disabled={nameBad} busy={busy === 'new'} onPress={saveAsNew}>Save as a new path</Button>
                <Button tone="quiet" size="sm" onPress={() => setNewName(null)}>Cancel</Button>
              </ButtonRow>
              <p className={cx(text.m, styles.note)}>The looks keep the path as it is saved; no light changes.</p>
            </div>
          )}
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
      {line && <p className={cx(text.m, styles.error)} role="alert">{line}</p>}
      <div className={styles.panelFoot}>
        <ButtonRow>
          <Button tone="gray" onPress={() => void act('travel.duplicate', { travel: open.id }).outcome.then((out) => setLine(said(out)))}>Duplicate</Button>
          {t.source === 'saved' && <Button tone="gray" busy={busy === 'delete'} onPress={() => ask('delete')}>Delete</Button>}
          {t.changed_here && <Button tone="gray" busy={busy === 'restore'} onPress={() => ask('restore')}>Restore original</Button>}
        </ButtonRow>
        {t.source !== 'saved' && <p className={cx(text.m, styles.note)}>It comes from the config files, so it can’t be deleted here.</p>}
      </div>
    </section>
  );
}
