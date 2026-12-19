// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// This screen's own drafts: the try-on, the shows being edited (with their
// one undo list), the rehearsal and the travel paths being drawn. None of
// them reaches the house until it is put on or saved; the socket's preview
// shows the try-on or the rehearsal on this screen alone.

import { houseLook, showLength, showView } from './adapt.ts';
import type { FeedShow } from './feed.ts';
import type {
  LifetimeSet, PathDraft, PlaceSet, Rehearse, RehearsalState, ShowEditing, ShowEditOffer, ShowView, TryOn, TryOnLook,
} from './model.ts';
import { randomID } from './http.ts';
import { showTime, wireTime } from './rehearsal.ts';
import { pitchOf } from './site.ts';
import type { Preview } from './socket.ts';
import { store } from './store.ts';
import type { Layer, LibShow, ShowAct, ShowCue } from './types.gen.ts';

/** One look being tried on. look is a preset id, pattern an effect id; edit names the house layer it changes. */
export interface Item {
  item: string;
  edit?: string;
  look: string;
  pattern: string;
  targets: string[];
  except: string[];
  settings: Record<string, unknown>;
  lifetime: LifetimeSet | null;
}

interface ShowDraft {
  show: LibShow;
  cueKeys: string[];
  actKeys: string[];
  /** The library's copy when editing began, as JSON; '' for a new show. */
  base: string;
}

interface Step {
  show: string;
  text: string;
  before: ShowDraft | null;
  after: ShowDraft | null;
}

let items: Item[] = [];
let tryVersion = 0;
const shows = new Map<string, ShowDraft>();
let undos: Step[] = [];
let redos: Step[] = [];
let editVersion = 0;
let rehearsal: RehearsalState | null = null;
let paths: PathDraft[] = [];
let pathSeq = 0;
const listeners = new Set<() => void>();

