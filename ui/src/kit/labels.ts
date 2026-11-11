// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A setting's name in words: the design's word for the engine's setting,
// else the setting's own name made readable. Apart from settings.ts so the
// route table, which names a setting's own screen, carries only this into
// the phone's first load. Pure, so node --test runs it (settings.test.ts).

/** The design's names for the engine's settings, by the setting's own name (the last part of a part's). */
export const LABELS: Readonly<Record<string, string>> = {
  color: 'Color',
  colors: 'Colors',
  background: 'Between the lights',
  accent: 'Second color',
  bands: 'Bands',
  palette: 'Palette',
  speed: 'Speed',
  span: 'Palette repeats every',
  edge: 'Edges',
  density: 'Sparkles',
  lifetime: 'Each one stays lit for',
  decay: 'Then fades over',
  seed: 'Seed',
  width: 'Width',
  spacing: 'From one to the next',
  tail: 'Tail',
  spill_tail: 'Tail on a spill, times',
  overlay: 'Leaves gaps',
  scale: 'Size',
  evolve: 'Changes in place',
  space: 'Spreads',
  period: 'One breath takes',
  min: 'Lowest',
  max: 'Highest',
  centers: 'Where bursts start',
  scatter: 'Scatter',
  rate: 'Bursts',
  life: 'Each burst lasts',
  glow: 'Glow inside',
  mode: 'Kind',
  level: 'Level',
  origin_x: 'Center, across',
  origin_y: 'Center, deep',
  origin_z: 'Center, up',
  phase: 'Phase',
  length: 'Lasts',
  loop: 'Plays again at the end',
  at: 'Starts at',
  for: 'Plays for',
  reverse: 'Runs the other way',
  'see-through': 'See-through',
  // every look's
  mapping: 'Travel',
  offset: 'Shifted along by',
  brightness: 'Brightness',
  white: 'White LED',
  smooth: 'Smooth when slow',
  fade_in: 'Fades in over',
  fade_out: 'Fades out over',
};

/** humanize names a setting from its own name: "spill_tail" is "Spill tail", "act-01-ground" is "Act 01 ground". */
export function humanize(id: string): string {
  const t = id.replace(/[_-]+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** labelFor is a setting's name in words (the last part of a part's setting). */
export function labelFor(name: string): string {
  const last = name.slice(name.lastIndexOf('.') + 1);
  return LABELS[last] ?? humanize(last);
}


/** settingTitle names a setting's own screen: the setting's name in words, or Color for a band's color. */
export function settingTitle(name: string, band: string | undefined): string {
  if (band !== undefined) return 'Color';
  return labelFor(name);
}
