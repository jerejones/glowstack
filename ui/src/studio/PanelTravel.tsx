// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The panel's Travels (d-travel, slice D6): the six ways a pattern travels
// as tiles (one tile chooses the house's travel of that kind), the travel's
// name, and its handles on the house (Handles.tsx). A handle turned makes
// the look carry a travel of its own, not saved (an inline mapping in its
// settings, a private change of the try-on): the panel says "Moved by
// hand", and under it where that is: on this screen only while it is a
// try-on, on the house once it was put on (travelSays.ts, S2). Save this
// travel names it and keeps it with the house's travels (travel.save, a
// completed action that writes a file the app keeps; E4). From a try-on,
// the look then travels along the saved travel, in the same change; from
// a look on the house, only the library changes (decision 17), and the
// panel says the look keeps its own copy. The travel is in every screen's
// list, the phone's included.
//
// A route is drawn by clicking strips on the house in order (the handles
// layer adds each); from the keyboard, Add a strip chooses one from the
// list, and Take the last strip off takes one back.

import { useState } from 'react';
import { act } from '../api/client.ts';
import type { Site } from '../api/types.gen.ts';
import type { StageAPI } from '../app/HouseStage.tsx';
import { Button } from '../kit/Button.tsx';
import { useSubjectOf } from '../kit/subject.ts';
import { humanize } from '../kit/labels.ts';
import { ChoiceList } from '../kit/ChoiceList.tsx';
import { TravelTiles, Token } from '../kit/Settings.tsx';
import { TextField } from '../kit/TextField.tsx';
import { saveTravelHeld, useEdits } from '../app/edits.ts';
import { lockedFor, useLock } from '../app/lock.ts';
import type { EditSet } from './useTryEdit.ts';
import { TRAVEL_ICON } from '../kit/travels.ts';
import { deskTiles } from './deskTiles.ts';
import { motionLine, travelSays } from './travelSays.ts';
import { motionOf } from '../kit/travels.ts';
import { placeFor } from './stack.ts';
import { Handles } from '../app/Handles.tsx';
import { addStrip, dropLast, isPath, kindOf, stripEnds, travelOf, type Spans } from '../app/handles.ts';
import { studio } from './state.ts';
import { WORDS } from './words.ts';
import styles from './Panel.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export interface PanelTravelProps {
  site: Site;
  /** The look's name, for what a save from the house says. */
  lookName: string;
  /** The look's values as the server has them (its `mapping` among them). */
  values: Record<string, unknown>;
  /** The saved travel it moves along when it names none (its place's), as the server says. */
  effective: string;
  /** The look is this screen's try-on (a new look, or a look on the house once its first change made the edit): only then is there a travel to save. */
  tried: boolean;
  /** The look's speed in the home unit's words (units.speedWords, as its setting says it: S15), or null. */
  speed: string | null;
  /** The look is a show: its cues travel their own ways, and it has no Travels. */
  show: boolean;
  /** The panel's one sender, and whether nothing of it waits. */
  set: EditSet;
  /** The try-on's version as shown, which Save names (decision 19). */
  version: string;
  /** Why the travel's last change was not done (the panel's sender's line for `mapping`), or none. */
  refused?: string | undefined;
  disabled: string | null;
  /** The house's overlay and what the picture can be asked (null until the picture is drawn). */
  house: { el: HTMLElement | null; stage: StageAPI | null };
  /** Whether its handles are drawn on the house: only while the panel's Travels group is open (FX13); true where no group says. */
  onHouse?: boolean;
  /** The lights the look's place covers: an upright sweep's arrow is drawn on them (FX2b, SB3). */
  covers?: Spans | null;
  /** Open the list of saved travels. */
  onChoose: () => void;
}

