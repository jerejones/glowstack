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

import type { Site } from '../../api/types.gen.ts';
import type { Claim } from '../../app/claim.ts';
import type { Ink } from '../../house/frame.ts';
import type { ControllerHealth, Health, State } from '../health.ts';
import { count } from '../../words.ts';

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
/** outputWords is the outputs a strip is fed by, in a list's words ("output 2", "output 1, output 2"): the phone's rows and the desk's cards (FX3a, WS17). */
export function outputWords(site: Site, strip: number): string {
  const fed = fedBy(site, strip);
  return fed ? fed.outputs.map((o) => `output ${o.output}`).join(', ') || 'no output' : 'No output yet';
}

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

const n = (x: number) => count(x);
const CONDITION: Readonly<Record<SiteStrip['condition'], string>> = { working: 'working', not_wired: 'not wired yet', repair: 'needs repair', replace: 'to be replaced' };

/** placeOf is a strip's place and zone in words: the smallest named place that holds it and is not the strip itself, then its zone. */
export function placeOf(site: Site, strip: number): string {
  const s = site.strips?.[strip];
  if (!s) return '';
  // Its place, never a group (FX3a, WS30): the smallest named place on its ladder. A place made of exactly this strip
  // shares the strip's own rung and is its place; the strip's own rung with no place (named for the strip) is not.
  // A group (made here, or a config place of several columns) is said on the Places view's second line, not here.
  const groups = new Set((site.groups ?? []).map((g) => g.id));
  const zonePlace = site.zones?.find((z) => z.id === s.zone)?.place;
  const rungs = (s.ladder ?? []).filter((r) => !r.everything && r.place !== zonePlace && !groups.has(r.place) && !(r.strip && r.name === s.name));
  const zone = site.zones?.find((z) => z.id === s.zone)?.name;
  const place = rungs[0]?.name;
  return [place, zone].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ') || 'In no place';
}

/**
 * showingNowLine is the card's "Showing now" (WP15 review 2, M1): what the
 * server's light path for the strip says now (WP2's measured claim, GET
 * why?strip=, the phone's "Why is it dark?"), never worked out here. Lit
 * lights are counted, a look named as showing only where the server says
 * so, and what holds the light back is the server's own sentence (a dimmer
 * at 0%, the power limit, a look above, nothing sent). A strip not wired
 * yet shows nothing; a controller that does not answer leaves its light
 * state unknown; while the answer is not for the house as it is now, the
 * card is checking.
 */
