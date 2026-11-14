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
import type { Values } from '../api/sender.ts';
import type { Site } from '../api/types.gen.ts';
import type { StageAPI } from '../app/HouseStage.tsx';
import { Button } from '../kit/Button.tsx';
import { ChoiceList } from '../kit/ChoiceList.tsx';
import { TravelTiles, Token } from '../kit/Settings.tsx';
import { TextField } from '../kit/TextField.tsx';
import type { Phase } from '../kit/useSetting.ts';
import { TRAVEL_ICON, travelTiles } from '../phone/adjust.ts';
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
  /** The try-on item to save a travel from (the look, once this screen has it as a try-on); null for a look not yet changed. */
  item: string | null;
  /** The look is a show: its cues travel their own ways, and it has no Travels. */
  show: boolean;
  /** The panel's one sender. */
  set: (values: Values, phase: Phase) => void;
  disabled: string | null;
  /** The house's overlay and what the picture can be asked (null until the picture is drawn). */
  house: { el: HTMLElement | null; stage: StageAPI | null };
  /** The panel's subject's key: another look is another instance of the handles (decision 31). */
  subject: string;
  /** Open the list of saved travels. */
  onChoose: () => void;
}

export function PanelTravel({ site, values, effective, item, show, set, disabled, house, subject, onChoose }: PanelTravelProps) {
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
  const tiles = travelTiles(travels, t.saved?.id ?? '', site.default_travel);
  const speed = ((v: unknown) => (typeof v === 'number' ? `${v} m/s` : typeof v === 'string' && v ? v : null))(values.speed);
  const geometry = house.stage?.geometry() ?? null;
  const lights = geometry ? { count: geometry.count, positions: geometry.positions, strip: geometry.strip } : null;

  const save = () => {
    const n = (naming ?? '').trim();
    if (!n) {
      setError(WORDS.needName);
      return;
    }
    if (!def || !item) return;
    setBusy(true);
    setError(null);
    void act('travel.save', { name: n, def: def as Record<string, unknown>, item }).outcome.then((out) => {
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
          <span data-travel-name>{t.saved ? t.saved.name : t.moved ? WORDS.movedHere : WORDS.placeOwn}</span>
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
      {t.moved && (
        <div className={styles.travelMoved} data-travel-moved>
          <p className={cx(text.m, styles.line)}>{WORDS.movedHere}</p>
          {naming === null ? (
            <Button tone="quiet" size="sm" disabled={item ? disabled : WORDS.waitForChange} onPress={() => setNaming('')}>
              {WORDS.saveTravel}
            </Button>
          ) : (
            <div className={styles.travelSave}>
              <TextField label={WORDS.saveTravelAs} showLabel value={naming} placeholder={WORDS.travelNamePlaceholder} onChange={setNaming} error={error} />
              <span className={styles.buttons}>
                <Button tone="quiet" size="sm" onPress={() => setNaming(null)}>
                  {WORDS.cancel}
                </Button>
                <Button tone="primary" size="sm" busy={busy} disabled={busy ? null : disabled} onPress={save}>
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
        // One instance per look and kind of travel (decision 31): another look, or another kind, remounts it.
        <Handles key={`${subject}|${kind}`} el={house.el} stage={house.stage} def={def} nodes={site.nodes ?? []} set={set} disabled={disabled} speed={speed} />
      )}
    </div>
  );
}
