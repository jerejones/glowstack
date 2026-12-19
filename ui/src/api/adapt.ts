// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The topics the screens read (model.ts), made from what the socket sends
// (types.gen.ts) and the site document. Pure, so node --test runs it.

import type {
  CalibrationTopic, ControllerHealth, Dimmers, Health, House, HouseLook, Library, LibraryLook, LibraryShow, Mine,
  PlaceRef, Power, ScheduleTopic, SeeThrough, ShowView, Site, Strips, Topics, TimedLook, Where, WorkshopTopics,
} from './model.ts';
import { minus } from './ranges.ts';
import type { DimmersReply, Health as WireHealth, HouseUpdate, Layer, LibShow, Preset, ScheduleState, State, TimedRun as WireRun } from './types.gen.ts';

/** Everything the socket has sent, by topic, newest only. */
export interface Wire {
  site_gen?: number;
  house?: HouseUpdate;
  dimmers?: DimmersReply;
  presets?: Preset[];
  shows?: LibShow[];
  schedule?: ScheduleState;
  health?: WireHealth;
  calibration?: State;
}

/** dur reads a show duration ("1m30s", "250 ms", "1.5 min") as seconds; 0 for none. */
export function dur(s: string | undefined): number {
  if (!s) return 0;
  let n = 0;
  for (const m of s.replaceAll(/\s/g, '').matchAll(/([\d.]+)(?:\/([\d.]+))?(ms|min|h|m|s)/g)) {
    const den = Number(m[2] ?? 1);
    if (!(den > 0)) continue;
    const v = Number(m[1]) / den;
    n += m[3] === 'h' ? v * 3600 : m[3] === 'm' || m[3] === 'min' ? v * 60 : m[3] === 'ms' ? v / 1000 : v;
  }
  return n;
}

const NO_SEE: SeeThrough = { mode: 'off', amount: 0, gaps: false };
const SEE_MODE: Record<string, SeeThrough['mode']> = { add: 'adds', max: 'brighter', multiply: 'tints' };

/** seeThrough reads a look's blend and opacity (kit/seeThrough.ts): Off only when it covers what is under it. */
export function seeThrough(params: Record<string, unknown> | null | undefined): SeeThrough {
  const amount = typeof params?.opacity === 'number' ? params.opacity : 1;
  const mode = SEE_MODE[String(params?.blend)] ?? (amount < 0.9995 ? 'mixes' : 'off');
  return mode === 'off' ? NO_SEE : { mode, amount, gaps: false };
}

/** meet says whether two lists of spans, either way round, share a light. */
const meet = (a: readonly (readonly number[])[] | null, b: readonly (readonly number[])[] | null) =>
  (a ?? []).some(([x = 0, y = 0]) => (b ?? []).some(([p = 0, q = 0]) => Math.min(x, y) <= Math.max(p, q) && Math.max(x, y) >= Math.min(p, q)));

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const UNABLE: Record<string, [string, string]> = {
  not_wired: ["strip isn't wired yet", "strips aren't wired yet"],
  repair: ['strip needs repair', 'strips need repair'],
  replace: ['strip is to be replaced', 'strips are to be replaced'],
};

/** whereOf names what a layer or preset lights: its targets less its exceptions. */
export function whereOf(site: Site | null, targets: readonly string[], except: readonly string[] = []): Where {
  // 'all' is the whole house: its place, else every light.
  const whole = (id: string) => (id === 'all' ? site?.places?.find((x) => x.id === site.everything) : undefined);
  const ref = (id: string): PlaceRef => {
    const p = site?.places?.find((x) => x.id === id) ?? site?.places?.find((x) => x.zone === id) ?? whole(id);
    if (!p && id === 'all') return { id, name: 'Everything', listed: false };
    if (p) return { id: p.id, name: p.name, listed: true };
    const s = id.startsWith('run:') ? site?.strips?.find((x) => `run:${x.id}` === id) : undefined;
    return { id, name: s?.name ?? id.replace(/^run:/, ''), listed: false };
  };
  const spansOf = (id: string): [number, number][] => {
    const p = site?.places?.find((x) => x.id === id || x.zone === id) ?? whole(id);
    if (p) return (p.spans ?? []) as [number, number][];
    if (id === 'all' && site?.lights) return [[0, site.lights - 1]];
    const s = site?.strips?.find((x) => `run:${x.id}` === id || x.place === id);
    return (s?.spans ?? []) as [number, number][];
  };
  const t = targets.map(ref);
  const ranges = (ids: readonly string[]) => ids.flatMap(spansOf).map(([a, b]): [number, number] => a <= b ? [a, b] : [b, a]);
  const spans = minus(ranges(targets), ranges(except));
  const lights = spans.reduce((n, [a, b]) => n + b - a + 1, 0);
  const words = t.map((r) => r.name).join(', ');
  const e = except.map(ref);
  return { targets: t, except: e, name: e.length > 0 ? `${words} except ${e.map((r) => r.name).join(', ')}` : words, spans, lights };
}

