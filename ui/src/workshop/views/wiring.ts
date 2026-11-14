// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Wiring view (slices W2a, W2b): "what feeds what, and where is it?"
// From the site document (controllers, their outputs, strips), the health
// topic (what each controller is doing) and the house topic (what a strip
// shows now). Pure, so node --test runs it (wiring.test.ts); the phone's
// list and the desk's page only draw it.
//
// Each controller has a number, its place in the config (1, 2, …), and a
// color of its own (tokens --wire-1 to --wire-10, chosen at least 8 apart
// in OKLab ×100 in normal, protan, deutan and tritan vision). Color never
// carries "this controller" alone: the number is on its badge, in the key,
// on its row and its card, and a chosen controller's strips are drawn at
// full strength while the others step down.
//
// Numbers say what they count from: "Light 1" along a strip counts from 1
// where its data comes in (as Calibrate does); the controller's own
// numbers count from 0, as WLED does, and are labeled so.
//
// Nothing here changes the lights: a pick in a view chooses what to show.

import type { HouseLook, Site } from '../../api/types.gen.ts';
import type { Ink } from '../../house/frame.ts';
import { percent } from '../../app/tonight.ts';
import type { ControllerHealth, Health, State } from '../health.ts';

/** How many controller colors there are; past that they repeat, and the number tells them apart. */
export const WIRE_COLORS = 10;

type SiteController = NonNullable<Site['controllers']>[number];
type SiteStrip = NonNullable<Site['strips']>[number];

export interface WireController {
  id: string;
  name: string;
  /** Its number: its place among the config's controllers, from 1. */
  number: number;
  /** Its color: --wire-{color}, 1 to WIRE_COLORS. */
  color: number;
  /** What it is doing: health's state, or null before health is known. */
  state: State | null;
  /** Its strips, by index in the site, in the config's order. */
  strips: number[];
  /** Where it is in the house, or null when that is not recorded. */
  at: [number, number, number] | null;
}

const STATE_RANK: Readonly<Record<State, number>> = { lighting: 0, not_answering: 1, idle: 2, powered_off: 3 };

/**
 * controllersOf are the site's controllers (stand-ins left out) in the
 * list's order: lighting first, then idle, then off; a controller not
 * answering after those lighting (it fed light); the config's order inside
 * each. Before health is known, the config's order.
 */
export function controllersOf(site: Site, health: Health | null): WireController[] {
  const states = new Map((health?.controllers ?? []).map((c) => [c.id, c.state]));
  const out: WireController[] = [];
  let k = 0;
  for (const c of site.controllers ?? []) {
    if (c.unassigned) continue;
    k++;
    out.push({
      id: c.id, name: c.name, number: k, color: ((k - 1) % WIRE_COLORS) + 1, state: states.get(c.id) ?? null,
      strips: [...(c.strips ?? [])], at: c.at ? [c.at.x, c.at.y, c.at.z] : null,
    });
  }
  return out.sort((a, b) => (a.state && b.state ? STATE_RANK[a.state] - STATE_RANK[b.state] : 0) || a.number - b.number);
}

/** unassignedOf are the strips no controller feeds yet (the stand-ins' strips), in the site's order. */
export function unassignedOf(site: Site): number[] {
  const out: number[] = [];
  for (const c of site.controllers ?? []) if (c.unassigned) out.push(...(c.strips ?? []));
  return out.sort((a, b) => a - b);
}

/** The mark of a controller in a view: filled when lighting, an outline when answering and idle, a dashed outline when off or not answering. */
export function badgeOf(state: State | null): 'filled' | 'outline' | 'dashed' {
  if (state === 'lighting') return 'filled';
  if (state === 'idle') return 'outline';
  return 'dashed';
}

/**
 * inks are each strip's ink in the Wiring view: its controller's color
 * (colors[n - 1] for color n), stepped down when another controller is
 * chosen; null for a strip no controller feeds, which stays dashed and
 * thin.
 */
export function inks(site: Site, controllers: readonly WireController[], colors: readonly (readonly [number, number, number])[], chosen: string | null): (Ink | null)[] {
  const byIndex = new Map<number, WireController>();
  const siteCtl = site.controllers ?? [];
  for (const c of controllers) {
    const i = siteCtl.findIndex((x) => x.id === c.id);
    if (i >= 0) byIndex.set(i, c);
  }
  return (site.strips ?? []).map((s) => {
    const c = byIndex.get(s.controller);
    const rgb = c ? colors[c.color - 1] : undefined;
    if (!c || !rgb) return null;
    return { rgb, dim: chosen !== null && chosen !== c.id };
  });
}

