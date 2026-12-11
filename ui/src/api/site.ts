// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The site document: what changes only on a reload. Fetched once, when a
// screen first needs it, and shared; fetched again when the server's
// site_gen topic moves on. The screens read it in the shape they were
// written for (model.ts's Site), made here from GET /api/v1/site and the
// travel library.

import { getJSON, url } from './http.ts';
import { axisDirection, type Def, degrees, directionWords, kindOf, meters, type NodeAt, type Point as HandlePoint, pointOf, wrap } from './travelDef.ts';
import type { Column, Controller, Group, Light, Place, Site, Strip, Travel, TravelHandle, TravelPoint, Zone } from './model.ts';
import type { LibTravel, Light as WireLight, Site as Wire } from './types.gen.ts';

let current: { gen: number | undefined; promise: Promise<Site> } | null = null;
let wire: Wire | null = null;

/** wireSite is the newest site document as the server sent it, or null before the first. */
export function wireSite(): Wire | null {
  return wire;
}

const listeners = new Set<() => void>();

/**
 * loadSite fetches the site document once and shares it; a failure is forgotten so the next caller asks again.
 * With gen, a document fetched for another generation is not reused. fresh asks again whatever is on the way.
 */
export function loadSite(gen?: number, fresh = false): Promise<Site> {
  const c = current;
  if (c && !fresh && (gen === undefined || c.gen === undefined || c.gen === gen)) return c.promise;
  set({ phase: 'loading', failed: null, retrying: fresh && status.phase !== 'ready' });
  const req = {
    gen,
    promise: Promise.all([
      getJSON<Wire>('site'),
      getJSON<LibTravel[]>('travels').catch(() => [] as LibTravel[]),
    ]).then(
      ([w, travels]) => {
        const site = adaptSite(w, travels);
        if (current === req) {
          wire = w;
          set({ site, phase: 'ready', failed: null, retrying: false });
          for (const fn of listeners) fn();
        }
        return site;
      },
      (err: unknown) => {
        if (current === req) {
          current = null;
          set({ phase: 'failed', failed: err instanceof Error ? err.message : String(err), retrying: false });
        }
        throw err;
      },
    ),
  };
  current = req;
  return req.promise;
}

/** What every screen knows of the site document: the newest answered, and the newest request's fate. */
export interface SiteStatus {
  site: Site | null;
  phase: 'loading' | 'slow' | 'failed' | 'ready';
  failed: string | null;
  retrying: boolean;
}

let status: SiteStatus = { site: null, phase: 'loading', failed: null, retrying: false };
const statusListeners = new Set<() => void>();

function set(next: Partial<SiteStatus>): void {
  status = { ...status, ...next };
  for (const l of statusListeners) l();
}

export function siteStatus(): SiteStatus {
  return status;
}

export function onSiteStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