export function showingNowLine(s: Pick<SiteStrip, 'condition'>, claim: Claim, ctl: { light_unknown?: boolean } | undefined): CardLine {
  const label = 'Showing now';
  if (s.condition === 'not_wired') return { label, value: 'Nothing. It is not wired yet' };
  if (claim.kind === 'checking') return { label, value: 'Checking…', more: 'What it shows is not known: the house has changed since it was last measured.' };
  if (claim.kind !== 'ok') return { label, value: 'Not known', more: 'Glowstack did not say what it shows.' };
  const w = claim.why;
  const says = w.says || undefined;
  if (ctl?.light_unknown || w.shows === 'unknown') return { label, value: 'Light state unknown', ...(says ? { more: says } : {}) };
  // Nothing covers it: the design's words, not the light path's (FX3a, WS29).
  if (w.shows === 'none' && (w.looks ?? []).length === 0) {
    // The server's sentence stays where it says more than that (nothing sent to it, say).
    const more = says && !/No look covers this|^Nothing is on it\.?$/.test(says) ? says : undefined;
    return { label, value: 'No look is on this strip', ...(more ? { more } : {}) };
  }
  if (w.shows === 'none') return { label, value: 'None of its lights is lit', ...(says ? { more: says } : {}) };
  const top = (w.looks ?? []).find((l) => l.shows === 'all' || l.shows === 'part');
  const lit = `${count(w.lit)} of ${count(w.lights)} lights lit`;
  return { label, value: top ? `${top.name} · ${lit}` : lit, ...(says ? { more: says } : {}) };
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
 * powerLines are the card's Power. The engine estimates current by output
 * and, since WP16, by strip: each strip's figure is the same estimate as
 * its output's, worked out from what its own lights show, so it is said as
 * an estimate. Where the engine gives no strip figure (an older server),
 * a strip whose outputs feed it alone takes theirs, and otherwise it reads
 * "Not measured for one strip" with its output's figure said as the
 * output's (review 1, S5: never an unlike figure under the asked name). A
 * controller that does not answer has no figure now.
 */
export function powerLines(fed: Fed | null, ctl: ControllerHealth | undefined, strip?: number): CardLine[] {
  if (!fed) return [{ label: 'Power', value: 'No output yet' }];
  if (!ctl?.power?.known) return [{ label: 'Power', value: ctl && ctl.light_unknown ? 'No figure now: its controller is not answering' : 'Not known: its controller’s config does not say what a light draws' }];
  const outs = fed.outputs.map((o) => ({ o, d: ctl.power!.outputs?.find((x) => x.output === o.output) }));
  const amps = (ma: number) => `${(Math.round(ma / 100) / 10).toFixed(1)} A`;
  const outWords = outs.filter((x) => x.d).map((x) => `${amps(x.d!.drawn_ma)} on output ${x.o.output}`).join(', ');
  const own = strip === undefined ? undefined : ctl.power.strips?.find((x) => x.strip === strip);
  if (own) {
    const share = outs.length > 1 ? ` Its outputs: ${outWords}.` : '';
    return [{ label: 'Power', value: `${amps(own.drawn_ma)} now`, more: `Estimated from what its lights show, as its output's figure is.${share}` }];
  }
  // Alone: each of its outputs carries this strip's lights and no others'.
  const alone = fed.outputs.every((o) => {
    const out = fed.controller.outputs?.find((x) => x.output === o.output);
    return out && out.start === o.from && out.start + out.count - 1 === o.to;
  });
  if (alone && outs.every((x) => x.d)) return [{ label: 'Power', value: amps(outs.reduce((a, x) => a + x.d!.drawn_ma, 0)), more: 'Its outputs feed it alone.' }];
  return [{ label: 'Power', value: 'Not measured for one strip', ...(outWords ? { more: `Its output, which feeds other strips too: ${outWords}.` } : {}) }];
}

/** How a view leads the card (the design): the line that answers it first, on its plate, or a line of its own before the six. */
export interface CardLead {
  /** The one of the six lines that answers the view: moved first. */
  move?: 'Fed by' | 'Place' | 'Corners' | 'Power';
  /** A line of the view's own, put first (Travel and Stretch). */
  add?: CardLine;
  /** A second line of detail for the moved line. */
  more?: string;
}

/**
 * card is a strip's technical card: Fed by first (the line that answers
 * Wiring, with where its data comes in), then Place, Lights, Corners,
 * Power and Showing now (the design's six). A strip no controller feeds
 * reads "No controller yet". Every light number says what it counts from.
 */
export function card(site: Site, strip: number, claim: Claim, health: Health | null, progress: readonly Corners[] | null = null, lead: CardLead = { move: 'Fed by' }): CardLine[] {
  const s = site.strips?.[strip];
  if (!s) return [];
  const fed = fedBy(site, strip);
  const ctl = fed ? health?.controllers.find((c) => c.id === fed.controller.id) : undefined;
  // The design's six, in its order: Place first, then Fed by; the view's line is moved first below (FX3a, WS29).
  const lines: CardLine[] = [{ label: 'Place', value: placeOf(site, strip) }];
  if (!fed) {
    lines.push({ label: 'Fed by', value: 'No controller yet', more: 'No output yet' });
  } else {
    // As the design writes it: "<controller>, output N · lights a to b", lights counted from 1 as on every screen.
    const outs = fed.outputs.map((o) => `output ${o.output}`).join(' and ');
    lines.push({
      label: 'Fed by',
      value: `${fed.controller.name}${outs ? `, ${outs}` : ''} · lights ${n(fed.from + 1)} to ${n(fed.to + 1)}`,
      more: s.reversed ? 'Its data comes in at its far end.' : 'Its data comes in at its start.',
    });
  }
  lines.push({ label: 'Lights', value: `${n(s.lights)} · ${CONDITION[s.condition]}` });
  lines.push(cornersLine(s, progress));
  lines.push(...powerLines(fed, ctl, strip));
  lines.push(showingNowLine(s, claim, ctl));
  // The view's line first.
  if (lead.move) {
    const i = lines.findIndex((l) => l.label === lead.move);
    if (i > 0) {
      const [l] = lines.splice(i, 1);
      lines.unshift(lead.more ? { ...l!, more: lead.more } : l!);
    }
  }
  if (lead.add) lines.unshift(lead.add);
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
