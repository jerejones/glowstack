// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One setting of a look, opened by itself: what a row of the settings
// list opens, on the phone as its own screen (phone/settings/SettingScreen)
// and at a desk in the settings panel (studio/Panel). One editor for both.
//
//   a color             Color (p-color): the color as the lights will make
//                       it, its name, the swatches, the wheel, warm white
//   a list of bands     Bands (p-bands); a band's Change color opens Color
//                       for that band (band)
//   a list of colors    the same without widths
//   a palette           the palette list, favorites first
//   one of more than    the list of rows, each with what it does
//   four, a travel
//   See-through         the list and "This look" under it
//   a list of parts     each part's settings (a firework's centers)
//
// Changes go out through set, as the settings list's do: a control's
// press feeds its setting (kit/setting.ts, decision 29), which sends.

import { useState } from 'react';
import type { Palette, Setting, Travel } from '../api/types.gen.ts';
import { DARK } from '../kit/ledColor.ts';
import { SettingValue, type Phase } from '../kit/useSetting.ts';
import { memberKey, type WholeList as Whole } from '../kit/members.ts';
import { WholeList } from '../kit/WholeList.tsx';
import { Bands } from '../kit/Bands.tsx';
import { ChoiceList } from '../kit/ChoiceList.tsx';
import { ColorEditor, onScreenColor } from '../kit/ColorEditor.tsx';
import { PaletteList, loadFavorites, saveFavorites } from '../kit/PaletteList.tsx';
import { Ribbon } from '../kit/Ribbon.tsx';
import { SeeThrough } from '../kit/SeeThrough.tsx';
import { ListEditor, SettingRow, lookColorsAt } from '../kit/SettingsColumn.tsx';
import { fromColors, readBands, setColor, writeBands } from '../kit/bands.ts';
import { read, type Row } from '../kit/settings.ts';
import { humanize } from '../kit/labels.ts';
import { motionOf } from '../kit/travels.ts';
import type { Reading } from '../kit/seeThrough.ts';

export interface SettingEditorProps {
  row: Row;
  values: Readonly<Record<string, unknown>>;
  schema: readonly Setting[];
  perMeter: number;
  palettes: readonly Palette[];
  travels: readonly Travel[];
  reading: (prefix: string) => Reading;
  /** The band whose color is open, or null for the whole list. */
  band: number | null;
  set: (values: Record<string, unknown>, end: Phase) => void;
  /** A band's Change color: open Color for band i. */
  onRecolor: (i: number) => void;
  /** Why its controls cannot act now (a try-on's lock, app/lock.ts), or null: they are inert, and a press under way ends. */
  disabled?: string | null | undefined;
}

/** The list's row for a travel moved by hand: not a travel's id (those are the site's words, never this). */
const OWN_TRAVEL = '\u0000own';

