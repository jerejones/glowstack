// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The generated settings screen: one column, a control for every setting
// of a look, generated from its pattern's schema (settings.ts lays it out;
// plan 3.4: "the settings panel is generated from a look's schema"). Used
// by More settings on the phone, by /kit, and later by Adjust (its main
// settings) and the studio's settings panel.
//
// The rules for a real settings screen (the design, under "Adjusting a
// look that is on"): one column; a palette, and any choice of more than
// four, is one row with the setting's name, the chosen value and an
// arrow, which opens the list as its own sheet; so is a color (Color), a
// list of colors or bands (Bands), and See-through. So a list never
// scrolls inside a page that scrolls. On or off is a switch with the word
// beside it.
//
// Every change goes out through onSet as the engine's own values
// ("0.5 m", "250 ms"), `end` false while a slider is being dragged and
// true once when it is let go (the screen decides how often to send, F6.5).
// A row that opens a sheet calls onOpen with its row.

import { useLayoutEffect, useRef, useState } from 'react';
import { useSetting, type Phase } from './useSetting.ts';
import type { SendMeta } from './setting.ts';
import { useKeepFocus, useMembers, useValueThings } from './members.ts';
import { WholeList } from './WholeList.tsx';
import type { Palette, Setting, Travel } from '../api/types.gen.ts';
import { BrightnessStrip } from './BrightnessStrip.tsx';
import { Button } from './Button.tsx';
import { Choice } from './Choice.tsx';
import { ColorDot, bandName } from './Bands.tsx';
import { Dial } from './Dial.tsx';
import { ListRow } from './ListRow.tsx';
import { AddRow } from './Parts.tsx';
import { Ribbon } from './Ribbon.tsx';
import { Length, Seed } from './Settings.tsx';
import { Slider } from './Slider.tsx';
import { Switch } from './Switch.tsx';
import { paletteColors, paletteShown, isPalette } from './PaletteList.tsx';
import { readBands, fromColors } from './bands.ts';
import { lengthScale, OWN_PALETTE, read, releaseOnly, scale, sections, SPEED_STEP, speedAt, speedPos, speedScale, steady, type Row, type Section } from './settings.ts';
import { rowOf, rowWords, type Reading } from './seeThrough.ts';
import { writeAngle, writeDensity, writeDuration, writeLength, writeRate, writeSpeed } from './quantity.ts';
import { onScreen, parseLed, type RGB, DARK } from './ledColor.ts';
import { HOME_UNIT, speedWords, spokenSpeed, type Unit } from './units.ts';
import { defined, type Gated } from './control.tsx';
import styles from './SettingsColumn.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export interface SettingsColumnProps extends Gated {
  sections: readonly Section[];
  /** The look's own settings (over its pattern's defaults). */
  values: Readonly<Record<string, unknown>>;
  /** Every setting of the pattern and every look's: the defaults come from here. */
  schema: readonly Setting[];
  /** The look's lights per meter, for a length in lights. */
  perMeter: number;
  palettes: readonly Palette[];
  travels: readonly Travel[];
  /** What See-through reads for each part ("" is the look's own), from the engine's answer. */
  reading?: (prefix: string) => Reading;
  /** The look underneath, which shows through it ("Hearth glow"). */
  underneath?: string | null;
  /** What 0° points at, for an angle. */
  zero?: string | undefined;
  /**
   * A step (false), the end of a gesture (true), or its abandonment ('cancel': the sender forgets it); a stepped
   * value's adjustment (meta: one visit to a stepped control, decision 36) handed on as the setting gives it.
   */
  onSet?: (values: Record<string, unknown>, end: Phase, meta?: SendMeta) => void;
  onOpen?: (row: Row) => void;
  /** A change that did not take, by the settings it was for ("blend+opacity"): said under the row that made it. */
  errors?: Readonly<Record<string, string>>;
  /**
   * How closely its rows sit (K-dense, for the studio's panel at a desk, FX2d): 'regular', as always; 'compact', at a
   * desk only (html[data-shell='desktop']; a phone draws 'regular' to the pixel whatever is passed), the rows 12 px
   * apart (20), a list row 40 px (--h-row-sm, not 52), a length's units and its "Type it in" on one line. Every control
   * keeps the desk's 24 px least, its name, its focus ring and its keys.
   */
  density?: Density | undefined;
  /** Each section's title drawn (true, as always) or not (false: a screen that names the section itself), its name kept for assistive technology. */
  titles?: boolean | undefined;
}

