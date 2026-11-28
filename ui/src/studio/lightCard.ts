// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One light's card at a desk (D3a, "pointing at a light for its card"):
// what the installation knows of the light (GET /lights/{pixel}) and what
// is on it now, by membership: the looks on the house whose place holds
// it, top first, told apart from the looks waiting on this screen, and its
// dimmers' levels. Decision 20: what is so, never what it shows; whether it
// is lit is the light path's to say, and the card leads there. Its words
// are the desk's own (the phone's one-light screen has its own). Pure, so
// node --test runs it.

import type { Dimmers, HouseLook, Light, Site, TryOnLook } from '../api/types.gen.ts';
import { lightTitle } from '../app/page.ts';
import type { Lookup } from '../app/placeSet.ts';

export const CARD = {
  noLight: 'There’s no such light',
  noLightSays: 'This house has no light with that number.',
  unread: 'This light couldn’t be read',
  unreadSays: 'Glowstack didn’t answer for this light just now, so nothing is known of it here yet.',
  again: 'Read it again',
  strip: 'Strip',
  place: 'Place',
  zone: 'Zone',
  controller: 'Controller and output',
  position: 'Where it is',
  positions: { measured: 'Measured', estimated: 'Estimated from the drawing', none: 'Not known' } as const,
  out: 'This light is recorded as out.',
  onHouse: 'On the house here, top first',
  noneOnHouse: 'No look on the house is on this light.',
  waiting: 'Waiting on this screen here, not on the house',
  dimmers: 'Its dimmers',
  dimmer: (name: string, pct: number) => `${name} at ${pct}%`,
  house: 'The house',
  choosePlace: (place: string) => `Choose ${place}`,
  why: 'Why is it dark?',
  stripOf: (strip: string, n: number, of: number) => `${strip}, light ${n.toLocaleString('en-US')} of ${of.toLocaleString('en-US')}`,
  output: (c: string, o: number, onOutput: number, i: number) => (o > 0 ? `${c}, output ${o}, light ${onOutput.toLocaleString('en-US')}` : `${c}, light ${(i + 1).toLocaleString('en-US')}`),
};

export interface Card {
  title: string;
  facts: [string, string][];
  out: boolean;
  /** The looks on the house whose place holds the light, top first. */
  onHouse: string[];
  /** The looks waiting on this screen whose place holds it. */
  waiting: string[];
  dimmers: string[];
  /** The light's place, for Choose, and its name. */
  place: { id: string; name: string } | null;
  /** Its strip's id, for the light path. */
  strip: string | null;
}

const holds = (spans: readonly (readonly [number, number])[] | null | undefined, pixel: number) => (spans ?? []).some(([lo, hi]) => pixel >= lo && pixel <= hi);

/** cardOf is the card of one light, from what the server says of it and what is on now. */
export function cardOf(light: Light, a: { site: Pick<Site, 'strips' | 'zones' | 'controllers'>; look: Lookup; house: readonly Pick<HouseLook, 'name' | 'place'>[]; mine: readonly Pick<TryOnLook, 'name' | 'place' | 'edit' | 'gone'>[]; dimmers: Dimmers | null | undefined }): Card {
  const strip = light.strip >= 0 ? a.site.strips?.[light.strip] : undefined;
  const ctl = a.site.controllers?.find((c) => c.id === light.controller);
  const zone = a.site.zones?.find((z) => z.id === light.zone);
  const facts: [string, string][] = [
    [CARD.strip, strip ? CARD.stripOf(strip.name, light.number, light.of) : '—'],
    [CARD.place, light.place ? a.look.name(light.place) : '—'],
    [CARD.zone, zone?.name ?? '—'],
    [CARD.controller, CARD.output(ctl?.name ?? light.controller, light.output, light.output_light, light.index)],
    [CARD.position, CARD.positions[light.position]],
  ];
  const zoneDimmer = a.dimmers?.zones?.find((z) => z.zone === light.zone);
  const pct = (level: number) => Math.round(level * 100);
  return {
    title: strip ? lightTitle(strip.name, light.number) : CARD.noLight,
    facts,
    out: light.dead,
    onHouse: a.house.filter((l) => holds(l.place.spans, light.pixel)).map((l) => l.name),
    waiting: a.mine.filter((l) => !l.gone && holds(l.place.spans, light.pixel)).map((l) => l.name),
    dimmers: a.dimmers ? [CARD.dimmer(CARD.house, pct(a.dimmers.house.level)), ...(zoneDimmer ? [CARD.dimmer(zoneDimmer.name, pct(zoneDimmer.level))] : [])] : [],
    place: light.place ? { id: light.place, name: a.look.name(light.place) } : null,
    strip: strip?.id ?? null,
  };
}

/**
 * What the card has of its light (review 2, S2 and S3): null while it is read; 'absent' when the house has no such
 * light (the server's 404); 'failed' when it could not be read (anything else: the card offers to read it again); or
 * the light, only when it is of the site's generation the card draws with, so a reload never mixes one site's strip
 * numbers with another's facts.
 */
export type LightRead = Light | 'absent' | 'failed' | null;

/** lightFor is what a read shows now: the answer for this light on this generation only, else still being read. */
export function lightFor(got: { pixel: number; gen: number; read: Exclude<LightRead, null> } | null, pixel: number, gen: number): LightRead {
  if (!got || got.pixel !== pixel || got.gen !== gen) return null;
  if (typeof got.read === 'object' && got.read.gen !== gen) return null; // the server's answer of another generation
  return got.read;
}
