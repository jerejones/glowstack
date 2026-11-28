// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// /kit's sections for the kinds of setting built with the screens that
// first use them (WP5): color and palette, bands, the dial and the other
// kinds, See-through, and the generated settings screen for every pattern
// of the site this page is served by. The "Resting" controls are live.
// Names are the fictional installation's.

import { led, DARK } from '../kit/ledColor.ts';
import { useEffect, useMemo, useState } from 'react';
import { Wheel } from '../kit/Wheel.tsx';
import type { Palette, Setting, Site } from '../api/types.gen.ts';
import { loadSite } from '../api/site.ts';
import { Bands, BandsStrip, BandRows } from '../kit/Bands.tsx';
import { Choice } from '../kit/Choice.tsx';
import { ChoiceList } from '../kit/ChoiceList.tsx';
import { ColorEditor, onScreenColor } from '../kit/ColorEditor.tsx';
import { Dial } from '../kit/Dial.tsx';
import { ListRow } from '../kit/ListRow.tsx';
import { PaletteList, loadFavorites, saveFavorites } from '../kit/PaletteList.tsx';
import { Ribbon } from '../kit/Ribbon.tsx';
import { SeeThrough } from '../kit/SeeThrough.tsx';
import { NumberEditor } from '../kit/Settings.tsx';
import { ListEditor, SettingsColumn } from '../kit/SettingsColumn.tsx';
import type { SendMeta } from '../kit/setting.ts';
import type { Phase } from '../kit/setting.ts';
import { Sheet } from '../kit/Sheet.tsx';
import { Slider } from '../kit/Slider.tsx';
import { Skeleton } from '../kit/Parts.tsx';
import { Switch } from '../kit/Switch.tsx';
import { Fed, heard, Section, States } from './KitParts.tsx';
import { fromColors, readBands, writeBands, type Band } from '../kit/bands.ts';
import { read, seconds, sections, type Row } from '../kit/settings.ts';
import s from './KitPage.module.css';
import text from '../styles/type.module.css';

const LOST = 'Lost touch with Glowstack';



/** A few palettes, as the site document gives them. */
const PALETTES: Palette[] = [
  { id: 'rainbow', name: 'Rainbow', stops: [{ at: 0, color: led(255, 0, 0) }, { at: 0.2, color: led(255, 208, 0) }, { at: 0.4, color: led(0, 255, 64) }, { at: 0.6, color: led(0, 192, 255) }, { at: 0.8, color: led(64, 0, 255) }, { at: 1, color: led(255, 0, 192) }] },
  { id: 'autumn', name: 'Autumn', stops: [{ at: 0, color: led(255, 128, 0) }, { at: 0.5, color: led(192, 32, 0) }, { at: 1, color: led(255, 176, 0) }] },
  { id: 'ember', name: 'Ember', stops: [{ at: 0, color: led(48, 0, 0) }, { at: 0.5, color: led(255, 48, 0) }, { at: 1, color: led(255, 176, 64) }] },
  { id: 'lagoon', name: 'Lagoon', stops: [{ at: 0, color: led(0, 48, 64) }, { at: 0.5, color: led(0, 192, 160) }, { at: 1, color: led(160, 255, 224) }] },
  { id: 'dusk', name: 'Dusk', stops: [{ at: 0, color: led(32, 0, 64) }, { at: 0.4, color: led(160, 32, 96) }, { at: 0.8, color: led(255, 128, 48) }] },
  // A long name: it wraps beside its strip and ends before its star.
  { id: 'tide', name: 'Slow tide under a violet evening sky', stops: [{ at: 0, color: led(0, 32, 96) }, { at: 0.5, color: led(96, 0, 160) }, { at: 1, color: led(255, 96, 160) }] },
];

const FIVE: Band[] = [
  { color: led(255, 96, 0), width: 24 },
  { color: DARK, width: 6 },
  { color: led(255, 176, 0), width: 18 },
  { color: DARK, width: 6 },
  { color: led(112, 0, 255), width: 12 },
];

