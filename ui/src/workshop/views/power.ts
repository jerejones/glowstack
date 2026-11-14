// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Power view (slice W5b): "how much current is each output drawing?"
// From the health topic: each output's estimate after the power limit,
// its limit, its controller's, and what it would draw fully on. Every
// figure is an estimate worked out from what each light is showing, never
// a reading at the supply, and the view says so.
//
// The scale's top (W5b, S7) is one figure for every output, for the color
// and the bars' axis: for each output the smallest of its own limit, its
// controller's limit and its draw fully on; the top is the largest of
// those. So real figures can reach it, and it does not move as the lights
// change. The config's stand-ins for strips no controller feeds are not
// controllers, and their outputs count for nothing (S6). A controller
// whose config does not say what a light draws has no figures: its strips
// are hairlines and its card says so. A controller not answering keeps
// its last figures, and every one of them is said as then, with its time,
// where it is read (a card, a phone row, a figure on the house); the total
// of now leaves them out and says so (review 1, M5). Pure (views.test.ts).

import type { Site } from '../../api/types.gen.ts';
import type { ControllerHealth, Health } from '../health.ts';
import { ramp, type RGB } from './path.ts';
import { count } from '../../words.ts';

/** amps is a current in the view's one form: amps with one decimal ("8.7 A"). */
export function amps(ma: number): string {
  return `${(Math.round(ma / 100) / 10).toFixed(1)} A`;
}

/** The power a controller is drawing as the view reads it: now, or its last figures while it does not answer. */
export function drawOf(c: ControllerHealth): { power: NonNullable<ControllerHealth['power']>; then: boolean } | null {
  if (c.power?.known) return { power: c.power, then: false };
  if (c.last?.power?.known) return { power: c.last.power, then: true };
  return null;
}

/** powerTop is the scale's top in mA (S7), or null when no output has a figure. */
export function powerTop(h: Pick<Health, 'controllers'>): number | null {
  let top: number | null = null;
  for (const c of h.controllers) {
    const d = drawOf(c);
    if (!d) continue;
    for (const o of d.power.outputs) {
      const caps = [o.max_ma, d.power.max_ma, o.full_ma].filter((x) => x > 0);
      if (caps.length === 0) continue;
      const cap = Math.min(...caps);
      top = top === null ? cap : Math.max(top, cap);
    }
  }
  return top;
}

/** The axis's marks under a bar, from 0 to the top, at a whole step (1, 2, 5, 10 … A). */
export function axisMarks(topMA: number): number[] {
  const a = topMA / 1000;
  const step = [1, 2, 5, 10, 20, 50].find((s) => a / s <= 4) ?? 100;
  const out: number[] = [];
  for (let v = 0; v <= a + 1e-9; v += step) out.push(v);
  return out;
}

/** share is where a figure sits on the axis, 0 to 1: a bar past the axis stops at its end. */
export function share(ma: number, topMA: number): number {
  return topMA > 0 ? Math.max(0, Math.min(1, ma / topMA)) : 0;
}

/**
 * powerInk paints each light by the current on the output that feeds it
 * (3 bytes a light, 0 for none): the strips of a controller with no
 * figures, a stand-in's and a strip not wired have none.
 */
export function powerInk(site: Site, h: Pick<Health, 'controllers'>, count: number, stops: readonly [RGB, RGB, RGB]): Uint8Array {
  const out = new Uint8Array(count * 3);
  const top = powerTop(h);
  if (top === null) return out;
  const working = new Set((site.strips ?? []).map((s, k) => (s.condition === 'not_wired' ? -1 : k)));
  const stripAt = new Map<number, number>();
  (site.strips ?? []).forEach((s, k) => {
    for (let i = s.first; i <= s.last; i++) stripAt.set(i, k);
  });
  for (const c of h.controllers) {
    const d = drawOf(c);
    const meta = site.controllers?.find((x) => x.id === c.id);
    if (!d || !meta || meta.unassigned) continue;
    for (const o of meta.outputs ?? []) {
      const od = d.power.outputs.find((x) => x.output === o.output);
      if (!od) continue;
      const rgb = ramp(share(od.drawn_ma, top), stops);
      for (let i = meta.first + o.start; i < meta.first + o.start + o.count && i < count; i++) {
        const k = stripAt.get(i);
        if (k === undefined || !working.has(k)) continue;
        out[i * 3] = rgb[0];
        out[i * 3 + 1] = rgb[1];
        out[i * 3 + 2] = rgb[2];
      }
    }
  }
  return out;
}

