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
// Changes go out through set, as the settings list's do.

import { useState } from 'react';
import type { Palette, Setting, Travel } from '../api/types.gen.ts';
import { DARK } from '../kit/ledColor.ts';
import { HeldValue } from '../kit/useHeldValue.ts';
import { Bands } from '../kit/Bands.tsx';
import { ChoiceList } from '../kit/ChoiceList.tsx';
import { ColorEditor, onScreenColor } from '../kit/ColorEditor.tsx';
import { PaletteList, loadFavorites, saveFavorites } from '../kit/PaletteList.tsx';
import { Ribbon } from '../kit/Ribbon.tsx';
import { SeeThrough } from '../kit/SeeThrough.tsx';
import { ListEditor, SettingRow } from '../kit/SettingsColumn.tsx';
import { fromColors, readBands, setColor, writeBands } from '../kit/bands.ts';
import { read, type Row } from '../kit/settings.ts';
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
  set: (values: Record<string, unknown>, end: boolean) => void;
  /** A band's Change color: open Color for band i. */
  onRecolor: (i: number) => void;
}

export function SettingEditor({ row, values, schema, perMeter, palettes, travels, reading, band, set: onSet, onRecolor }: SettingEditorProps) {
  const [favorites, setFavorites] = useState(loadFavorites);
  const bandAt = band;
  const v = read(row, values, schema, perMeter);
  const set = (value: unknown, end: boolean) => onSet({ [row.key]: value }, end);
  const common = { changesLights: true as const };
  let body;
  switch (row.kind) {
    case 'color': {
      body = (
        <HeldValue server={v.kind === 'text' ? v.value : DARK}>
          {(h) => (
            <ColorEditor
              value={h.value}
              strip={<Ribbon colors={[onScreenColor(h.value)]} height={30} fill />}
              onChange={(c) => {
                h.move(c);
                set(c, false);
              }}
              onChangeEnd={(c) => {
                h.end();
                set(c, true);
              }}
              {...common}
            />
          )}
        </HeldValue>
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
          <HeldValue server={bands[bandAt].color}>
            {(h) => (
              <ColorEditor
                value={h.value}
                strip={<Ribbon colors={[onScreenColor(h.value)]} height={30} fill />}
                onChange={(c) => {
                  h.move(c);
                  set(write(setColor(bands, bandAt, c)), false);
                }}
                onChangeEnd={(c) => {
                  h.end();
                  set(write(setColor(bands, bandAt, c)), true);
                }}
                {...common}
              />
            )}
          </HeldValue>
        );
        break;
      }
      body = (
        <HeldValue server={bands}>
          {(h) => (
            <Bands
              bands={h.value}
              widths={widths}
              perMeter={perMeter}
              onChange={(b, end) => {
                if (end) h.end();
                else h.move(b);
                set(write(b), end);
              }}
              onRecolor={onRecolor}
              {...common}
            />
          )}
        </HeldValue>
      );
      break;
    }
    case 'palette':
      body = (
        <PaletteList
          label={row.label}
          palettes={palettes ?? []}
          value={v.kind === 'text' ? v.value : ''}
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
    case 'travel':
      body = (
        <ChoiceList
          label={row.label}
          rows={[{ id: '', name: "The place's own", says: 'The travel set for where the look is' }, ...(travels ?? []).map((t) => ({ id: t.id, name: t.name }))]}
          value={v.kind === 'text' ? v.value : ''}
          onChange={(x) => set(x === '' ? null : x, true)}
          {...common}
        />
      );
      break;
    case 'seeThrough': {
      const prefix = row.key.slice(0, -'see-through'.length);
      body =
        v.kind === 'seeThrough' ? (
          <HeldValue server={{ blend: v.blend, opacity: v.opacity }}>
            {(h) => (
              <SeeThrough
                blend={h.value.blend}
                opacity={h.value.opacity}
                reading={reading(prefix)}
                onChange={(w, end) => {
                  if (end) h.end();
                  else h.move(w);
                  onSet({ [prefix + 'blend']: w.blend, [prefix + 'opacity']: w.opacity }, end);
                }}
                {...common}
              />
            )}
          </HeldValue>
        ) : null;
      break;
    }
    case 'list':
      body = <ListEditor row={row} raw={v.kind === 'list' ? v.value : []} palettes={palettes ?? []} travels={travels ?? []} perMeter={perMeter} onSet={onSet} {...common} />;
      break;
    default:
      body = <SettingRow row={row} values={values} schema={schema} perMeter={perMeter} palettes={palettes ?? []} travels={travels ?? []} onSet={onSet} {...common} />;
  }
  return body;
}
