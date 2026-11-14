// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The panel's Travels (d-travel, slice D6): the six ways a pattern travels
// as tiles (one tile chooses the house's travel of that kind), the travel's
// name, and its handles on the house (Handles.tsx). A handle turned makes
// the look carry a travel of its own, not saved (an inline mapping in its
// settings, a private change of the try-on): the panel says "Moved on this
// screen only" and offers Save this travel, which names it and keeps it
// with the house's travels (travel.save, a completed action that writes a
// file the app keeps; E4). The look then travels along the saved travel,
// in the same change, and the travel is in every screen's list, the
// phone's included.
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
import { TRAVEL_ICON } from '../phone/adjust.ts';
import { deskTiles } from './deskTiles.ts';
import { Handles } from './Handles.tsx';
import { addStrip, dropLast, isPath, kindOf, stripEnds, travelOf } from './handles.ts';
import { WORDS } from './words.ts';
import styles from './Panel.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export interface PanelTravelProps {
  site: Site;
  /** The look's values as the server has them (its `mapping` among them). */
  values: Record<string, unknown>;
  /** The saved travel it moves along when it names none (its place's), as the server says. */
  effective: string;
  /** The look is this screen's try-on (a new look, or a look on the house once its first change made the edit): only then is there a travel to save. */
  tried: boolean;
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
  /** Open the list of saved travels. */
  onChoose: () => void;
}

export function PanelTravel({ site, values, effective, tried, show, set, version, refused, disabled, house, onChoose }: PanelTravelProps) {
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
  if (show) return null;
  const travels = site.travels ?? [];
  const t = travelOf(values.mapping, effective, travels);
  const def = t.def;
  const kind = def ? kindOf(def) : 'local';
  const icon = TRAVEL_ICON[(kind in TRAVEL_ICON ? kind : 'local') as keyof typeof TRAVEL_ICON];
  const tiles = deskTiles(travels, t.saved?.id ?? '', site.default_travel);
  const speed = ((v: unknown) => (typeof v === 'number' ? `${v} m/s` : typeof v === 'string' && v ? v : null))(values.speed);
  const geometry = house.stage?.geometry() ?? null;
  const lights = geometry ? { count: geometry.count, positions: geometry.positions, strip: geometry.strip } : null;

  // Save commits the travel shown: it waits while a change is unanswered or a released value still waits in the
  // sender (review 3, M2), as Put on does; it names the try-on's version shown, so a change landing between the press
  // and the write refuses it (decision 19). Nothing is queued to save later.
  const held = saveTravelHeld(edits, set.idle(), lock);
  const save = () => {
    const n = (naming ?? '').trim();
    if (!n) {
      setError(WORDS.needName);
      return;
    }
    if (!def || !item) return;
    const now = saveTravelHeld(edits, set.idle(), lockedFor());
    if (now) {
      setError(now);
      return;
    }
    setBusy(true);
    setError(null);
    void act('travel.save', { name: n, def: def as Record<string, unknown>, item, expect: version }).outcome.then((out) => {
      setBusy(false);
      if (out.kind === 'done') setNaming(null);
      else setError(out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : out.text) : out.kind === 'restarted' ? WORDS.restartedPending : WORDS.saveUnconfirmed);
    });
  };

  return (
    <div className={styles.group} data-setting="mapping" data-travel={t.saved?.id ?? 'here'}>
      <div className={styles.travelHead}>
        <h3 className={cx(text.h, styles.travelTitle)}>{WORDS.travels}</h3>
        <Token disabled={disabled} reasonElsewhere onPress={onChoose}>
          <span data-travel-name>{t.saved ? t.saved.name : t.moved ? WORDS.movedHere : t.gone ? WORDS.travelGone(humanize(t.gone)) : WORDS.placeOwn}</span>
        </Token>
      </div>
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
      {t.moved && (
        <div className={styles.travelMoved} data-travel-moved>
          <p className={cx(text.m, styles.line)}>{WORDS.movedHere}</p>
          {naming === null ? (
            <Button tone="quiet" size="sm" disabled={item ? (disabled ?? held) : WORDS.waitForChange} onPress={() => setNaming('')}>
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
            <Button tone="quiet" size="sm" disabled={disabled ?? (lights ? null : WORDS.waitForChange)} onPress={() => setAdding((a) => !a)}>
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
      {def && isPath(def) && house.el && house.stage && (
        // Under the panel's subject (another look is another panel, decision 31); another kind of travel is another
        // handle, remounted.
        <Handles key={kind} el={house.el} stage={house.stage} def={def} nodes={site.nodes ?? []} set={set} disabled={disabled} speed={speed} gen={site.gen} />
      )}
    </div>
  );
}