/** isOwnTravel says a look's travel is its own (an inline mapping), moved by hand and not saved. */
export function isOwnTravel(v: unknown): boolean {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** sent records a whole list this editor is sending, so its echo is not another hand's; a claim or a cancel sends none. */
function sent<L>(w: Whole, phase: Phase, list: L): L {
  if (phase === true || phase === false) w.sent(list);
  return list;
}

export function SettingEditor({ row, values, schema, perMeter, palettes, travels, reading, band, set: onSet, onRecolor, disabled = null }: SettingEditorProps) {
  const [favorites, setFavorites] = useState(loadFavorites);
  const bandAt = band;
  const v = read(row, values, schema, perMeter);
  const set = (value: unknown, end: Phase) => onSet({ [row.key]: value }, end);
  const common = { changesLights: true as const, disabled };
  let body;
  switch (row.kind) {
    case 'color': {
      body = (
        <SettingValue server={v.kind === 'text' ? v.value : DARK} send={set}>
          {(h) => <ColorEditor value={h.value} strip={<Ribbon colors={[onScreenColor(h.value)]} height={30} fill />} setting={h} {...common} />}
        </SettingValue>
      );
      break;
    }
    case 'bands':
    case 'colors': {
      const raw = v.kind === 'list' ? v.value : [];
      const widths = row.kind === 'bands';
      const r = widths ? readBands(raw, perMeter) : null;
      const bands = r?.bands ?? fromColors(raw) ?? [];
      const write = (b: typeof bands) => (widths && r ? writeBands(b, perMeter, r.form) : b.map((x) => x.color));
      if (bandAt !== null && bands[bandAt]) {
        body = (
          // A band is a position in a list written whole (decision 31, kit/members.ts): another length is another
          // editor, and another hand's list under a live drag ends it and remounts the editor (WholeList).
          <WholeList list={raw}>
            {(w, holding) => (
              <SettingValue key={memberKey(0, bands.length, bandAt)} server={bands[bandAt]?.color ?? DARK} send={(c: string, phase: Phase) => set(sent(w, phase, write(setColor(bands, bandAt, c))), phase)}>
                {(h) => {
                  holding.current = () => h.active;
                  return <ColorEditor value={h.value} strip={<Ribbon colors={[onScreenColor(h.value)]} height={30} fill />} setting={h} {...common} />;
                }}
              </SettingValue>
            )}
          </WholeList>
        );
        break;
      }
      body = (
        // The membership boundary on the server's list, outside the held value (decision 31's addendum, item 3): another
        // hand's list under a live drag or hold ends it and remounts the whole editor, strip and rows.
        <WholeList list={raw}>
          {(w, holding) => (
            <SettingValue server={bands} send={(b: typeof bands, phase: Phase) => set(sent(w, phase, write(b)), phase)}>
              {(h) => {
                holding.current = () => h.active;
                return <Bands bands={h.value} widths={widths} perMeter={perMeter} setting={h} onRecolor={onRecolor} {...common} />;
              }}
            </SettingValue>
          )}
        </WholeList>
      );
      break;
    }
    case 'palette':
      body = (
        <PaletteList
          label={row.label}
          palettes={palettes}
          value={v.kind === 'text' ? v.value : ''}
          own={v.kind === 'stops' ? v.stops : undefined}
          lookColors={lookColorsAt(values, row.key)}
          favorites={favorites}
          onChange={(p) => set(p, true)}
          onFavorite={(p, on) => {
            const f = new Set(favorites);
            if (on) f.add(p);
            else f.delete(p);
            setFavorites(f);
            saveFavorites(f);
          }}
          {...common}
        />
      );
      break;
    case 'choices':
      body = <ChoiceList label={row.label} rows={(row.options ?? []).map((o) => ({ id: o.id, name: o.label, says: o.says }))} value={v.kind === 'text' ? v.value : ''} onChange={(x) => set(x, true)} {...common} />;
      break;
    case 'travel': {
      // The list ticks what the look follows (S41): a travel moved by hand (an inline mapping) is its own row, ticked,
      // and choosing it again changes nothing. Each saved travel says how it moves (S25).
      const own = isOwnTravel(values[row.key]);
      body = (
        <ChoiceList
          label={row.label}
          rows={[
            ...(own ? [{ id: OWN_TRAVEL, name: 'Moved by hand', says: 'Its own travel, not saved' }] : []),
            { id: '', name: "The place's own", says: 'The travel set for where the look is' },
            ...travels.map((t) => ({ id: t.id, name: t.name, says: motionOf(t.kind, t.def, humanize) })),
          ]}
          value={own ? OWN_TRAVEL : v.kind === 'text' ? v.value : ''}
          onChange={(x) => {
            if (x !== OWN_TRAVEL) set(x === '' ? null : x, true);
          }}
          {...common}
        />
      );
      break;
    }
    case 'seeThrough': {
      const prefix = row.key.slice(0, -'see-through'.length);
      body =
        v.kind === 'seeThrough' ? (
          <SettingValue server={{ blend: v.blend, opacity: v.opacity }} send={(w: { blend: string; opacity: number }, phase: Phase) => onSet({ [prefix + 'blend']: w.blend, [prefix + 'opacity']: w.opacity }, phase)}>
            {(h) => (
              <SeeThrough
                blend={h.value.blend}
                opacity={h.value.opacity}
                reading={reading(prefix)}
                setting={h}
                {...common}
              />
            )}
          </SettingValue>
        ) : null;
      break;
    }
    case 'list':
      body = <ListEditor row={row} raw={v.kind === 'list' ? v.value : []} palettes={palettes} travels={travels} perMeter={perMeter} onSet={onSet} {...common} />;
      break;
    default:
      body = <SettingRow row={row} values={values} schema={schema} perMeter={perMeter} palettes={palettes} travels={travels} onSet={onSet} {...common} />;
  }
  return body;
}