/** onDrafts tells fn whenever a draft changes (main.tsx sends the preview again). */
export function onDrafts(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const merge = (old: Record<string, unknown>, next: Record<string, unknown> | undefined) => {
  const out = { ...old };
  for (const [k, v] of Object.entries(next ?? {})) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
};

const presets = () => store.getSnapshot().wire.presets ?? [];
const houseLayers = () => store.getSnapshot().wire.house?.layers ?? [];
const wireShows = () => store.getSnapshot().wire.shows ?? [];

/** bodyOf is an item as a POST /layers body (try-on previews and put-on). */
export function bodyOf(it: Item): Record<string, unknown> {
  return {
    ...(it.look ? { preset: it.look } : { effect: it.pattern }),
    targets: it.targets, ...(it.except.length > 0 ? { except: it.except } : {}),
    params: it.settings,
  };
}

function tryLook(it: Item): TryOnLook {
  const site = store.site();
  const layer: Layer = {
    id: it.item, target: it.targets[0] ?? '', targets: it.targets, except: it.except,
    ...(it.look ? { preset: it.look } : { effect: it.pattern }), params: it.look ? merge(presets().find((p) => p.id === it.look)?.params ?? {}, it.settings) : it.settings,
    seed: 0, created: '', updated: '', position: 0, occlusion: 'none', pitch: 0,
  };
  const h = houseLook(site, presets(), layer);
  return {
    item: it.item, ...(it.edit ? { edit: it.edit } : {}), name: h.name, look: it.look, pattern: h.pattern, place: h.place,
    settings: it.settings, values: h.values, pitch: pitchOf(site, h.place.spans ?? []), see_through: h.see_through, brightness: h.brightness,
    lifetime: it.lifetime, ends: null, sets: Object.keys(it.settings),
  };
}

function tryOnOf(): TryOn | null {
  if (items.length === 0) return null;
  return { version: String(tryVersion), looks: items.map(tryLook), dark: [], also: [], over: [] };
}

function draftView(d: ShowDraft): ShowView {
  const v = showView(store.site(), d.show, [...wireShows().map((s) => s.id), ...shows.keys()], { cues: d.cueKeys, acts: d.actKeys });
  const changed = JSON.stringify(d.show) !== d.base;
  const lib = wireShows().find((s) => s.id === d.show.id);
  return { ...v, draft: true, base: d.base, source: lib ? (lib.saved ? 'saved' : 'config') : 'new', changed, unsaved: changed };
}

function offer(s: Step | undefined): ShowEditOffer | null {
  if (!s) return null;
  return { step: String(undos.length), show: s.show, name: s.after?.show.name ?? s.before?.show.name ?? s.show, text: s.text, saved: false, refused: null };
}

function editingOf(): ShowEditing | undefined {
  if (shows.size === 0 && undos.length === 0 && redos.length === 0) return undefined;
  const offers: ShowEditing['offers'] = {};
  for (const id of new Set([...shows.keys(), ...undos.map((u) => u.show), ...redos.map((r) => r.show)])) {
    offers[id] = { undo: offer(undos.findLast((u) => u.show === id)), redo: offer(redos.findLast((r) => r.show === id)) };
  }
  const last = undos.at(-1);
  return {
    version: String(editVersion), undo: last?.text ?? null, undo_show: last?.show ?? null, offers,
    shows: [...shows.values()].map(draftView),
  };
}

function syncRehearsal(): boolean {
  if (!rehearsal) return false;
  const s = showDraft(rehearsal.show);
  const length = s ? showLength(s) : 0;
  const rate = rehearsal.clock.speed * (s?.speed ?? 1);
  const hold = s?.hold ?? true;
  if (rehearsal.length === length && rehearsal.clock.rate === rate && rehearsal.clock.hold === hold) return false;
  rehearsal = nextRehearsal({ show: rehearsal.show });
  return true;
}

let syncingWire = false;
store.subscribe(() => {
  if (syncingWire || !rehearsal) return;
  syncingWire = true;
  try {
    if (syncRehearsal()) publish();
  } finally {
    syncingWire = false;
  }
});

function publish(): void {
  syncRehearsal();
  const editing = editingOf();
  store.setDrafts({
    tryon: tryOnOf(), ...(editing ? { editing } : {}), ...(paths.length > 0 ? { paths } : {}), ...(rehearsal ? { rehearsal } : {}),
  });
  for (const fn of [...listeners]) fn();
}

// ---- try-on ----

/** tryItems is the try-on now, top first. */
export function tryItems(): readonly Item[] {
  return items;
}

function newItem(a: { look?: string; pattern?: string; edit?: string; place?: PlaceSet; settings?: Record<string, unknown>; lifetime?: LifetimeSet }): Item {
  const from = a.edit ? houseLayers().find((l) => l.id === a.edit) : undefined;
  const look = a.look ?? (a.pattern ? '' : (from?.preset ?? ''));
  const pattern = a.pattern ?? (look ? (presets().find((p) => p.id === look)?.effect ?? '') : (from?.effect ?? ''));
  const targets = a.place?.targets ?? (from ? (from.targets?.length ? from.targets : [from.target]) : ['all']);
  return {
    item: randomID().slice(0, 8), ...(a.edit ? { edit: a.edit } : {}), look, pattern, targets,
    except: a.place?.except ?? from?.except ?? [], settings: merge(a.look || a.pattern ? {} : (from?.params ?? {}), a.settings),
    lifetime: a.lifetime ?? null,
  };
}

/** tryStart replaces the try-on with one look; tryAdd puts another on top. */
export function tryStart(a: Parameters<typeof newItem>[0], add = false): Item {
  const it = newItem(a);
  items = add ? [it, ...items] : [it];
  tryVersion++;
  publish();
  return it;
}

/** tryChange changes an item (the top one by default). */
export function tryChange(a: { item?: string; look?: string; pattern?: string; settings?: Record<string, unknown>; place?: PlaceSet; add?: string; lifetime?: LifetimeSet }): Item | null {
  const i = a.item ? items.findIndex((x) => x.item === a.item) : 0;
  const it = items[i];
  if (!it) return null;
  const next: Item = { ...it };
  if (a.look !== undefined || a.pattern !== undefined) {
    next.look = a.look ?? '';
    next.pattern = a.pattern ?? presets().find((p) => p.id === a.look)?.effect ?? '';
  }
  if (a.settings) next.settings = merge(it.settings, a.settings);
  if (a.place) next.targets = a.place.targets ?? [];
  if (a.place) next.except = a.place.except ?? [];
  if (a.add && next.except.includes(a.add)) next.except = next.except.filter((id) => id !== a.add);
  else if (a.add && !next.targets.includes(a.add)) next.targets = [...next.targets, a.add];
  if (a.lifetime) next.lifetime = a.lifetime;
  items = items.map((x, j) => (j === i ? next : x));
  tryVersion++;
  publish();
  return next;
}

/** An edit replaces its Item, so it survives a reply for the previous version. */
export function tryApplied(submitted: readonly Item[]): void {
  const kept = items.filter((it) => !submitted.includes(it));
  if (kept.length === items.length) return;
  items = kept;
  tryVersion++;
  publish();
}

export function tryDrop(item: string): void {
  items = items.filter((x) => x.item !== item);
  tryVersion++;
  publish();
}

export function tryClear(): void {
  if (items.length === 0) return;
  items = [];
  tryVersion++;
  publish();
}

// ---- shows ----

const showFromLib = (s: LibShow): LibShow => JSON.parse(JSON.stringify(s)) as LibShow;
const secs = (n: number) => `${Math.round(n * 1000) / 1000}s`;

function draftOf(show: string): ShowDraft {
  const d = shows.get(show);
  if (d) return d;
  const lib = wireShows().find((s) => s.id === show);
  const s = lib ? showFromLib(lib) : { id: show, cues: [], saved: false };
  // The keys the library's view gives them (adapt.ts showView), so a first edit finds them.
  return { show: s, cueKeys: (s.cues ?? []).map((_, i) => String(i)), actKeys: (s.acts ?? []).map((_, i) => String(i)), base: lib ? JSON.stringify(lib) : '' };
}

const copy = (d: ShowDraft): ShowDraft => ({ show: showFromLib(d.show), cueKeys: [...d.cueKeys], actKeys: [...d.actKeys], base: d.base });

/** editShow applies fn to a copy of the show's draft as one undo step. */
export function editShow(show: string, text: string, fn: (d: ShowDraft) => string | undefined): string | null {
  const before = shows.has(show) ? copy(shows.get(show)!) : null;
  const d = copy(draftOf(show));
  const refused = fn(d);
  if (typeof refused === 'string') return refused;
  shows.set(show, d);
  undos.push({ show, text, before, after: copy(d) });
  redos = [];
  editVersion++;
  publish();
  return null;
}

export function cueOf(d: ShowDraft, key: string): number {
  return d.cueKeys.indexOf(key);
}

export function actOf(d: ShowDraft, key: string): number {
  return d.actKeys.indexOf(key);
}

/** cueFrom makes a cue from a look (a preset) or a pattern (an effect), in seconds. */
export function cueFrom(a: { look?: string; pattern?: string; name?: string; at: number; for?: number; fade_in?: number; fade_out?: number; place?: string; settings?: Record<string, unknown> }): ShowCue {
  const p = a.look ? presets().find((x) => x.id === a.look) : undefined;
  return {
    ...(a.name ? { name: a.name } : {}), effect: a.pattern ?? p?.effect ?? a.look ?? '', at: secs(a.at),
    ...(a.for !== undefined ? { for: secs(a.for) } : {}), ...(a.fade_in !== undefined ? { fade_in: secs(a.fade_in) } : {}),
    ...(a.fade_out !== undefined ? { fade_out: secs(a.fade_out) } : {}), ...(a.place ? { target: a.place } : {}),
    params: merge(p?.params ?? {}, a.settings),
  };
}

/** changeCue sets a cue's fields: times in seconds, settings merged (null removes one). */
export function changeCue(c: ShowCue, a: Record<string, unknown>): ShowCue {
  const out: ShowCue = { ...c };
  for (const k of ['at', 'for', 'fade_in', 'fade_out'] as const) if (typeof a[k] === 'number') out[k] = secs(a[k] as number);
  if (typeof a.name === 'string') out.name = a.name;
  if (typeof a.place === 'string') out.target = a.place;
  if (typeof a.blend === 'string') out.blend = a.blend;
  if (typeof a.opacity === 'number') out.opacity = a.opacity;
  if (typeof a.brightness === 'number') out.brightness = a.brightness;
  if (typeof a.reverse === 'boolean') out.reverse = a.reverse;
  let params = out.params ?? {};
  if (typeof a.travel === 'string') params = { ...params, travel: a.travel };
  if (a.settings) params = merge(params, a.settings as Record<string, unknown>);
  out.params = params;
  return out;
}

export function actFrom(name: string, at: number, f?: number): ShowAct {
  return { name, at: secs(at), ...(f !== undefined ? { for: secs(f) } : {}) };
}

/** showUndo takes the newest step back (of one show, with within). */
export function showUndo(within?: string): boolean {
  const i = within ? undos.findLastIndex((u) => u.show === within) : undos.length - 1;
  const s = undos[i];
  if (!s) return false;
  undos.splice(i, 1);
  redos.push(s);
  if (s.before) shows.set(s.show, copy(s.before));
  else shows.delete(s.show);
  editVersion++;
  publish();
  return true;
}

export function showRedo(within: string): boolean {
  const i = redos.findLastIndex((r) => r.show === within);
  const s = redos[i];
  if (!s) return false;
  redos.splice(i, 1);
  undos.push(s);
  if (s.after) shows.set(s.show, copy(s.after));
  editVersion++;
  publish();
  return true;
}

/** showDiscard forgets a show's draft and its steps. */
export function showDiscard(show: string): void {
  shows.delete(show);
  undos = undos.filter((u) => u.show !== show);
  redos = redos.filter((r) => r.show !== show);
  editVersion++;
  publish();
}

/** showDraft is the show as it is being edited, else the library's (unless drafted), else null. */
export function showDraft(show: string, drafted = false): LibShow | null {
  return shows.get(show)?.show ?? (drafted ? null : wireShows().find((s) => s.id === show)) ?? null;
}

/** showBody is a show as PUT /shows/{id} takes it. */
export function showBody(s: LibShow): Record<string, unknown> {
  const { saved: _s, describe: _d, ...rest } = s;
  return rest;
}

// ---- rehearsal ----

function nextRehearsal(a: Rehearse): RehearsalState {
  const s = showDraft(a.show);
  const length = s ? showLength(s) : 0;
  const was = rehearsal?.show === a.show ? rehearsal : null;
  const since = performance.now();
  // Read the old lap before changing loop, length or speed.
  // Use clamped display time for step and enabling loop after end, raw wire time otherwise.
  const useDisplay = a.step !== undefined || a.loop === true;
  let at = a.at ?? (was ? (useDisplay ? showTime : wireTime)(was.clock, was.length, since) : 0);
  if (a.step) at += a.step;
  if (length > 0 && (a.at !== undefined || a.step)) at = Math.min(at, length);
  if (a.loop === true && length > 0 && at >= length) at = 0;
  const speed = a.speed ?? was?.clock.speed ?? 1;
  return {
    show: a.show, length, version: String(editVersion),
    clock: {
      playing: a.play ?? was?.clock.playing ?? false, at: Math.max(0, at), since,
      speed, rate: speed * (s?.speed ?? 1), loop: a.loop ?? was?.clock.loop ?? s?.loop ?? false, hold: s?.hold ?? true,
    },
  };
}

export function rehearse(a: Rehearse): void {
  rehearsal = nextRehearsal(a);
  publish();
}

export function stopRehearsal(): void {
  if (!rehearsal) return;
  rehearsal = null;
  publish();
}

// ---- travel paths ----

export function pathDraft(travel: string, name: string, def: Record<string, unknown> | null, base = ''): void {
  pathSeq++;
  const next: PathDraft = { travel, name, def, base, seq: pathSeq };
  paths = paths.some((p) => p.travel === travel) ? paths.map((p) => (p.travel === travel ? next : p)) : [...paths, next];
  publish();
}

export function pathDiscard(travel: string): void {
  paths = paths.filter((p) => p.travel !== travel);
  publish();
}

// ---- the preview ----

/** previewFor is the socket's preview for what the feed shows: the try-on, a rehearsal, or the house. */
export function previewFor(show: FeedShow): Preview {
  if (show === 'mine' && items.length > 0) {
    return { type: 'preview', mode: 'tryon', layers: items.map((x) => ({ id: x.item, ...bodyOf(x) })), hide: items.flatMap((x) => (x.edit ? [x.edit] : [])) };
  }
  // A show is seen as soon as it is open, paused at its start until Play or a scrub moves it.
  if (typeof show === 'object' && show.rehearsal) {
    const d = shows.get(show.rehearsal);
    const s = showDraft(show.rehearsal);
    if (s?.cues?.length) {
      const active = rehearsal?.show === show.rehearsal ? rehearsal : null;
      return {
        type: 'preview', mode: 'show', show: show.rehearsal, ...(d ? { spec: showBody(d.show) } : {}),
        at: active ? wireTime(active.clock, active.length) : 0, paused: !active?.clock.playing,
        speed: active?.clock.speed ?? 1, loop: active?.clock.loop ?? s.loop ?? false,
      };
    }
  }
  return { type: 'preview', mode: 'house' };
}

/** resetDrafts forgets every draft (tests). */
export function resetDrafts(): void {
  items = [];
  shows.clear();
  undos = [];
  redos = [];
  rehearsal = null;
  paths = [];
  publish();
}