export function PanelTravel({ site, lookName, speed, values, effective, tried, show, set, version, refused, disabled, house, onHouse = true, covers = null, onChoose }: PanelTravelProps) {
  // The panel's subject (decision 31): the look on the house (its edit is item e<id>) or a new look's item. Save this
  // travel names that item, as the subject open here has it.
  const open = useSubjectOf(['edit', 'item'], 'PanelTravel');
  const item = tried ? (open.kind === 'edit' ? `e${open.id}` : open.id) : null;
  const edits = useEdits();
  const lock = useLock();
  const [naming, setNaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // A save from a look on the house: what was kept, said until the travel shown changes (local words, nothing sent).
  const [kept, setKept] = useState<{ name: string; def: string } | null>(null);
  if (show) return null;
  const travels = site.travels ?? [];
  const t = travelOf(values.mapping, effective, travels);
  const def = t.def;
  const kind = def ? kindOf(def) : 'local';
  const icon = TRAVEL_ICON[(kind in TRAVEL_ICON ? kind : 'local') as keyof typeof TRAVEL_ICON];
  const tiles = deskTiles(travels, t.saved?.id ?? '', site.default_travel);
  const says = travelSays(t, tried, { movedByHand: WORDS.movedByHand, movedScreenOnly: WORDS.movedScreenOnly, movedOnHouse: WORDS.movedOnHouse, placeOwn: WORDS.placeOwn, gone: (id) => WORDS.travelGone(humanize(id)) });
  const keptNow = kept && def && kept.def === JSON.stringify(def) ? kept.name : null;

  const geometry = house.stage?.geometry() ?? null;
  const lights = geometry ? { count: geometry.count, positions: geometry.positions, strip: geometry.strip } : null;

  // Save commits the travel shown: it waits while a change is unanswered or a released value still waits in the
  // sender (review 3, M2), as Put on does; from a try-on it names the try-on's version shown, so a change landing
  // between the press and the write refuses it (decision 19). Nothing is queued to save later. A look on the house
  // has no item to name: its save keeps the travel alone, and waits for nothing but this screen's own changes (S4).
  const held = saveTravelHeld(edits, set.idle(), lock);
  const save = () => {
    const n = (naming ?? '').trim();
    if (!n) {
      setError(WORDS.needName);
      return;
    }
    if (!def || says.save === null || (says.save === 'item' && !item)) return;
    const now = saveTravelHeld(edits, set.idle(), lockedFor());
    if (now) {
      setError(now);
      return;
    }
    setBusy(true);
    setError(null);
    const shownDef = JSON.stringify(def);
    const args = says.save === 'item' && item ? { name: n, def: def as Record<string, unknown>, item, expect: version } : { name: n, def: def as Record<string, unknown> };
    void act('travel.save', args).outcome.then((out) => {
      setBusy(false);
      if (out.kind === 'done') {
        setNaming(null);
        if (says.save === 'library') setKept({ name: n, def: shownDef });
      }
      else setError(out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : out.text) : out.kind === 'restarted' ? WORDS.restartedPending : WORDS.saveUnconfirmed);
    });
  };

  return (
    <div className={styles.group} data-setting="mapping" data-travel={t.saved?.id ?? 'here'}>
      <div className={styles.travelHead}>
        {/* A section of the panel, in its one section-heading style, as the look's own and Every look are (S45). */}
        <h3 className={cx(text.cap, styles.travelTitle)}>{WORDS.travels}</h3>
      </div>
      {/* The tiles first, then the travel's name and how it moves (FX2b-room, read 2): a tile pressed changes only words
          under it, so the tile under the hand never moves at a first change (a long name took two lines, a short one). */}
      <TravelTiles
        value={icon}
        missing={tiles.filter((x) => !x.travel).map((x) => x.icon)}
        changesLights
        disabled={disabled}
        onChange={(i) => {
          const pick = tiles.find((x) => x.icon === i)?.travel;
          if (pick && pick.id !== t.saved?.id) set({ mapping: pick.id }, true);
        }}
      />
      <div className={styles.travelName}>
        <Token disabled={disabled} reasonElsewhere onPress={onChoose}>
          {says.follows && <span className={styles.follows}>{WORDS.follows} </span>}
          <span data-travel-name>{says.name}</span>
        </Token>
      </div>
      {/* How the travel moves, under its token and not only in the list (FX2b, SB19): the list's own words. */}
      {def && (
        <p className={cx(text.m, styles.line, styles.travelMotion)} data-travel-motion>
          {motionLine(kind, motionOf(kind, def as Record<string, unknown>, humanize), t.moved)}
        </p>
      )}
      {/* A travel the look names that is no longer saved (review 3, S5): what it does now, as the engine draws it. */}
      {t.gone && (
        <p className={cx(text.m, styles.line, styles.travelNote)} data-travel-gone>
          {WORDS.travelGoneWhy}
        </p>
      )}
      {/* A travel with no handle says why (review 3, S2): the plan's own order, the wiring's, each strip by itself. */}
      {def && !isPath(def) && (
        <p className={cx(text.m, styles.line, styles.travelNote)} data-travel-no-handle>
          {WORDS.noHandle(kind)}
        </p>
      )}
      {/* A handle's change, or a tile's, refused: said here, with its fix, as the panel's other refusals are (review 3,
          M3); the handle shows the server's travel again, and a later change that is done clears this. */}
      {refused && (
        <p className={cx(text.m, styles.error, styles.travelError)} role="alert" data-travel-refused>
          {refused}
        </p>
      )}
      {says.where && (
        <div className={styles.travelMoved} data-travel-moved={says.where.tone}>
          <p className={cx(text.m, styles.line, says.where.tone === 'screen' && styles.lineScreen)} data-travel-where>
            {says.where.words}
          </p>
          {keptNow && naming === null && (
            <p className={cx(text.m, styles.line)} role="status" data-travel-kept>
              {WORDS.savedKeepsCopy(keptNow, lookName)}
            </p>
          )}
          {keptNow ? null : naming === null ? (
            <Button tone="quiet" size="sm" disabled={disabled ?? held} onPress={() => setNaming('')}>
              {WORDS.saveTravel}
            </Button>
          ) : (
            <div className={styles.travelSave}>
              <TextField label={WORDS.saveTravelAs} showLabel value={naming} placeholder={WORDS.travelNamePlaceholder} onChange={setNaming} error={error} />
              <span className={styles.buttons}>
                <Button tone="quiet" size="sm" onPress={() => setNaming(null)}>
                  {WORDS.cancel}
                </Button>
                <Button tone="primary" size="sm" busy={busy} disabled={busy ? null : (disabled ?? held)} onPress={save}>
                  {WORDS.save}
                </Button>
              </span>
            </div>
          )}
        </div>
      )}
      {kind === 'route' && def && (
        <div className={styles.travelRoute}>
          <p className={cx(text.m, styles.line)}>{WORDS.routeAdd}</p>
          <span className={styles.buttons}>
            <Button tone="quiet" size="sm" disabled={disabled ?? (lights ? null : WORDS.waitForPicture)} onPress={() => setAdding((a) => !a)}>
              {WORDS.routeAddStrip}
            </Button>
            <Button tone="quiet" size="sm" disabled={disabled ?? (dropLast(def) ? null : WORDS.routeShort)} onPress={() => {
              const next = dropLast(def);
              if (next) set({ mapping: next }, true);
            }}>
              {WORDS.routeDropLast}
            </Button>
          </span>
          {adding && lights && (
            <ChoiceList
              label={WORDS.routeAddStrip}
              rows={(site.strips ?? []).map((s, k) => ({ id: String(k), name: s.name }))}
              value=""
              changesLights
              disabled={disabled}
              onChange={(k) => {
                const e = stripEnds(lights, Number(k));
                if (e) set({ mapping: addStrip(def, e) }, true);
                setAdding(false);
              }}
            />
          )}
        </div>
      )}
      {onHouse && def && isPath(def) && house.el && house.stage && (
        // Under the panel's subject (another look is another panel, decision 31); another kind of travel is another
        // handle, remounted.
        <Handles key={kind} el={house.el} stage={house.stage} def={def} nodes={site.nodes ?? []} set={set} disabled={disabled} speed={speed} gen={site.gen} covers={covers} placeOf={(k) => { const p = placeFor(site, k); return p ? (site.places ?? []).find((x) => x.id === p)?.name ?? null : null; }} onLabelClick={() => studio.toTravels()} />
      )}
    </div>
  );
}