/** onSite calls fn each time a new site document is loaded. */
export function onSite(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** retrySite asks again while the newest request failed. */
export function retrySite(): void {
  if (status.phase !== 'slow' && status.phase !== 'failed') return;
  loadSite(undefined, true).catch(() => undefined);
}

/** GenChanged says the server reloaded past the generation asked for. */
export class GenChanged extends Error {}

const kept = new Map<string, Promise<ArrayBuffer>>();

async function fetchBytes(path: string): Promise<ArrayBuffer> {
  const res = await fetch(url(path));
  if (!res.ok) throw new Error(`The server answered ${res.status} for ${path}.`);
  return res.arrayBuffer();
}

function keep(key: string, path: string, fresh: boolean): Promise<ArrayBuffer> {
  if (fresh) kept.delete(key);
  let p = kept.get(key);
  if (!p) {
    p = fetchBytes(path);
    const mine = p;
    kept.set(key, p);
    p.catch(() => kept.get(key) === mine && kept.delete(key));
    for (const k of kept.keys()) if (k !== key && k.split(':')[0] === key.split(':')[0]) kept.delete(k);
  }
  return p;
}

/** loadGeometry is the site's light table, kept while geometry_version is the same. */
export function loadGeometry(site: Site, fresh = false): Promise<ArrayBuffer> {
  return keep(`geometry:${site.geometry_version || site.gen}`, 'geometry', fresh);
}

/** loadScene is the scene model (.glb), kept while its version is the same; null for none. */
export function loadScene(site: Site, fresh = false): Promise<ArrayBuffer> | null {
  if (site.scene.kind === 'none' || !site.scene.url) return null;
  return keep(`scene:${site.scene.version || site.gen}`, site.scene.url, fresh);
}

/** forgetSite drops the document held, so the next loadSite fetches it again. */
export function forgetSite(): void {
  current = null;
}

const BUILTIN = new Set(['local', 'index', 'plan']);

/** title turns an id ("shed-north") into words ("Shed north"). */
export function title(id: string): string {
  const s = id.replace(/[-_]+/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

type SpanT = [number, number];
const lo = (s: SpanT) => Math.min(s[0], s[1]);
const hi = (s: SpanT) => Math.max(s[0], s[1]);
const overlap = (a: readonly SpanT[], b: readonly SpanT[]) => a.reduce((n, x) => n + b.reduce((m, y) => m + Math.max(0, Math.min(hi(x), hi(y)) - Math.max(lo(x), lo(y)) + 1), 0), 0);
const count = (a: readonly SpanT[]) => a.reduce((n, x) => n + hi(x) - lo(x) + 1, 0);

/** adaptSite makes the screens' site document from the server's. */
export function adaptSite(w: Wire, travels: readonly LibTravel[]): Site {
  const ctlIndex = new Map((w.controllers ?? []).map((c, i) => [c.id, i]));
  const stripSpans = (w.strips ?? []).map((s): SpanT[] => (s.spans ?? []).map((p) => [p.light, p.light + p.last - p.first]));
  const zoneSpans = new Map((w.zones ?? []).map((z) => [z.id, (z.spans ?? []).map((p) => [p[0] ?? 0, p[1] ?? 0] as SpanT)]));
  const devices = (w.zones ?? []).filter((z) => z.dimmer || z.device);
  // A device zone that only names another zone is that zone's dimmer, not a place of its own.
  const aliasOf = new Map(devices.flatMap((z) => (z.includes?.length === 1 && z.includes[0]?.zone ? [[z.id, z.includes[0].zone] as const] : [])));
  const placeZones = (w.zones ?? []).filter((z) => !aliasOf.has(z.id));
  const placeOfDevice = (id: string) => aliasOf.get(id) ?? id;
  const deviceOfPlace = new Map(devices.map((d) => [placeOfDevice(d.id), d.id]));
  // The whole house: a place with every light, else one made for it.
  const whole = placeZones.find((z) => w.lights > 0 && z.lights === w.lights)?.id;
  const everything = whole ?? (w.lights > 0 ? 'all' : '');
  const nameOf = (z: { id: string; name: string }) => (z.name === z.id ? title(z.id) : z.name);
  const also = (id: string) => w.also?.[id] ?? [];
  const rank = (list: readonly string[] | undefined, id: string) => {
    const i = list?.indexOf(id) ?? -1;
    return i < 0 ? Infinity : i;
  };
  const byOrder = <T,>(xs: T[], list: readonly string[] | undefined, id: (x: T) => string) => xs.sort((a, b) => rank(list, id(a)) - rank(list, id(b)));
  const places: Place[] = byOrder(placeZones, w.order?.places, (z) => z.id).map((z) => {
    const spans = zoneSpans.get(z.id) ?? [];
    const strips: number[] = [];
    const partial: number[] = [];
    stripSpans.forEach((ss, i) => {
      const n = overlap(ss, spans);
      if (n > 0) strips.push(i);
      if (n > 0 && n < count(ss)) partial.push(i);
    });
    const zones = devices.filter((d) => overlap(zoneSpans.get(d.id) ?? [], spans) > 0).map((d) => d.id);
    const dev = deviceOfPlace.get(z.id);
    return {
      id: z.id, name: nameOf(z), also: also(z.id), ...(dev ? { zone: dev } : {}), ...(z.id === everything ? { everything: true } : {}),
      ...(z.renamed ? { renamed: true } : {}), lights: z.lights, spans, strips, partial, zones,
    };
  });
  if (everything === 'all') {
    places.push({ id: 'all', name: 'Everything', everything: true, also: also('all'), lights: w.lights, spans: [[0, w.lights - 1]], strips: stripSpans.map((_, i) => i), partial: [], zones: devices.map((d) => d.id) });
  }
  const strips: Strip[] = (w.strips ?? []).map((s, i) => {
    const ss = stripSpans[i] ?? [];
    const own = places.find((p) => p.spans && count(p.spans) === count(ss) && overlap(p.spans, ss) === count(ss));
    const containing = places.filter((p) => p !== own && overlap(p.spans ?? [], ss) === count(ss)).sort((a, b) => a.lights - b.lights);
    const zone = devices.find((d) => overlap(zoneSpans.get(d.id) ?? [], ss) > 0)?.id ?? '';
    const rung = (p: Place) => ({ place: p.id, name: p.name, also: also(p.id), named: true, ...(p.zone ? { zone: p.zone } : {}), ...(p.everything ? { everything: true } : {}), lights: p.lights });
    return {
      id: s.id, name: s.name, place: own?.id ?? `run:${s.id}`, controller: ctlIndex.get(s.controller) ?? 0,
      spans: ss, first: Math.min(...ss.map(lo)), last: Math.max(...ss.map(hi)), ...(s.reversed ? { reversed: true } : {}), ...(s.renamed ? { renamed: true } : {}),
      lights: s.lights, dead: s.dead, length: s.length_m, pitch: s.pitch, condition: s.condition as Strip['condition'], drawn: s.drawn, zone,
      ladder: [own ? { ...rung(own), strip: true } : { place: `run:${s.id}`, name: s.name, also: also(`run:${s.id}`), strip: true, lights: s.lights }, ...containing.map(rung)],
    };
  });
  const controllers: Controller[] = (w.controllers ?? []).map((c, i) => ({
    id: c.id, name: c.name, first: c.base, lights: c.lights,
    strips: strips.flatMap((s, k) => (s.controller === i ? [k] : [])),
    at: c.at ? { x: c.at[0] ?? 0, y: c.at[1] ?? 0, z: c.at[2] ?? 0 } : null,
    outputs: c.outputs ?? [],
  }));
  // The columns: each strip under the smallest place of whole strips holding it that is not a zone or the house, else its own.
  const zonePlaces = new Set(devices.map((d) => placeOfDevice(d.id)));
  const byPlace = new Map<string, Column>();
  strips.forEach((s, k) => {
    const p = places.filter((p) => !p.everything && !zonePlaces.has(p.id) && (p.partial ?? []).length === 0 && (p.strips ?? []).includes(k)).sort((a, b) => a.lights - b.lights)[0];
    const id = p?.id ?? s.place;
    const c = byPlace.get(id) ?? { place: id, name: p?.name ?? s.name, strips: [] };
    c.strips!.push(k);
    byPlace.set(id, c);
  });
  const columns = [...byPlace.values()].sort((a, b) => rank(w.order?.places, a.place) - rank(w.order?.places, b.place) || a.strips![0]! - b.strips![0]!);
  const zones: Zone[] = byOrder([...devices], w.order?.zones, (d) => placeOfDevice(d.id)).map((d) => {
    const ks = strips.flatMap((s, k) => (s.zone === d.id ? [k] : []));
    return {
      id: d.id, name: d.device?.name ?? nameOf(d), place: placeOfDevice(d.id), ...(d.travel ? { travel: d.travel } : {}),
      strips: ks, columns: columns.filter((c) => c.strips!.some((k) => ks.includes(k))),
    };
  });
  const nodes = (w.corners ?? []).flatMap((c) => (c.at ? [{ id: c.id, at: { x: c.at[0] ?? 0, y: c.at[1] ?? 0, z: c.at[2] ?? 0 } }] : []));
  const kinds = new Set(['flow', 'local', 'index', 'axis', 'radial', 'route', 'plan', 'angular']);
  // Each strip by itself, the wiring's order and the plan's are travels but not paths (workshop/paths).
  const pathKinds = new Set(['flow', 'route', 'angular', 'radial', 'axis']);
  const travelList: Travel[] = (travels.length > 0 ? travels : (w.travels ?? []).map((t) => ({ ...t, fields: { kind: t.kind } }))).map((t) => ({
    id: t.id, name: 'name' in t && t.name ? t.name : title(t.id),
    kind: (kinds.has(t.kind) ? t.kind : 'local') as Travel['kind'],
    source: t.saved ? 'saved' : BUILTIN.has(t.id) ? 'builtin' : 'config',
    path: pathKinds.has(t.kind), version: JSON.stringify(t.fields ?? {}), def: t.fields ?? {},
    handle: handleOf(t.fields ?? { kind: t.kind }, nodes),
  }));
  const placeSpans = new Map(places.map((p) => [p.id, p.spans ?? []]));
  const groups: Group[] = byOrder([...(w.groups ?? [])], w.order?.groups, (g) => g.id).map((g) => {
    const lights = new Set<number>();
    for (const id of g.zones ?? []) for (const sp of placeSpans.get(id) ?? []) for (let i = lo(sp); i <= hi(sp); i++) lights.add(i);
    const sorted = [...lights].sort((a, b) => a - b);
    const spans: SpanT[] = [];
    for (const i of sorted) {
      const last = spans[spans.length - 1];
      if (last && last[1] === i - 1) last[1] = i;
      else spans.push([i, i]);
    }
    return { id: g.id, name: g.name || title(g.id), places: g.zones ?? [], also: also(g.id), lights: lights.size, spans };
  });
  return {
    gen: w.gen, lights: w.lights, everything, places, groups, new_group_after: '', columns, zones, strips, controllers,
    travels: travelList, default_travel: w.default_travel,
    patterns: (w.effects ?? []).map((e) => ({
      id: e.id, name: e.name, ...(e.show ? { show: true } : {}), settings: (e.params ?? []) as Site['common_settings'],
      ...(e.wled ? { wled: { fx: e.wled.fx, name: e.wled.name } } : {}), gaps: 'never',
    })),
    common_settings: (w.common ?? []) as Site['common_settings'],
    palettes: (w.palettes ?? []).map((p) => ({
      id: p.id, name: p.name, ...(p.wled === undefined ? {} : { wled: p.wled }),
      stops: (p.stops ?? []).map((s) => ({ at: Number(s?.[0] ?? 0), color: String(s?.[1] ?? '#000000') })),
      ...(p.interpolate === 'step' ? { step: true } : {}), ...(p.wrap ? { wrap: true } : {}),
    })),
    cameras: w.camera ? [{ id: 'default', name: 'Default', ...w.camera }] : [],
    nodes,
    scene: w.scene
      ? { kind: 'model', url: 'scene', version: w.scene.version, layers: w.scene.layers as Site['scene']['layers'], ...(w.auto_rotate ? { auto_rotate: true } : {}) }
      : { kind: 'none', url: '', version: '', layers: [] },
    geometry_version: w.geometry_version,
  };
}

/** handleOf is a travel's handle, from its definition: what it draws on the house and its two directions' words. */
export function handleOf(def: Def, nodes: readonly NodeAt[]): TravelHandle {
  const pt = (p: HandlePoint): TravelPoint => ({ ...(p.node ? { node: p.node } : {}), at: p.at ? { x: p.at[0], y: p.at[1], z: p.at[2] } : null });
  const at = (v: unknown) => {
    const p = pointOf(v, nodes);
    return p ? { start: pt(p) } : {};
  };
  switch (kindOf(def)) {
    case 'flow':
      return { kind: 'path', ...(typeof def.origin === 'string' ? at(def.origin) : {}), ...directionWords({ kind: 'path' }) };
    case 'axis': {
      const dir = axisDirection(def, nodes);
      const [x, y, z] = dir;
      const across = Math.hypot(x, y);
      const upright = Math.abs(z) > across;
      return { kind: 'arrow', direction: { x, y, z }, upright, ...(across > 1e-9 ? { heading: wrap((Math.atan2(y, x) * 180) / Math.PI) } : {}), ...directionWords({ kind: 'arrow', dir, upright }) };
    }
    case 'radial':
      return { kind: 'pin', ...at(def.center), horizontal: def.horizontal === true, ...directionWords({ kind: 'pin' }) };
    case 'angular':
      return { kind: 'around', ...at(def.center), lap: meters(def.lap) ?? 10, angle: degrees(def.angle) ?? 0, ...directionWords({ kind: 'around' }) };
    case 'route': {
      const pts = Array.isArray(def.points) ? (def.points as unknown[]) : [];
      const lap = meters(def.lap);
      return { kind: 'route', points: pts.map((p) => pt(pointOf(p, nodes) ?? { node: '', at: null })), closed: def.closed !== false, ...(lap !== null ? { lap } : {}), ...directionWords({ kind: 'route' }) };
    }
  }
  return { kind: 'none', ...directionWords({ kind: 'none' }) };
}

/**
 * lightOf is GET /lights/{pixel}'s reply as the screens read it: its strip
 * by index, its number along the strip, its place and zone from the strip,
 * and the output it is on from its controller's outputs.
 */
export function lightOf(w: WireLight, site: Site): Light {
  const strip = w.strip ? (site.strips?.findIndex((s) => s.id === w.strip) ?? -1) : -1;
  const s = strip >= 0 ? site.strips?.[strip] : undefined;
  const ctl = site.controllers?.find((c) => c.id === w.controller);
  const out = ctl?.outputs?.find((o) => w.index >= o.start && w.index < o.start + o.count);
  return {
    gen: site.gen,
    pixel: w.light,
    strip,
    strip_id: w.strip ?? '',
    number: w.offset + 1,
    of: s?.lights ?? 0,
    place: s?.place ?? '',
    zone: s?.zone ?? w.zones?.[0] ?? '',
    controller: w.controller,
    output: out?.output ?? 0,
    index: w.index,
    output_light: out ? w.index - out.start + 1 : 0,
    position: s?.drawn ? 'estimated' : 'none',
    dead: w.dead,
  };
}

/**
 * pitchOf is the pitch the engine resolves a place's lengths at: the most
 * common strip pitch among its lights, the smaller on a tie; 0 for none.
 */
export function pitchOf(site: Site | null, spans: readonly (readonly [number, number])[]): number {
  const n = new Map<number, number>();
  for (const s of site?.strips ?? []) {
    if (!s.pitch) continue;
    let k = 0;
    for (const [a, b] of s.spans ?? []) for (const [c, d] of spans) k += Math.max(0, Math.min(b, d) - Math.max(a, c) + 1);
    if (k > 0) n.set(s.pitch, (n.get(s.pitch) ?? 0) + k);
  }
  let best = 0;
  let bestN = 0;
  for (const [p, k] of n) if (k > bestN || (k === bestN && p < best)) [best, bestN] = [p, k];
  return best;
}