/** clockWords is a time of day in the page's words ("3:41 pm"). */
export function clockWords(at: string): string {
  return new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/ ?([AP])M$/, (_, x: string) => ` ${x.toLowerCase()}m`);
}

/** thenWords is how a last-known figure is marked where it is read: "then, at 3:41 pm"; null for a figure of now. */
export function thenWords(c: ControllerHealth): string | null {
  const d = drawOf(c);
  return d?.then && c.last ? `then, at ${clockWords(c.last.at)}` : null;
}

/**
 * powerTotal is the line of total (review 1, M5): now, what every
 * controller answering with figures draws, of their supplies' limits
 * ("29.4 A in all now, of 96.0 A"); then, apart, the last figures of the
 * controllers not answering, which are not in it ("Not in it: Awning, not
 * answering, last drew 0.9 A, at 3:41 pm"). null then when there are none.
 */
export function powerTotal(h: Pick<Health, 'controllers'>): { now: string; then: string | null } {
  let drawn = 0;
  let of = 0;
  let now = 0;
  const old: ControllerHealth[] = [];
  for (const c of h.controllers) {
    const d = drawOf(c);
    if (!d) continue;
    if (d.then) {
      old.push(c);
      continue;
    }
    now++;
    drawn += d.power.drawn_ma;
    of += d.power.max_ma;
  }
  if (now === 0 && old.length === 0) return { now: 'No figures: the config files do not say what a light draws.', then: null };
  const line = now === 0 ? 'No controller with figures is answering' : of > 0 ? `${amps(drawn)} in all now, of ${amps(of)}` : `${amps(drawn)} in all now`;
  if (old.length === 0) return { now: line, then: null };
  const was = old.reduce((n, c) => n + drawOf(c)!.power.drawn_ma, 0);
  const then = old.length === 1
    ? `Not in it: ${old[0]!.name}, not answering, last drew ${amps(was)}, ${thenWords(old[0]!)}`
    : `Not in it: ${count(old.length)} controllers not answering, which last drew ${old.map((c) => `${c.name} ${amps(drawOf(c)!.power.drawn_ma)}, ${thenWords(c)}`).join('; ')}`;
  return { now: line, then };
}

/** An output's row: its number, its strips, its figure, and whether its limit holds it back. */
export interface OutputRow {
  output: number;
  strips: number[];
  drawn: number;
  held: boolean;
  /** Its figure is its controller's last, from before it stopped answering: value says so (review 1, M5). */
  then: boolean;
  /** Its strips that are part of it only, by their part's words ("first 300 lights"). */
  value: string;
}

/** outputRows are a controller's outputs in its order, each with the strips it feeds. */
export function outputRows(site: Site, c: ControllerHealth): OutputRow[] {
  const d = drawOf(c);
  const meta = site.controllers?.find((x) => x.id === c.id);
  if (!d || !meta) return [];
  return (meta.outputs ?? []).map((o) => {
    const lo = meta.first + o.start;
    const hi = lo + o.count - 1;
    const strips = (meta.strips ?? []).filter((k) => {
      const s = site.strips?.[k];
      return s && s.first <= hi && s.last >= lo;
    });
    const od = d.power.outputs.find((x) => x.output === o.output);
    const then = thenWords(c);
    return { output: o.output, strips, drawn: od?.drawn_ma ?? 0, held: od?.held ?? false, then: !!then, value: od ? (then ? `${amps(od.drawn_ma)} ${then}` : amps(od.drawn_ma)) : 'No figure' };
  });
}

/** stripShare is a strip's own estimate (WP16), or null when the engine gave none. */
export function stripShare(c: ControllerHealth | undefined, strip: number): number | null {
  const d = c ? drawOf(c) : null;
  const s = d?.power.strips?.find((x) => x.strip === strip);
  return s ? s.drawn_ma : null;
}

/** heldWords is a controller's held-back line: "Asks for 9 A; its supply allows 8 A". Null when it is not held. */
export function controllerFigure(c: ControllerHealth): { figure: string; then: boolean; held: boolean } | null {
  const d = drawOf(c);
  if (!d) return null;
  const p = d.power;
  return { figure: p.max_ma > 0 ? `${amps(p.drawn_ma).replace(' A', '')} of ${amps(p.max_ma)}` : amps(p.drawn_ma), then: d.then, held: p.held };
}