const effectName = (site: Site | null, id: string) => site?.patterns?.find((p) => p.id === id)?.name ?? id;

export function houseLook(site: Site | null, presets: readonly Preset[], l: Layer): HouseLook {
  const preset = l.preset ? presets.find((p) => p.id === l.preset) : undefined;
  const pattern = l.effect ?? preset?.effect ?? '';
  // The look's own settings over its preset's: what the layer sets, and what it comes to.
  const settings = l.params ?? {};
  const values = preset?.params ? { ...preset.params, ...settings } : settings;
  const targets = l.targets && l.targets.length > 0 ? l.targets : l.target ? [l.target] : [];
  const about = preset?.about;
  return {
    id: l.id, name: l.name || preset?.name || effectName(site, pattern), look: l.preset ?? '', pattern,
    place: whereOf(site, targets, l.except ?? []), travel: typeof values.travel === 'string' ? values.travel : '',
    brightness: typeof values.brightness === 'number' ? values.brightness : 1, settings, values, pitch: l.pitch,
    until: l.expires ?? null, ends: null, owner: l.owner ?? '', started: l.created, changed_by: null, changed_at: l.updated,
    line: about?.line ?? '', tags: about?.tags ?? [], main: about?.main ?? [], travel_kind: 'local', moves: about?.moves ?? false,
    see_through: seeThrough(values), described: about !== undefined,
    showing: l.occlusion === 'all' ? 'hidden' : l.occlusion === 'part' ? 'part' : 'all',
    hidden_by: [], cells: null, covered: null, not_showing: null, cant_light: null,
  };
}

/**
 * houseOf is the house's stack. Each look says what covers it (the engine's occlusion, by the looks above it that
 * cover and share its lights) and what of it cannot light: its strips' condition, else controllers that do not answer.
 */