/** How closely a settings column's rows sit (K-dense): 'compact' at a desk only. */
export type Density = 'regular' | 'compact';

/** errorFor finds the line for a row: the error whose settings include one of the row's. */
export function errorFor(errors: Readonly<Record<string, string>> | undefined, row: Row): string | null {
  for (const [k, text] of Object.entries(errors ?? {})) if (k.split('+').some((x) => row.covers.includes(x))) return text;
  return null;
}

const DIRECTIONS: readonly [string, string] = ['backward', 'forward'];

export function SettingsColumn({ sections, errors, titles = true, ...rest }: SettingsColumnProps) {
  return (
    <div className={cx(styles.column, rest.density === 'compact' && styles.compact)} data-density={rest.density === 'compact' ? 'compact' : undefined}>
      {sections.map((s) => (
        <section key={s.title + s.prefix} className={styles.section} aria-label={s.title}>
          {titles && <h2 className={cx(text.cap, styles.title)}>{s.title}</h2>}
          {s.rows.map((row) => (
            <div key={row.key} className={styles.row} data-setting={row.key} data-kind={row.kind}>
              <SettingRow row={row} {...rest} />
              {errorFor(errors, row) && (
                <p className={cx(text.m, styles.error)} role="alert">
                  {errorFor(errors, row)}
                </p>
              )}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** A light that works and has nothing on it, as a picture shows it (tokens.css --off-dot). */
const OFF_DOT: RGB = [106, 99, 90];

/** lookColorsAt is the look's own colors beside a palette setting (its part's), as the setting's editor reads them. */
export function lookColorsAt(values: Readonly<Record<string, unknown>>, key: string): RGB[] {
  const prefix = key.slice(0, key.lastIndexOf('.') + 1);
  const raw = values[prefix + 'colors'] ?? values[prefix + 'color'] ?? values.colors ?? values.color;
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
  return list.map((c) => (typeof c === 'string' ? parseLed(c)?.rgb : undefined)).filter((x): x is RGB => !!x).slice(0, 3);
}

function colorsOf(raw: readonly unknown[], perMeter: number): RGB[] {
  const bands = readBands(raw, perMeter)?.bands ?? fromColors(raw) ?? [];
  const out: RGB[] = [];
  for (const b of bands) {
    const c = parseLed(b.color);
    // A color that is black is a light that is off: drawn as one (the off dot), never as nothing (S68).
    if (c) out.push(c.rgb.every((x) => x === 0) ? OFF_DOT : onScreen(c));
  }
  return out.length ? out : [OFF_DOT];
}

/** SettingRow draws one row's control. */
export function SettingRow({ row, values, schema, perMeter, palettes, travels, reading, underneath = null, zero, onSet, onOpen, density, ...gate }: Omit<SettingsColumnProps, 'sections' | 'errors' | 'titles'> & { row: Row }) {
  const d = { density };
  const v = read(row, values, schema, perMeter);
  const set = (value: unknown, end: Phase, meta?: SendMeta) => onSet?.({ [row.key]: value }, end, meta);
  const open = () => onOpen?.(row);
  const g = { ...gate, changesLights: gate.changesLights ?? true };

  if (v.kind === 'unreadable') {
    return (
      <div className={styles.unreadable}>
        <p className={cx(text.h, styles.name)}>{row.label}</p>
        <p className={cx(text.m, styles.says)}>This screen cannot show how this is set ({JSON.stringify(v.raw)}).</p>
        <Button size="md" tone="quiet" onPress={() => set(null, true)} {...defined(g)}>
          Use the look's own
        </Button>
      </div>
    );
  }

  switch (row.kind) {
    case 'color': {
      const c = v.kind === 'text' ? parseLed(v.value) : null;
      return <ListRow name={row.label} picture={<ColorDot color={v.kind === 'text' ? v.value : DARK} />} value={c ? bandName(v.kind === 'text' ? v.value : '') : 'A color'} onPress={open} {...d} {...g} />;
    }
    case 'colors':
    case 'bands':
    case 'list': {
      const list = v.kind === 'list' ? v.value : [];
      const n = list.length;
      const noun = row.kind === 'bands' ? 'band' : row.kind === 'colors' ? 'color' : 'entry';
      const words = `${n} ${n === 1 ? noun : noun === 'entry' ? 'entries' : noun + 's'}`;
      const picture = row.kind === 'list' ? undefined : <Ribbon colors={colorsOf(list, perMeter)} width={56} height={28} round />;
      return <ListRow name={row.label} picture={picture} value={words} onPress={open} {...d} {...g} />;
    }
    case 'palette': {
      // The look's own palette, as its stops: its strip, and a plain name (review 4, N1).
      if (v.kind === 'stops') return <ListRow name={row.label} picture={<Ribbon colors={paletteColors({ stops: v.stops })} width={56} height={28} round />} value={OWN_PALETTE} onPress={open} {...d} {...g} />;
      const name = v.kind === 'text' ? v.value : '';
      const p = palettes.find((x) => isPalette(x, name));
      const shown = p ? paletteShown(p, lookColorsAt(values, row.key)) : null;
      return <ListRow name={row.label} picture={shown && <Ribbon colors={shown.colors} width={56} height={28} round />} value={shown?.name ?? name} onPress={open} {...d} {...g} />;
    }
    case 'travel': {
      const id = v.kind === 'text' ? v.value : '';
      const t = travels.find((x) => x.id === id);
      // A travel moved by hand is the look's own (an inline mapping), never the place's (S41).
      const raw = values[row.key];
      const own = raw !== null && typeof raw === 'object' && !Array.isArray(raw);
      return <ListRow name={row.label} value={own ? 'Moved by hand' : (t?.name ?? (id ? id : "The place's own"))} onPress={open} {...d} {...g} />;
    }
    case 'seeThrough': {
      if (v.kind !== 'seeThrough') return null;
      const prefix = row.key.slice(0, -'see-through'.length);
      const r = rowOf(v.blend, v.opacity, reading?.(prefix) ?? { leavesGaps: null });
      const w = rowWords(r, prefix === '' ? underneath : 'What is under it');
      return <ListRow name={row.label} sub={w.sub ?? undefined} value={w.value} onPress={open} {...d} {...g} />;
    }
    case 'choices': {
      const id = v.kind === 'text' ? v.value : '';
      return <ListRow name={row.label} value={row.options?.find((o) => o.id === id)?.label ?? id} onPress={open} {...d} {...g} />;
    }
    case 'segments': {
      const id = v.kind === 'text' ? v.value : '';
      const says = row.options?.find((o) => o.id === id)?.says ?? row.says;
      return (
        <div className={styles.stack}>
          <p className={cx(text.h, styles.name)}>{row.label}</p>
          <Choice label={row.label} options={row.options ?? []} value={id} onChange={(x) => set(x, true)} {...g} />
          {says && <p className={cx(text.m, styles.says)}>{says}</p>}
        </div>
      );
    }
    case 'switch':
      return <Switch label={row.label} on={v.kind === 'bool' && v.value} onChange={(on) => set(on, true)} {...g} />;
    case 'seed':
      return <Seed value={v.kind === 'number' ? v.value : 0} onChange={(n, end) => set(n, end ?? true)} onCancel={(n) => set(n, 'cancel')} {...g} />;
    case 'angle':
      return <AngleRow row={row} v={v} set={set} zero={zero} g={g} />;
    case 'brightness':
      return <BrightnessRow row={row} v={v} set={set} g={g} />;
    case 'length':
      return <LengthRow row={row} v={v} perMeter={perMeter} set={set} release={releaseOnly(row, schema)} g={g} density={density} />;
    case 'speed':
      return <SpeedRow row={row} v={v} set={set} release={releaseOnly(row, schema)} g={g} />;
    case 'slider':
      return <NumberRow row={row} v={v} set={set} release={releaseOnly(row, schema)} g={g} />;
  }
  return null;
}

type Bounds = { min: number; max: number };
type RowProps = { row: Row; v: ReturnType<typeof read>; set: (value: unknown, end: Phase, meta?: SendMeta) => void; release: boolean; g: Gated };

/**
 * useGesture is a slider row's setting (useSetting: what is shown and what
 * is sent; a press the control claims feeds it, press.ts), and the row's
 * scale is held for its length (steady; review 1, M1). For a setting that
 * goes only on release, its steps are shown and not sent.
 */
function useGesture(fresh: Bounds, server: number, release: boolean, send: (x: number, end: Phase, meta?: SendMeta) => void, inert: boolean, key: string) {
  const setting = useSetting(server, { send, release, inert, things: useValueThings(key) });
  const held = useRef<Bounds | null>(null);
  // The bounds as drawn: this render's, kept from the last committed while a value is held (published at commit).
  const bounds = steady(held.current, fresh, setting.value, setting.active);
  useLayoutEffect(() => {
    held.current = bounds;
  });
  return { bounds, value: setting.value, setting };
}

function AngleRow({ row, v, set, zero, g }: Omit<RowProps, 'release'> & { zero?: string | undefined }) {
  const deg = v.kind === 'number' ? v.value : 0;
  const gesture = useGesture({ min: 0, max: 359 }, deg, false, (d, end, meta) => set(writeAngle(d), end, meta), !!g.disabled, row.key);
  return (
    <div className={styles.stack}>
      <p className={cx(text.h, styles.name)}>{row.label}</p>
      <Dial label={row.label} value={gesture.value} zero={zero} setting={gesture.setting} {...g} />
    </div>
  );
}

function BrightnessRow({ row, v, set, g }: Omit<RowProps, 'release'>) {
  const pct = v.kind === 'number' ? Math.round(v.value * 100) : 100;
  const gesture = useGesture({ min: 0, max: 100 }, pct, false, (n, end, meta) => set(n / 100, end, meta), !!g.disabled, row.key);
  return <BrightnessStrip label={row.label} heading={row.label} size="big" value={gesture.value} setting={gesture.setting} {...g} />;
}

function LengthRow({ row, v, perMeter, set, release, g, density }: RowProps & { perMeter: number; density?: Density | undefined }) {
  const [unit, setUnit] = useState<Unit>(HOME_UNIT);
  const l = v.kind === 'length' ? v.value : { meters: 0, px: false, measure: '' as const };
  const gesture = useGesture(lengthScale(row, l.meters), l.meters, release, (m, end, meta) => set(writeLength(m, perMeter, l), end, meta), !!g.disabled, row.key);
  return (
    <div className={styles.stack}>
      <Length
        label={row.label}
        meters={gesture.value}
        min={gesture.bounds.min}
        max={gesture.bounds.max}
        perMeter={perMeter}
        unit={unit}
        onUnit={setUnit}
        setting={gesture.setting}
        density={density}
        {...g}
      />
      {row.says && <p className={cx(text.m, styles.says)}>{row.says}</p>}
    </div>
  );
}

function SpeedRow({ row, v, set, release, g }: RowProps) {
  const mps = v.kind === 'number' ? v.value : 0;
  // The span is held for a gesture's length, as every slider's scale is (steady); the slider moves a position on the
  // speed curve (speedPos), so a slow look's thumb, its words and its spoken value say the one speed (FX1, D1).
  const held = useRef<Bounds | null>(null);
  const span = (held.current ?? { max: speedScale(mps).max }).max;
  const gesture = useGesture({ min: -1, max: 1 }, speedPos(mps, span), release, (p, end, meta) => set(writeSpeed(speedAt(p, span)), end, meta), !!g.disabled, row.key);
  const fresh = speedScale(mps).max;
  const bounds = steady(held.current, { min: -fresh, max: fresh }, mps, gesture.setting.active);
  useLayoutEffect(() => {
    held.current = bounds; // kept from its commit (decision 34)
  });
  const shown = gesture.setting.active || gesture.value !== speedPos(mps, span) ? speedAt(gesture.value, span) : mps;
  const words = (x: number) => (x === 0 ? 'Stopped' : `${speedWords(x)} ${x < 0 ? DIRECTIONS[0] : DIRECTIONS[1]}`);
  return (
    <Slider
      label={row.label}
      signed
      value={Math.min(1, Math.max(-1, gesture.value))}
      min={-1}
      max={1}
      step={SPEED_STEP}
      valueText={words(shown)}
      spoken={spokenSpeed(shown, ['backward', 'forward'])}
      ends={['Backward', 'Stopped', 'Forward']}
      setting={gesture.setting}
      {...g}
    />
  );
}

function NumberRow({ row, v, set, release, g }: RowProps) {
  const raw = v.kind === 'number' ? v.value : 0;
  const unset = v.kind === 'number' && v.unset === true;
  const value = row.measure === 'fraction' ? raw * 100 : raw;
  const sc = scale(row, value);
  const write = (x: number): unknown => {
    switch (row.measure) {
      case 'duration':
        return writeDuration(x);
      case 'rate':
        return writeRate(x);
      case 'density':
        return writeDensity(x);
      case 'fraction':
        return Math.round(x) / 100;
      case 'int':
        return Math.round(x);
      default:
        return x;
    }
  };
  const gesture = useGesture({ min: sc.min, max: sc.max }, value, release, (x, end, meta) => set(write(x), end, meta), !!g.disabled, row.key);
  const { min, max } = gesture.bounds;
  // The step is the held scale's, not a fresh one's: a value the server has must be one the slider can show.
  const held = scale(row, (row.measure === 'fraction' ? 1 : 0.5) * max);
  const step = max - min <= 2 ? Math.min(held.step, 0.01) : held.step;
  const shown = gesture.value;
  const words = unset && shown === value ? 'Default' : sc.words(shown);
  return (
    <div className={styles.stack}>
      <Slider
        label={row.label}
        value={Math.min(max, Math.max(min, shown))}
        min={min}
        max={max}
        step={step}
        valueText={words}
        spoken={unset && shown === value ? words : (sc.spoken?.(shown) ?? words)}
        setting={gesture.setting}
        {...g}
      />
      {row.says && <p className={cx(text.m, styles.says)}>{row.says}</p>}
    </div>
  );
}

/** A list of parts with their own settings (a firework's centers): each part's settings in turn, generated the same way. */
export function ListEditor({ row, raw, palettes, travels, onSet, perMeter, ...gate }: Gated & { row: Row; raw: readonly unknown[]; palettes: readonly Palette[]; travels: readonly Travel[]; onSet: (v: Record<string, unknown>, end: Phase) => void; perMeter: number }) {
  // Written whole: another hand's write of the list, as the server lists it, ends what is under way and remounts the
  // parts on the server's list (WholeList; decision 31's addendum, item 3; decision 34).
  return (
    <WholeList setting={row.key}>
      <ListParts {...{ row, raw, palettes, travels, onSet, perMeter, gate }} />
    </WholeList>
  );
}

/** ListParts is ListEditor's parts, inside its membership boundary on the server's list (WholeList). */
function ListParts({ row, raw, palettes, travels, onSet, perMeter, gate }: { row: Row; raw: readonly unknown[]; palettes: readonly Palette[]; travels: readonly Travel[]; onSet: (v: Record<string, unknown>, end: Phase) => void; perMeter: number; gate: Gated }) {
  const fields = row.setting.fields ?? [];
  const items = raw.map((e) => (e && typeof e === 'object' ? (e as Record<string, unknown>) : {}));
  const write = (next: Record<string, unknown>[], end: Phase = true) => onSet({ [row.key]: next }, end);
  // Its parts by the list's shape (decision 31, members.ts): Remove and Add end every press before they send, and
  // remount the parts; a part's own changes keep it.
  const members = useMembers(items.length);
  const list = useRef<HTMLDivElement | null>(null);
  useKeepFocus(list, members.shape, () => [...(list.current?.querySelectorAll<HTMLElement>('button') ?? [])].at(-1));
  return (
    <div className={styles.list} ref={list}>
      {items.map((item, i) => (
        <div key={members.key(items.length, i)} className={styles.item}>
          <SettingsColumn
            sections={[{ title: `${row.label}: ${i + 1} of ${items.length}`, prefix: '', rows: sections('', fields, []).flatMap((x) => x.rows) }]}
            values={item}
            schema={fields}
            perMeter={perMeter}
            palettes={palettes}
            travels={travels}
            onSet={(v, end) => write(items.map((it, j) => (j === i ? { ...it, ...v } : it)), end)}
            {...gate}
          />
          <Button size="md" tone="quiet" disabled={items.length <= 1 ? `${row.label} needs one` : (gate.disabled ?? null)} changesLights={gate.changesLights} onPress={members.membership(() => write(items.filter((_, j) => j !== i)))}>
            Remove this one
          </Button>
        </div>
      ))}
      <AddRow onPress={members.membership(() => write([...items, { ...(items[items.length - 1] ?? {}) }]))} {...gate}>
        Add one more
      </AddRow>
    </div>
  );
}