const TWELVE: Band[] = Array.from({ length: 12 }, (_, i) => ({ color: i % 2 ? DARK : led(255, 96, 0), width: 4 }));

/** The color in a still strip of dots: the look playing in this color is a screen's. */
function ColorStrip({ value }: { value: string }) {
  return <Ribbon colors={[onScreenColor(value)]} height={30} fill />;
}

export function ColorKinds() {
  const [color, setColor] = useState(led(255, 0, 0, 26));
  const [palette, setPalette] = useState('rainbow');
  const [favorites, setFavorites] = useState<Set<string>>(() => new Set(['rainbow']));
  return (
    <Section id="kit-color" title="Color and palette" intro="The swatches, the wheel behind them and warm white, with the color in words. Around the wheel is the hue; toward the middle is paler. It is one stop for the keyboard: left and right go around, up and down go out and in. A palette list puts favorites first; its stars are beside the rows, not in them.">
      <div className={s.example}>
        <h3 className={s.name}>Color</h3>
        <Fed value={color} set={setColor}>
          {(f) => <ColorEditor value={f.value} setting={f} strip={<ColorStrip value={f.value} />} changesLights />}
        </Fed>
      </div>
      <States
        name="The wheel"
        sub="Its thumb takes the keyboard"
        cells={[
          { state: 'hover', children: <WheelOnly demo="hover" /> },
          { state: 'pressed', children: <WheelOnly demo="pressed" /> },
          { state: 'focus', children: <WheelOnly demo="focus" /> },
          { state: 'disabled', children: <WheelOnly disabled="This look has no color of its own" /> },
          { state: 'last', children: <WheelOnly disabled={LOST} /> },
          { state: 'loading', note: 'Before its screen is drawn: the disc, in gray', children: <Skeleton shape="disc" width={140} /> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>Palette</h3>
        <PaletteList
          label="Palette"
          palettes={PALETTES}
          value={palette}
          favorites={favorites}
          changesLights
          onChange={heard(setPalette)}
          onFavorite={heard((id, on) => {
            const next = new Set(favorites);
            if (on) next.add(id);
            else next.delete(id);
            setFavorites(next);
          })}
        />
      </div>
      <States
        name="Palette list"
        sub="The chosen row, and its star"
        wide
        cells={[
          { state: 'focus', children: <PaletteList label="Palette, focused" palettes={PALETTES.slice(0, 2)} value="rainbow" favorites={new Set(['rainbow'])} demo={{ id: 'rainbow', state: 'focus' }} changesLights /> },
          { state: 'hover', children: <PaletteList label="Palette, pointer over" palettes={PALETTES.slice(0, 2)} value="rainbow" favorites={new Set()} demo={{ id: 'autumn', state: 'hover' }} changesLights /> },
          { state: 'disabled', children: <PaletteList label="Palette, while reconnecting" palettes={PALETTES.slice(0, 2)} value="rainbow" favorites={new Set(['rainbow'])} disabled={LOST} changesLights /> },
          { state: 'loading', note: 'Loading', children: <span className={s.line}><Skeleton shape="row" width={120} /><Skeleton shape="line" /></span> },
        ]}
      />
    </Section>
  );
}

/** The wheel alone, small, in one state. */
function WheelOnly({ demo, disabled }: { demo?: 'hover' | 'pressed' | 'focus'; disabled?: string }) {
  return (
    <Wheel size={140} value={{ hue: 0, sat: 1 }} demo={demo} disabled={disabled ?? null} changesLights />
  );
}

export function BandKinds() {
  const [bands, setBands] = useState<Band[]>(FIVE);
  const [recolor, setRecolor] = useState<number | null>(null);
  return (
    <Section id="kit-bands" title="Bands" intro="One repeat as a strip. Only the band being edited shows its two handles, and each handle's 44 px box reaches away from the band. A tap chooses a band; a tap on the chosen band opens its color; dragging its middle moves it. The rows below do everything the strip does, by pressing.">
      <div className={s.example}>
        <Fed value={bands} set={setBands}>
          {(f) => <Bands bands={f.value} perMeter={60} setting={f} onRecolor={heard(setRecolor)} recolorOpens="dialog" changesLights />}
        </Fed>
      </div>
      {recolor !== null && bands[recolor] && (
        <Sheet title="Color" onClose={() => setRecolor(null)}>
          <div className={s.sheetBody}>
            <Fed value={bands[recolor].color} set={(c) => setBands(bands.map((b, i) => (i === recolor ? { ...b, color: c } : b)))}>
              {(f) => <ColorEditor value={f.value} wheelSize={240} setting={f} changesLights />}
            </Fed>
          </div>
        </Sheet>
      )}
      <States
        name="Bands strip"
        sub="A handle, in each state"
        wide
        cells={[
          { state: 'hover', children: <BandsStrip bands={FIVE} chosen={2} demo="hover" changesLights /> },
          { state: 'pressed', children: <BandsStrip bands={FIVE} chosen={2} demo="pressed" changesLights /> },
          { state: 'focus', children: <BandsStrip bands={FIVE} chosen={2} demo="focus" changesLights /> },
          { state: 'rest', note: 'The first band chosen: its left handle reaches inward', children: <BandsStrip bands={FIVE} chosen={0} changesLights /> },
          { state: 'last', note: 'No ring, no handles, no color', children: <BandsStrip bands={FIVE} chosen={2} disabled={LOST} changesLights /> },
        ]}
      />
      <States
        name="Band rows"
        sub="What cannot be done says why"
        wide
        cells={[
          { state: 'disabled', note: 'One band left', children: <BandRows bands={[{ color: led(255, 96, 0), width: 30 }]} open={0} perMeter={60} changesLights /> },
          { state: 'disabled', note: 'Twelve bands', children: <BandRows bands={TWELVE} open={null} perMeter={60} changesLights /> },
          { state: 'rest', note: 'A list of colors with no widths', children: <BandRows bands={FIVE.slice(0, 3).map((b) => ({ ...b, width: 1 }))} open={1} widths={false} perMeter={60} changesLights /> },
        ]}
      />
    </Section>
  );
}

export function OtherKinds() {
  const [angle, setAngle] = useState(40);
  const [life, setLife] = useState(2);
  const [rate, setRate] = useState(6);
  const [glow, setGlow] = useState(15);
  const [count, setCount] = useState(2);
  const [edge, setEdge] = useState<'hard' | 'soft'>('hard');
  const [mode, setMode] = useState('trace');
  const [listOpen, setListOpen] = useState(false);
  const [bounce, setBounce] = useState(false);
  const MODES = ['trace', 'tide', 'aurora', 'orbit', 'weave', 'nova', 'ember'].map((m) => ({ id: m, name: m.charAt(0).toUpperCase() + m.slice(1) }));
  return (
    <Section id="kit-other-kinds" title="Angle, durations, rates, numbers, one of several" intro="An angle is a dial, with what 0° points at; tapping its number types it. A duration, a rate or a density is a slider with the unit spelled out. One of up to four is segments; more than four is a row that opens the list.">
      <div className={s.example}>
        <h3 className={s.name}>Direction</h3>
        <Fed value={angle} set={setAngle}>{(f) => <Dial label="Direction" value={f.value} zero="0° points at the shed" setting={f} changesLights />}</Fed>
        <Fed value={life} set={setLife}>{(f) => <Slider label="Fades in over" valueText={seconds(f.value)} value={f.value} min={0} max={30} step={0.1} setting={f} changesLights />}</Fed>
        <Fed value={rate} set={setRate}>{(f) => <Slider label="Sparkles" valueText={`${f.value} per meter, each second`} value={f.value} min={0} max={30} step={1} setting={f} changesLights />}</Fed>
        <Fed value={glow} set={setGlow}>{(f) => <Slider label="Glow inside" valueText={`${f.value}%`} spoken={`${f.value} percent`} value={f.value} min={0} max={100} setting={f} changesLights />}</Fed>
        <Fed value={count} set={setCount}>{(f) => <Slider label="Comets" valueText={String(f.value)} value={f.value} min={0} max={10} setting={f} changesLights />}</Fed>
        <Switch label="Bounces at the ends" on={bounce} onChange={heard(setBounce)} changesLights />
        <p className={text.h}>Edges</p>
        <Choice label="Edges" options={[{ id: 'hard', label: 'Hard' }, { id: 'soft', label: 'Soft' }]} value={edge} onChange={heard(setEdge)} changesLights />
        <ListRow name="Kind" value={MODES.find((m) => m.id === mode)?.name} onPress={() => setListOpen(true)} />
      </div>
      {listOpen && (
        <Sheet title="Kind" onClose={() => setListOpen(false)}>
          <div className={s.sheetBody}>
            <ChoiceList label="Kind" rows={MODES} value={mode} onChange={heard(setMode)} changesLights />
          </div>
        </Sheet>
      )}
      <States
        name="Dial"
        sub="Its thumb takes the keyboard"
        wide
        cells={[
          { state: 'hover', children: <Dial label="Direction, pointer over" value={40} demo="hover" changesLights /> },
          { state: 'pressed', children: <Dial label="Direction, pressed" value={40} demo="pressed" changesLights /> },
          { state: 'focus', children: <Dial label="Direction, focused" value={40} demo="focus" changesLights /> },
          { state: 'disabled', children: <Dial label="Direction, disabled" value={40} disabled="This look does not point anywhere" changesLights /> },
          { state: 'last', children: <Dial label="Direction, last known" value={40} disabled={LOST} changesLights /> },
          { state: 'loading', note: 'Typing it, out of range', children: <NumberEditor label="Direction, in degrees" initial="400" decimal={false} autoFocus={false} read={() => ({ error: 'From 0 to 359' })} onApply={() => {}} onCancel={() => {}} /> },
        ]}
      />
      <States
        name="Slider with its unit"
        wide
        cells={[
          { state: 'rest', children: <Slider label="Each burst lasts" valueText="2.5 seconds" value={2.5} min={0.2} max={10} step={0.1} changesLights /> },
          { state: 'last', children: <Slider label="Each burst lasts" valueText="2.5 seconds" value={2.5} min={0.2} max={10} step={0.1} disabled={LOST} changesLights /> },
        ]}
      />
    </Section>
  );
}

export function SeeThroughKinds() {
  const [w, setW] = useState({ blend: 'over', opacity: 0.5 });
  return (
    <Section id="kit-see-through" title="See-through" intro="How a look combines with what is underneath: the only control for it. Off covers what is underneath for every pattern. Under the list, for every choice but Off, one slider sets how strongly this look is applied.">
      <div className={s.example}>
        <Fed value={w} set={setW}>{(f) => <SeeThrough blend={f.value.blend} opacity={f.value.opacity} reading={{ leavesGaps: true }} setting={f} changesLights />}</Fed>
        <p className={text.m} data-testid="see-through-written">
          Writes blend {w.blend}, opacity {w.opacity}
        </p>
      </div>
      <States
        name="See-through"
        wide
        cells={[
          { state: 'focus', children: <SeeThrough blend="add" opacity={1} reading={{ leavesGaps: false }} demo={{ id: 'add', state: 'focus' }} label="See-through, focused" changesLights /> },
          { state: 'last', children: <SeeThrough blend="over" opacity={0.5} reading={{ leavesGaps: false }} disabled={LOST} label="See-through, last known" changesLights /> },
        ]}
      />
    </Section>
  );
}

/** A pattern from the site, and its settings at their defaults, edited here only. */
export function GeneratedSettings() {
  const [site, setSite] = useState<Site | null>(null);
  const [failed, setFailed] = useState(false);
  const [pattern, setPattern] = useState('');
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [opened, setOpened] = useState<Row | null>(null);
  // The adjustment the column's last value came with (FX4 review 2, R2-M4): the cell /kit reads.
  const [adjustment, setAdjustment] = useState('');
  const [favorites, setFavorites] = useState(loadFavorites);
  useEffect(() => {
    loadSite().then(setSite, () => setFailed(true));
  }, []);
  const patterns = site?.patterns ?? [];
  // Chase until another is chosen: it has most kinds (lengths, a speed, colors, a number, a switch).
  const p = patterns.find((x) => x.id === (pattern || 'chase')) ?? (pattern ? undefined : patterns[0]);
  const schema: Setting[] = useMemo(() => [...(p?.settings ?? []), ...(site?.common_settings ?? [])], [p, site]);
  const secs = useMemo(() => (p && site ? sections(p.name, p.settings ?? [], site.common_settings ?? []) : []), [p, site]);
  const set = (v: Record<string, unknown>) => setValues((old) => ({ ...old, ...v }));
  return (
    <Section id="kit-generated" title="The generated settings screen" intro="A control for every setting of a pattern, from its schema: the pattern's own, its parts', then every look's. Choose a pattern of this site; the changes stay on this page.">
      {failed && <p className={text.m}>The site could not be read, so there is no pattern to show.</p>}
      {!site && !failed && <Skeleton shape="row" width={200} />}
      {site && !p && (
        <div className={s.example} data-generated data-pattern="">
          <ListRow name="Pattern" value="Choose one" onPress={() => setOpened({ key: '#pattern', kind: 'choices', label: 'Pattern', covers: [], setting: { name: '#pattern', type: 'enum' } })} />
        </div>
      )}
      {site && p && (
        <div className={s.example} data-generated data-pattern={p.id} data-last-adjustment={adjustment}>
          <ListRow name="Pattern" value={p.name} onPress={() => setOpened({ key: '#pattern', kind: 'choices', label: 'Pattern', covers: [], setting: { name: '#pattern', type: 'enum' } })} />
          <SettingsColumn
            sections={secs}
            values={values}
            schema={schema}
            perMeter={60}
            palettes={site.palettes ?? []}
            travels={site.travels ?? []}
            reading={() => ({ leavesGaps: null })}
            underneath="Hearth glow"
            zero="0° points at the shed"
            changesLights
            onSet={(v: Record<string, unknown>, phase: Phase, meta?: SendMeta) => {
              // The cell: the adjustment the last value came with, so /kit shows the column hands it on (FX4 R2-M4).
              setAdjustment(meta?.group ?? '');
              if (phase !== 'cancel' && phase !== 'claim') heard(set)(v);
            }}
            onOpen={setOpened}
          />
        </div>
      )}
      {site && p && (
        // K-dense: the same column as the studio's panel draws it at a desk, compact and without its sections' titles (a
        // phone draws it as the one above). /kit's reads hold the one above unchanged and this one's least sizes.
        <div className={s.example} data-generated-compact data-pattern={p.id}>
          <h3 className={s.name}>Compact, at a desk, without titles</h3>
          <SettingsColumn
            sections={secs}
            values={values}
            schema={schema}
            perMeter={60}
            palettes={site.palettes ?? []}
            travels={site.travels ?? []}
            reading={() => ({ leavesGaps: null })}
            underneath="Hearth glow"
            zero="0° points at the shed"
            changesLights
            density="compact"
            titles={false}
            onSet={(v: Record<string, unknown>, phase: Phase) => {
              if (phase !== 'cancel' && phase !== 'claim') heard(set)(v);
            }}
            onOpen={setOpened}
          />
        </div>
      )}
      {opened && site && (
        <Sheet title={opened.label} onClose={() => setOpened(null)}>
          <div className={s.sheetBody}>
            <Opened
              row={opened}
              site={site}
              patternID={p?.id ?? ''}
              values={values}
              schema={schema}
              favorites={favorites}
              onFavorites={(f) => {
                setFavorites(f);
                saveFavorites(f);
              }}
              onPattern={(id) => {
                setPattern(id);
                setValues({});
                setOpened(null);
              }}
              onSet={(v: Record<string, unknown>, phase?: Phase) => phase !== 'cancel' && phase !== 'claim' && heard(set)(v)}
            />
          </div>
        </Sheet>
      )}
    </Section>
  );
}

/** What a row of the generated screen opens, in a sheet. */
function Opened({ row, site, patternID, values, schema, favorites, onFavorites, onPattern, onSet }: { row: Row; site: Site; patternID: string; values: Record<string, unknown>; schema: Setting[]; favorites: Set<string>; onFavorites: (f: Set<string>) => void; onPattern: (id: string) => void; onSet: (v: Record<string, unknown>, phase?: Phase) => void }) {
  if (row.key === '#pattern') return <ChoiceList label="Pattern" rows={(site.patterns ?? []).map((x) => ({ id: x.id, name: x.name }))} value={patternID} onChange={heard(onPattern)} changesLights />;
  const v = read(row, values, schema, 60);
  switch (row.kind) {
    case 'color':
      return (
        <Fed value={v.kind === 'text' ? v.value : DARK} set={(c) => onSet({ [row.key]: c })}>
          {(f) => <ColorEditor value={f.value} wheelSize={240} setting={f} changesLights />}
        </Fed>
      );
    case 'palette':
      return (
        <PaletteList
          label={row.label}
          palettes={site.palettes ?? []}
          value={v.kind === 'text' ? v.value : ''}
          own={v.kind === 'stops' ? v.stops : undefined}
          favorites={favorites}
          onChange={heard((id) => onSet({ [row.key]: id }))}
          onFavorite={heard((id, on) => {
            const f = new Set(favorites);
            if (on) f.add(id);
            else f.delete(id);
            onFavorites(f);
          })}
         changesLights />
      );
    case 'bands':
    case 'colors': {
      const raw = v.kind === 'list' ? v.value : [];
      const widths = row.kind === 'bands';
      const r = widths ? readBands(raw, 60) : null;
      const bands = r?.bands ?? fromColors(raw) ?? [];
      return (
        <Fed value={bands} set={(b) => onSet({ [row.key]: widths && r ? writeBands(b, 60, r.form) : b.map((x) => x.color) })}>
          {(f) => <Bands bands={f.value} widths={widths} perMeter={60} setting={f} changesLights />}
        </Fed>
      );
    }
    case 'seeThrough': {
      const prefix = row.key.slice(0, -'see-through'.length);
      return v.kind === 'seeThrough' ? (
        <Fed value={{ blend: v.blend, opacity: v.opacity }} set={(w) => onSet({ [prefix + 'blend']: w.blend, [prefix + 'opacity']: w.opacity })}>
          {(f) => <SeeThrough blend={f.value.blend} opacity={f.value.opacity} reading={{ leavesGaps: null }} setting={f} changesLights />}
        </Fed>
      ) : null;
    }
    case 'choices':
      return <ChoiceList label={row.label} rows={(row.options ?? []).map((o) => ({ id: o.id, name: o.label, says: o.says }))} value={v.kind === 'text' ? v.value : ''} onChange={heard((id) => onSet({ [row.key]: id }))} changesLights />;
    case 'travel':
      return (
        <ChoiceList
          label={row.label}
          rows={[{ id: '', name: "The place's own" }, ...(site.travels ?? []).map((t) => ({ id: t.id, name: t.name }))]}
          value={v.kind === 'text' ? v.value : ''}
          onChange={heard((id) => onSet({ [row.key]: id }))}
         changesLights />
      );
    case 'list':
      return <ListEditor row={row} raw={v.kind === 'list' ? v.value : []} palettes={site.palettes ?? []} travels={site.travels ?? []} perMeter={60} onSet={(v, phase) => phase !== 'claim' && heard(onSet)(v, phase)} changesLights />;
  }
  return null;
}