export function houseOf(site: Site | null, presets: readonly Preset[], h: HouseUpdate, health?: WireHealth, dimmers?: DimmersReply): House {
  const layers = (h.layers ?? []).filter((l) => !l.ephemeral);
  const looks = layers.map((l) => houseLook(site, presets, l));
  looks.forEach((k, i) => {
    const l = layers[i]!;
    const spans = k.place.spans;
    if (l.occlusion === 'part' || l.occlusion === 'all') {
      k.hidden_by = looks
        .filter((o, j) => layers[j]!.position < l.position && o.see_through.mode === 'off' && meet(o.place.spans, spans))
        .map((o) => ({ id: o.id, name: o.name }));
      const names = k.hidden_by.map((o) => o.name).join(', ');
      if (l.occlusion === 'all') k.not_showing = { step: 'look', cause: 'covered', text: names ? `hidden under ${names}` : 'hidden under the looks above it' };
    }
    if (k.not_showing) return;
    const under = (site?.strips ?? []).filter((s) => meet(s.spans, spans));
    const unable = under.filter((s) => s.condition !== 'working');
    if (unable.length > 0) {
      const cause = unable[0]!.condition;
      const same = unable.every((s) => s.condition === cause);
      const text = same ? plural(unable.length, ...UNABLE[cause]!) : plural(unable.length, "strip can't light", "strips can't light");
      if (unable.length === under.length) k.not_showing = { step: 'strips', cause, text };
      else k.cant_light = { step: 'strips', cause, text };
      return;
    }
    const silent = under.filter((s) => {
      const c = site?.controllers?.[s.controller];
      return c !== undefined && health?.controllers?.[c.id]?.reachable === false;
    });
    if (silent.length > 0) k.cant_light = { step: 'controllers', cause: 'unanswered', text: plural(silent.length, "strip isn't answering", "strips aren't answering") };
  });
  const places = new Map<string, string[]>();
  for (const l of looks) for (const t of l.place.targets ?? []) places.set(t.id, [...(places.get(t.id) ?? []), l.id]);
  const dims = dimmers
    ? `|${dimmers.master};${Object.entries(dimmers.zones ?? {})
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${k}=${v}`)
        .join(',')}`
    : '';
  return {
    looks, version: `${(h.layers ?? []).map((l) => `${l.id}@${l.updated}`).join(',')}${dims}`,
    places: [...places].map(([id, ids]) => ({ id, looks: ids, whole: true })), under_put_on: [], zones: [],
  };
}

export function dimmersOf(site: Site | null, d: DimmersReply): Dimmers {
  return {
    house: { level: d.master, by: null, at: null },
    zones: (site?.zones ?? []).map((z) => ({ zone: z.id, name: z.name, level: d.zones?.[z.id] ?? 1, by: null, at: null })),
  };
}

export function stripsOf(site: Site | null, h: WireHealth | undefined): Strips {
  return {
    gen: site?.gen ?? 0,
    strips: (site?.strips ?? []).map((s) => {
      const c = site?.controllers?.[s.controller];
      const ch = c ? h?.controllers?.[c.id] : undefined;
      return { id: s.id, condition: s.condition ?? 'working', answers: ch?.reachable ?? null, sending: ch?.sending ?? false };
    }),
  };
}

export function libraryOf(presets: readonly Preset[], shows: readonly LibShow[] | undefined): Library {
  const looks: LibraryLook[] = presets.map((p) => ({
    id: p.id, name: p.name || p.id, pattern: p.effect, favorite: p.pinned, source: p.source === 'saved' ? 'saved' : 'config',
    ...(p.shadows ? { shadows: true } : {}), travel: typeof p.params?.travel === 'string' ? p.params.travel : '',
    thumb: `presets/${encodeURIComponent(p.id)}/thumb.png`, line: p.about?.line ?? '', tags: p.about?.tags ?? [],
    main: p.about?.main ?? [], travel_kind: 'local', moves: p.about?.moves ?? false, see_through: seeThrough(p.params), described: p.about !== undefined,
  }));
  return { looks, ...(shows ? { shows: shows.map(libraryShow) } : {}) };
}

/** Match the renderer's showClock. Zero means the show never ends. */
export function showLength(s: LibShow): number {
  return dur(s.length) || Math.max(0, ...(s.cues ?? []).map((c) => dur(c.at) + dur(c.for)));
}

function libraryShow(s: LibShow): LibraryShow {
  return {
    id: s.id, name: s.name || s.id, source: s.saved ? 'saved' : 'config', version: JSON.stringify(s), length: showLength(s),
    loop: s.loop ?? false, hold: s.hold ?? true, acts: s.acts?.length ?? 0, cues: s.cues?.length ?? 0,
    contains: (s.cues ?? []).map((c) => c.effect), in: [],
  };
}

/**
 * showView is a show as the editor reads it; keys name its cues and acts (their places in the list by default), and
 * shows are the ids a cue may play as a show inside this one.
 */
export function showView(site: Site | null, s: LibShow, shows: readonly string[], keys?: { cues: readonly string[]; acts: readonly string[] }): ShowView {
  const cues = (s.cues ?? []).map((c, i) => {
    const at = dur(c.at);
    const f = dur(c.for);
    return {
      key: keys?.cues[i] ?? String(i), name: c.name ?? '', pattern: c.effect, is_show: shows.includes(c.effect), at, for: f, end: at + f,
      fade_in: dur(c.fade_in), fade_out: dur(c.fade_out), place: c.target ?? '', place_name: c.target ? whereOf(site, [c.target]).name : '',
      travel: typeof c.params?.travel === 'string' ? c.params.travel : '', blend: c.blend ?? '', opacity: c.opacity ?? 1,
      brightness: c.brightness ?? 1, reverse: c.reverse ?? false, settings: c.params ?? {}, light: [],
    };
  });
  const acts = (s.acts ?? []).map((a, i) => ({ key: keys?.acts[i] ?? String(i), name: a.name, at: dur(a.at), for: dur(a.for), end: dur(a.at) + dur(a.for) }));
  return {
    show: s.id, version: JSON.stringify(s), draft: false, base: '', source: s.saved ? 'saved' : 'config', name: s.name || s.id,
    changed: false, unsaved: false, length: showLength(s), length_set: dur(s.length), loop: s.loop ?? false, hold: s.hold ?? true, speed: s.speed ?? 1,
    acts, cues, saved: null, drawn: '', problem: null, contains: cues.map((c) => c.pattern), in: [],
  };
}

type WirePower = NonNullable<DimmersReply['power']>;

/** A limit at work: the supply (output 0) or an output that holds its lights back, its lights and its scale. */
interface Limit {
  controller: string;
  output: number;
  spans: [number, number][];
  scale: number;
}

const scaleOf = (max: number, asked: number) => (max > 0 && asked > max ? max / asked : 1);

function limitsOf(site: Site | null, p: WirePower): Limit[] {
  return (p.controllers ?? []).flatMap((c) => {
    const ctl = site?.controllers?.find((x) => x.id === c.id);
    if (!ctl) return [];
    const out: Limit[] = c.held ? [{ controller: c.id, output: 0, spans: [[ctl.first, ctl.first + ctl.lights - 1]], scale: scaleOf(c.max_ma, c.requested_ma) }] : [];
    for (const o of c.outputs ?? []) {
      const r = ctl.outputs?.find((x) => x.output === o.output);
      if (o.held && r) out.push({ controller: c.id, output: o.output, spans: [[ctl.first + r.start, ctl.first + r.start + r.count - 1]], scale: scaleOf(o.max_ma, o.requested_ma) });
    }
    return out;
  });
}

/** heldText is the line under a look's brightness when a power limit holds it back. */
function heldText(asked: number, shows: number, part: boolean, by: readonly Limit[]): string {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const supplies = by.filter((l) => l.output === 0).length;
  const why = supplies === 1 ? 'the power supply is at its limit' : supplies > 1 ? 'the power supplies are at their limit' : by.length === 1 ? "a controller's output is at its limit" : "controllers' outputs are at their limit";
  return `You asked for ${pct(asked)}. ${part ? 'Part of it shows' : 'The house shows'} ${pct(shows)}: ${why}.`;
}

/** powerOf is the power topic: each controller's scale and outputs at their limit, and how bright each house look shows. */
export function powerOf(site: Site | null, looks: readonly HouseLook[], d: DimmersReply | undefined): Power | undefined {
  if (!d?.power) return undefined;
  const limits = limitsOf(site, d.power);
  return {
    looks: looks.map((l) => {
      const spans = (l.place.spans ?? []) as [number, number][];
      const by = limits.filter((m) => meet(m.spans, spans));
      if (by.length === 0) return { id: l.id, delivered: l.brightness, held: null };
      let lights = 0;
      for (const [a, b] of spans) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (by.some((m) => meet(m.spans, [[i, i]]))) lights++;
      const shows = l.brightness * Math.min(...by.map((m) => m.scale));
      return {
        id: l.id, delivered: shows,
        held: { lights, shows, by: by.map((m) => ({ controller: m.controller, output: m.output })), reason: by.some((m) => m.output === 0) ? 'supply' : 'output', text: heldText(l.brightness, shows, lights < l.place.lights, by) },
      };
    }),
    controllers: (d.power.controllers ?? []).map((c) => ({
      controller: c.id, scale: scaleOf(c.max_ma, c.requested_ma), at_limit: [...(c.held ? [0] : []), ...(c.outputs ?? []).filter((o) => o.held).map((o) => o.output)],
    })),
  };
}

export function healthOf(site: Site | null, h: WireHealth, power?: WirePower | null): Health {
  const draws = new Map((power?.controllers ?? []).map((p) => [p.id, p]));
  const controllers: ControllerHealth[] = (site?.controllers ?? []).map((c) => {
    const ch = h.controllers?.[c.id];
    const strips = c.strips ?? [];
    const p = draws.get(c.id);
    // A controller that does not answer and is expected to be off is powered off, not a problem.
    const off = ch?.reachable === false && ch.expected_off === true;
    return {
      id: c.id, name: c.name, state: off ? 'powered_off' : ch?.reachable === false ? 'not_answering' : ch?.sending ? 'lighting' : 'idle',
      ...(off ? { why: 'expected' as const } : {}), ...(ch?.expected_off ? { expected: true } : {}),
      answers: ch?.reachable ?? null, sending: ch?.sending ?? false, since: null, last_answered: ch?.last_seen ?? null,
      notes: ch?.mismatches ?? [], reboots: ch?.reboots ?? 0, problems: ch?.error ? [ch.error] : [], host: '', lights: c.lights, strips,
      working: strips.filter((k) => (site?.strips?.[k]?.condition ?? 'working') === 'working').length, lit: null,
      power: p
        ? {
            known: p.known, drawn_ma: p.drawn_ma, max_ma: p.max_ma, held: p.held, strips: [],
            outputs: (p.outputs ?? []).map((o) => ({ output: o.output, drawn_ma: o.drawn_ma, max_ma: o.max_ma, held: o.held, full_ma: o.full_ma })),
          }
        : null,
      frames: null, last: null,
    };
  });
  const byCondition = new Map<string, number[]>();
  (site?.strips ?? []).forEach((s, i) => byCondition.set(s.condition ?? 'working', [...(byCondition.get(s.condition ?? 'working') ?? []), i]));
  const lightsOf = (ks: number[]) => ks.reduce((n, k) => n + (site?.strips?.[k]?.lights ?? 0), 0);
  return {
    needs: [
      ...controllers.filter((c) => c.state === 'not_answering').map((c) => ({ kind: 'not_answering' as const, tile: 'controllers' as const, controller: c.id, text: `${c.name} is not answering.` })),
      ...controllers.filter((c) => c.power?.held || c.power?.outputs?.some((o) => o.held)).map((c) => ({ kind: 'at_limit' as const, tile: 'power' as const, controller: c.id, text: `${c.name} is at its power limit.` })),
    ],
    controllers, unassigned: { strips: [], lights: 0 },
    strips: [...byCondition].map(([condition, strips]) => ({ condition: condition as 'working', strips, lights: lightsOf(strips) })),
    frames: { fps: h.fps ?? 0, target: 0, late_hour: 0, late: 0, drawn_hour: 0, hour: [] },
  };
}

const runOf = (r: WireRun): NonNullable<TimedLook['next']> => ({
  timed: r.timed, date: r.date, start: r.start, end: r.end, status: r.status ?? (r.runs ? 'unknown' : 'does_not_run'),
  ...(r.look ? { look: r.look } : {}), ...(r.why ? { why: r.why } : {}),
});

/** nightOf is a night as the API sends it (GET schedule/night, or the topic's) as the screens read it. */
export function nightOf(n: ScheduleState['night']): ScheduleTopic['night'] {
  return { date: n.date, from: n.from, to: n.to, sunset: n.sunset, runs: (n.runs ?? []).map(runOf), notes: n.notes ?? {}, automation: [] };
}

export function scheduleOf(site: Site | null, presets: readonly Preset[], s: ScheduleState): ScheduleTopic {
  const timed: TimedLook[] = (s.entries ?? []).map((e) => {
    const look = presets.find((p) => p.id === e.look);
    const place = e.place ? whereOf(site, [e.place]).name : '';
    const name = look?.name || e.look;
    const next = s.next?.[e.id];
    return {
      id: e.id, rev: JSON.stringify(e), look: e.look, place: e.place, start: e.start, end: e.end, days: e.days ?? [],
      brightness: e.brightness ?? null, on: e.on, armed: e.armed, look_name: name, place_name: place,
      text: `${name}${place ? ` on ${place}` : ''}`, next: next ? runOf(next) : null,
    };
  });
  return {
    location: s.location, location_from: s.location_from as ScheduleTopic['location_from'], time_zone: s.time_zone,
    time_zone_from: s.location?.time_zone ? 'site' : 'server', problem: null, timed,
    night: nightOf(s.night),
    record_from: null,
  };
}

/** topicsOf derives every topic the screens read from what the socket sent. */
export function topicsOf(w: Wire, site: Site | null, practice: boolean, mine: Mine): Topics & WorkshopTopics {
  const presets = w.presets ?? [];
  const house = w.house ? houseOf(site, presets, w.house, w.health, w.dimmers) : undefined;
  const power = powerOf(site, house?.looks ?? [], w.dimmers);
  const cal: CalibrationTopic | undefined = w.calibration ? { practice, session: w.calibration as CalibrationTopic['session'] } : undefined;
  return {
    server: { version: '', boot: '', gen: w.site_gen ?? site?.gen ?? 0, practice, started: '', zone: '' },
    ...(house ? { house } : {}),
    ...(site ? { strips: stripsOf(site, w.health) } : {}),
    ...(w.dimmers ? { dimmers: dimmersOf(site, w.dimmers) } : {}),
    ...(w.presets ? { looks: libraryOf(presets, w.shows) } : {}),
    ...(power ? { power } : {}),
    mine,
    ...(w.health ? { health: healthOf(site, w.health, w.dimmers?.power) } : {}),
    ...(cal ? { calibration: cal } : {}),
    ...(w.schedule ? { schedule: scheduleOf(site, presets, w.schedule) } : {}),
    ...(w.shows ? { shows: { shows: w.shows.map((s, _, all) => showView(site, s, all.map((x) => x.id))) } } : {}),
  };
}