export interface Fed {
  controller: SiteController;
  /** The controller's own light numbers it is on, from 0. */
  from: number;
  to: number;
  /** Its outputs, each with the controller's numbers of the part on it. */
  outputs: { output: number; from: number; to: number }[];
}

/** fedBy is what feeds a strip: its controller, its outputs and its lights as the controller numbers them, or null for none. */
export function fedBy(site: Site, strip: number): Fed | null {
  const s = site.strips?.[strip];
  const c = s ? site.controllers?.[s.controller] : undefined;
  if (!s || !c || c.unassigned) return null;
  const from = s.first - c.first;
  const to = s.last - c.first;
  const outputs = (c.outputs ?? [])
    .filter((o) => o.start <= to && o.start + o.count - 1 >= from)
    .map((o) => ({ output: o.output, from: Math.max(from, o.start), to: Math.min(to, o.start + o.count - 1) }));
  return { controller: c, from, to, outputs };
}

/** dataIn is the light where a strip's data comes in: its global id (the controller's lowest number on it). */
export function dataIn(s: Pick<SiteStrip, 'first'>): number {
  return s.first;
}

/** stripName numbers strips that share a name in the house's order: "Hoop 3". */
export function stripName(site: Site, strip: number): string {
  const s = site.strips?.[strip];
  if (!s) return '';
  const same = (site.strips ?? []).map((x, i) => [x, i] as const).filter(([x]) => x.name === s.name);
  return same.length > 1 ? `${s.name} ${same.findIndex(([, i]) => i === strip) + 1}` : s.name;
}

const n = (x: number) => x.toLocaleString('en-US');
const CONDITION: Readonly<Record<SiteStrip['condition'], string>> = { working: 'working', not_wired: 'not wired yet', repair: 'needs repair', replace: 'to be replaced' };

/** placeOf is a strip's place and zone in words: the smallest named place that holds it and is not the strip itself, then its zone. */
export function placeOf(site: Site, strip: number): string {
  const s = site.strips?.[strip];
  if (!s) return '';
  const rungs = (s.ladder ?? []).filter((r) => !r.strip && !r.everything);
  const zone = site.zones?.find((z) => z.id === s.zone)?.name;
  const place = rungs.find((r) => r.place !== site.zones?.find((z) => z.id === s.zone)?.place)?.name;
  return [place, zone].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ') || 'In no place';
}

/** sentTo names the looks on the house whose lights reach a strip's, top first: "Red comet, at 80%", "Warm white, at 100%, and 2 more under it", or null for none. What Glowstack sends it, which is what it shows only while its controller answers. */
export function sentTo(looks: readonly HouseLook[], s: Pick<SiteStrip, 'first' | 'last'>): string | null {
  const on = looks.filter((l) => (l.place.spans ?? []).some(([a, b]) => a <= s.last && b >= s.first));
  if (on.length === 0) return null;
  const first = on[0]!;
  const level = percent(first.brightness);
  return on.length === 1 ? `${first.name}, at ${level}` : `${first.name}, at ${level}, and ${on.length - 1} more under it`;
}

/**
 * showingNowLine is the card's "Showing now": what Glowstack sends a strip,
 * said as what shows only where that is known. A strip not wired yet shows
 * nothing. A strip whose controller does not answer has its light state
 * unknown (it may be showing frames, holding the last one or its own
 * fallback): that is said, and what is sent is said as sent. A strip that
 * needs repair or replacing says so, and what is sent to it; its condition
 * does not show that every light is out.
 */
export function showingNowLine(s: Pick<SiteStrip, 'first' | 'last' | 'condition'>, looks: readonly HouseLook[], ctl: { light_unknown?: boolean } | undefined): CardLine {
  if (s.condition === 'not_wired') return { label: 'Showing now', value: 'Nothing. It is not wired yet' };
  const sent = sentTo(looks, s);
  const sentWords = sent ? `Glowstack is sending it ${sent}` : 'Glowstack is sending it nothing';
  if (ctl?.light_unknown) return { label: 'Showing now', value: 'Light state unknown', more: `Its controller is not answering. ${sentWords}.` };
  if (s.condition !== 'working') return { label: 'Showing now', value: s.condition === 'repair' ? 'It needs repair' : 'It is to be replaced', more: `${sentWords}.` };
  return { label: 'Showing now', value: sent ?? 'Nothing is on it' };
}

export interface CardLine {
  label: string;
  value: string;
  /** A second line of detail, on the line that answers the view. */
  more?: string;
}

/** What the card reads of a strip's calibration (the calibration topic's progress by strip, E6). */
export interface Corners {
  run: string;
  group: string;
  measured: number;
  total: number;
}

