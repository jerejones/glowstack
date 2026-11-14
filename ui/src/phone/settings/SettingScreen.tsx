// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One setting of a look that is on, on a screen of its own
// (look/{id}/setting?name=…): what a row of More settings opens. Each
// opens over the screen it came from and closes with the down arrow.
//
//   a color             Color (p-color): the color as the lights will make
//                       it, its name, the swatches, the wheel, warm white
//   a list of bands     Bands (p-bands); a band's Change color opens Color
//                       for that band (&band=2)
//   a list of colors    the same screen without widths
//   a palette           the palette list, favorites first, as its own sheet
//   one of more than    the list of rows, each with what it does
//   four, a travel
//   See-through         the list and "This look" under it
//   a list of parts     each part's settings (a firework's centers)
//
// Changes go to the house as they are made (useLookEdit).

import { DARK } from '../../kit/ledColor.ts';
import { HeldValue, type Phase } from '../../kit/useHeldValue.ts';
import { useState } from 'react';
import { navigate } from '../../app/router.ts';
import { settingTitle } from '../../app/routes.ts';
import { Bands } from '../../kit/Bands.tsx';
import { ChoiceList } from '../../kit/ChoiceList.tsx';
import { ColorEditor, onScreenColor } from '../../kit/ColorEditor.tsx';
import { PaletteList, loadFavorites, saveFavorites } from '../../kit/PaletteList.tsx';
import { Ribbon } from '../../kit/Ribbon.tsx';
import { SeeThrough } from '../../kit/SeeThrough.tsx';
import { ListEditor, SettingRow, errorFor } from '../../kit/SettingsColumn.tsx';
import { fromColors, readBands, setColor, writeBands } from '../../kit/bands.ts';
import { read, sections, type Row } from '../../kit/settings.ts';
import { Frame, Gone, TryGone, Waiting } from './Frame.tsx';
import { TryStrip } from './TryStrip.tsx';
import { useLookScreen, type LookScreen } from './useLookScreen.ts';
import { useTryScreen, type TryScreen } from './useTryScreen.ts';
import { placesOf, type Subject } from './subject.ts';
import styles from './SettingScreen.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';


export default function SettingScreen({ id, name, band }: { id: string; name: string; band?: string | undefined }) {
  return <SettingBody d={useLookScreen(id)} subject={{ kind: 'look', id }} name={name} band={band} />;
}

/** TrySettingScreen is a setting's own screen for a sentence of this screen's try-on: the cool context, nothing sent to the house. */
export function TrySettingScreen({ item, name, band }: { item?: string | undefined; name: string; band?: string | undefined }) {
  const d = useTryScreen(item);
  return <SettingBody d={d} subject={{ kind: 'try', item: d.item }} name={name} band={band} />;
}

function SettingBody({ d, subject, name, band }: { d: LookScreen | TryScreen; subject: Subject; name: string; band?: string | undefined }) {
  const [favorites, setFavorites] = useState(loadFavorites);
  const cool = subject.kind === 'try';
  const title = settingTitle(name, band);
  if (d.look === null) return cool ? <TryGone title={title} /> : <Gone />;
  const at = placesOf(subject);
  const more = at.more;
  const bandAt = band === undefined ? null : Number(band);
  const back = bandAt !== null ? at.setting(name) : more;
  if (d.look === undefined || !d.site || !d.pattern || d.perMeter === null)
    return (
      <Frame title={title} look={d.look?.name ?? ''} back={back} cool={cool}>
        <Waiting failed={d.siteFailed} retry={d.retry} />
      </Frame>
    );
  const perMeter = d.perMeter;
  const rows = sections(d.look.name, d.pattern.settings ?? [], d.site.common_settings ?? []).flatMap((s) => s.rows);
  const row: Row | undefined = rows.find((r) => r.key === name);
  if (!row)
    return (
      <Frame title={title} look={d.look.name} back={more} cool={cool}>
        <p className={cx(text.b, styles.line)}>{d.look.name} has no setting by that name.</p>
      </Frame>
    );
  const v = read(row, d.values, d.schema, perMeter);
  const error = errorFor(d.errors, row);
  const set = (value: unknown, end: Phase) => d.set({ [row.key]: value }, end);
  const common = { changesLights: true as const };

  let body;
  switch (row.kind) {
    case 'color': {
      body = (
        <HeldValue server={v.kind === 'text' ? v.value : DARK} send={set}>
          {(h) => <ColorEditor value={h.value} strip={<Ribbon colors={[onScreenColor(h.value)]} height={30} fill />} onChange={h.move} onChangeEnd={h.end} onChangeCancel={h.cancel} {...common} />}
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
          <HeldValue server={bands[bandAt].color} send={(c: string, phase: Phase) => set(write(setColor(bands, bandAt, c)), phase)}>
            {(h) => <ColorEditor value={h.value} strip={<Ribbon colors={[onScreenColor(h.value)]} height={30} fill />} onChange={h.move} onChangeEnd={h.end} onChangeCancel={h.cancel} {...common} />}
          </HeldValue>
        );
        break;
      }
      body = (
        <HeldValue server={bands} send={(b: typeof bands, phase: Phase) => set(write(b), phase)}>
          {(h) => (
            <Bands
              bands={h.value}
              widths={widths}
              perMeter={perMeter}
              onChange={(b, end) => (end ? h.end(b) : h.move(b))}
              onChangeCancel={h.cancel}
              onRecolor={(i) => navigate(at.setting(name, i))}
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
          palettes={d.site.palettes ?? []}
          value={v.kind === 'text' ? v.value : ''}
          own={v.kind === 'stops' ? v.stops : undefined}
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
          rows={[{ id: '', name: "The place's own", says: 'The travel set for where the look is' }, ...(d.site.travels ?? []).map((t) => ({ id: t.id, name: t.name }))]}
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
          <HeldValue server={{ blend: v.blend, opacity: v.opacity }} send={(w: { blend: string; opacity: number }, phase: Phase) => d.set({ [prefix + 'blend']: w.blend, [prefix + 'opacity']: w.opacity }, phase)}>
            {(h) => (
              <SeeThrough
                blend={h.value.blend}
                opacity={h.value.opacity}
                reading={d.reading(prefix)}
                onChange={(w, end) => (end ? h.end(w) : h.move(w))}
                onChangeCancel={h.cancel}
                {...common}
              />
            )}
          </HeldValue>
        ) : null;
      break;
    }
    case 'list':
      body = <ListEditor row={row} raw={v.kind === 'list' ? v.value : []} palettes={d.site.palettes ?? []} travels={d.site.travels ?? []} perMeter={perMeter} onSet={d.set} {...common} />;
      break;
    default:
      body = <SettingRow row={row} values={d.values} schema={d.schema} perMeter={perMeter} palettes={d.site.palettes ?? []} travels={d.site.travels ?? []} onSet={d.set} {...common} />;
  }
  // Color and Bands draw the look themselves, at the top: a sheet never has two strips.
  const strip = 'spans' in d.look && !['color', 'bands', 'colors'].includes(row.kind) ? <TryStrip spans={d.look.spans} /> : null;
  return (
    <Frame title={title} look={d.look.name} back={back} cool={cool} strip={strip}>
      {body}
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
    </Frame>
  );
}