/** cornersLine is the card's Corners: measured of how many, a straight strip's none, or not known before the topic arrives. */
export function cornersLine(strip: Pick<SiteStrip, 'id'>, progress: readonly Corners[] | null): CardLine {
  if (!progress) return { label: 'Corners', value: 'Not known yet' };
  const p = progress.find((x) => x.run === strip.id);
  if (!p || p.group === 'straight' || p.total === 0) return { label: 'Corners', value: 'None: it is straight' };
  return { label: 'Corners', value: `${n(p.measured)} of ${n(p.total)} measured` };
}

/**
 * powerLines are the card's Power: the engine estimates current by output,
 * not by strip, so a strip's own figure is given only where its outputs
 * feed it alone; otherwise "Not measured for one strip", with what its
 * output draws said as the output's (review 1, S5: never an unlike figure
 * under the asked name). A controller that does not answer has no figure
 * now.
 */
export function powerLines(fed: Fed | null, ctl: ControllerHealth | undefined): CardLine[] {
  if (!fed) return [{ label: 'Power', value: 'No output yet' }];
  if (!ctl?.power?.known) return [{ label: 'Power', value: ctl && ctl.light_unknown ? 'No figure now: its controller is not answering' : 'No figures: the config files do not say what a light draws' }];
  const outs = fed.outputs.map((o) => ({ o, d: ctl.power!.outputs?.find((x) => x.output === o.output) }));
  const amps = (ma: number) => `${(Math.round(ma / 100) / 10).toLocaleString('en-US')} A`;
  // Alone: each of its outputs carries this strip's lights and no others'.
  const alone = fed.outputs.every((o) => {
    const out = fed.controller.outputs?.find((x) => x.output === o.output);
    return out && out.start === o.from && out.start + out.count - 1 === o.to;
  });
  const outWords = outs.filter((x) => x.d).map((x) => `${amps(x.d!.drawn_ma)} on output ${x.o.output}`).join(', ');
  if (alone && outs.every((x) => x.d)) return [{ label: 'Power', value: amps(outs.reduce((a, x) => a + x.d!.drawn_ma, 0)), more: 'Its outputs feed it alone.' }];
  return [{ label: 'Power', value: 'Not measured for one strip', ...(outWords ? { more: `Its output, which feeds other strips too: ${outWords}.` } : {}) }];
}

/**
 * card is a strip's technical card: Fed by first (the line that answers
 * Wiring, with where its data comes in), then Place, Lights, Corners,
 * Power and Showing now (the design's six). A strip no controller feeds
 * reads "No controller yet". Every light number says what it counts from.
 */
export function card(site: Site, strip: number, looks: readonly HouseLook[], health: Health | null, progress: readonly Corners[] | null = null): CardLine[] {
  const s = site.strips?.[strip];
  if (!s) return [];
  const fed = fedBy(site, strip);
  const ctl = fed ? health?.controllers.find((c) => c.id === fed.controller.id) : undefined;
  const lines: CardLine[] = [];
  if (!fed) {
    lines.push({ label: 'Fed by', value: 'No controller yet', more: 'No output yet' });
  } else {
    const outs = fed.outputs.map((o) => `output ${o.output}`).join(' and ');
    const atIn = s.reversed ? `its light ${n(s.lights)}, the end its numbers end at` : 'its light 1';
    lines.push({
      label: 'Fed by',
      value: `${fed.controller.name}${outs ? `, ${outs}` : ''}`,
      more: `The controller’s lights ${n(fed.from)} to ${n(fed.to)} (its own numbers, from 0). Data comes in at ${atIn} (the strip’s numbers, from 1).`,
    });
  }
  lines.push({ label: 'Place', value: placeOf(site, strip) });
  lines.push({ label: 'Lights', value: `${n(s.lights)} · ${CONDITION[s.condition]}` });
  lines.push(cornersLine(s, progress));
  lines.push(...powerLines(fed, ctl));
  lines.push(showingNowLine(s, looks, ctl));
  return lines;
}

/**
 * apart places badges of a size on screen so that none covers another:
 * each in turn at its point, or, where that is taken, at the nearest of
 * the places a badge's width away around it. Points are in the order given
 * (the controllers' numbers); the result is in the same order.
 */
export function apart(points: readonly { x: number; y: number }[], size: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  const free = (x: number, y: number) => out.every((p) => Math.abs(p.x - x) >= size || Math.abs(p.y - y) >= size);
  for (const p of points) {
    let at = { x: p.x, y: p.y };
    if (!free(at.x, at.y)) {
      search: for (let ring = 1; ring <= 4; ring++) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]] as const) {
          const x = p.x + dx * ring * size;
          const y = p.y + dy * ring * size;
          if (free(x, y)) {
            at = { x, y };
            break search;
          }
        }
      }
    }
    out.push(at);
  }
  return out;
}
