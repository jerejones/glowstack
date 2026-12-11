// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the screens that change the lights share: each control's request,
// named as the screens name it ("look.change", "tryon.put_on", …), made a
// REST call (api/http.ts) or a change to this screen's drafts
// (api/drafts.ts), and what the house's Undo will take back.

import { useSyncExternalStore } from 'react';
import * as d from './drafts.ts';
import { call, NOT_SENT, pressOf, randomID, type Outcome, type Pressed, type Sent } from './http.ts';
import type {
  CalAim, CalAt, CalConfirm, CalNudge, CalOut, CalPass, CalPhoto, CalRestore, CalSet, CalSide, CalStart, CommandReply,
  ControllerMarkOff, DimmerRaise, DimmerSet, LifetimeSet, LookChange, LookID, LooksDuplicate, LooksFavorite,
  LooksRename, LooksSave, LookTakeOff, Mine, PlaceAlso, PlaceGroupSet, PlaceMove, PlaceRename, PlaceUngroup, QuickLight, Redo,
  Rehearse, ScheduleLocate, ScheduleRemove, ScheduleSave, ScheduleSwitch, ShowActAdd, ShowActChange, ShowCueAdd, ShowCueChange,
  ShowCueMove, ShowDiscard, ShowPart, ShowPutOn, ShowRedo, ShowSave, ShowSaveShown, ShowSet, ShowUndo, TravelDiscard, TravelDraft,
  TravelDuplicate, TravelID, TravelMove, TravelRename, TravelSave, TryOnChange, TryOnItem, TryOnLookSet, TryOnPutOn, Undo,
} from './model.ts';
import { loadSite, wireSite } from './site.ts';
import { store } from './store.ts';
import { useTopic } from './useTopic.ts';
import type { State } from './types.gen.ts';

export type { Outcome, Pressed, Sent } from './http.ts';

/** Every request a screen makes, by name, with its arguments. */
export interface CommandArgs {
  'look.change': LookChange;
  'look.take_off': LookTakeOff;
  quick_light: QuickLight;
  'dimmer.set': DimmerSet;
  'dimmer.raise': DimmerRaise;
  undo: Undo;
  redo: Redo;
  'tryon.start': TryOnLookSet;
  'tryon.add': TryOnLookSet;
  'tryon.change': TryOnChange;
  'tryon.drop': TryOnItem;
  'tryon.clear': Record<string, never>;
  'tryon.put_on': TryOnPutOn;
  'looks.save': LooksSave;
  'looks.rename': LooksRename;
  'looks.duplicate': LooksDuplicate;
  'looks.delete': LookID;
  'looks.favorite': LooksFavorite;
  'looks.restore': LookID;
  'travel.save': TravelSave;
  'travel.rename': TravelRename;
  'travel.delete': TravelID;
  'travel.restore': TravelID;
  'travel.duplicate': TravelDuplicate;
  'travel.move': TravelMove;
  'travel.draft': TravelDraft;
  'travel.discard': TravelDiscard;
  'controller.mark_off': ControllerMarkOff;
  'place.rename': PlaceRename;
  'place.also': PlaceAlso;
  'place.move': PlaceMove;
  'place.group': PlaceGroupSet;
  'place.ungroup': PlaceUngroup;
  'schedule.save': ScheduleSave;
  'schedule.switch': ScheduleSwitch;
  'schedule.remove': ScheduleRemove;
  'schedule.locate': ScheduleLocate;
  'show.set': ShowSet;
  'show.cue.add': ShowCueAdd;
  'show.cue.change': ShowCueChange;
  'show.cue.move': ShowCueMove;
  'show.cue.remove': ShowPart;
  'show.act.add': ShowActAdd;
  'show.act.change': ShowActChange;
  'show.act.remove': ShowPart;
  'show.undo': ShowUndo;
  'show.redo': ShowRedo;
  'show.discard': ShowDiscard;
  'show.save': ShowSave;
  'show.put_on': ShowPutOn;
  rehearse: Rehearse;
  'cal.aim': CalAim;
  'cal.start': CalStart;
  'cal.stop': CalAt;
  'cal.keep': CalAt;
  'cal.nudge': CalNudge;
  'cal.set': CalSet;
  'cal.side': CalSide;
  'cal.confirm': CalConfirm;
  'cal.skip': CalAt;
  'cal.out': CalOut;
  'cal.dark': CalAt;
  'cal.restore': CalRestore;
  'cal.pass': CalPass;
  'cal.back': CalAt;
  'cal.photo': CalPhoto;
}

/** group: the undo step a dragged value belongs to (sent as drag_id). */
export interface SendOptions {
  id?: string;
  group?: string;
  confirm?: boolean | undefined;
}

type Body = Record<string, unknown>;
const enc = encodeURIComponent;
const done = (data: unknown = null, ids: string[] = [], item?: string, text = ''): Outcome => ({
  kind: 'done',
  reply: { v: 0, text, ids, undo: null, undo_step: null, data, ...(item ? { item } : {}) },
});
const refuse = (text: string, code = 'not_here'): Outcome => ({ kind: 'refused', code, text });
const withIds = (out: Outcome, ids: string[]): Outcome => (out.kind === 'done' ? { ...out, reply: { ...out.reply, ids } } : out);
const wire = () => store.getSnapshot().wire;

function lifetimeOf(l: LifetimeSet | null | undefined): Body {
  if (!l) return {};
  if (!l.for && !l.until) return { lifetime: null };
  return { ...(l.for ? { for: l.for } : {}), ...(l.until ? { until: l.until } : {}) };
}

function layerTargets(id: string): string[] {
  const l = wire().house?.layers?.find((x) => x.id === id);
  if (!l) return [];
  return l.targets?.length ? [...l.targets] : l.target ? [l.target] : [];
}

/** A new library id from a name: its words, lower case, joined by dashes, made unique. */
function newID(name: string, taken: readonly string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'new';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** moved is an order with id put before `before` ('' for last) among shown, its list as the screen showed it; ids in was and not shown keep their place after. */
function moved(was: readonly string[], shown: readonly string[], id: string, before: string): string[] {
  const list = (shown.length ? shown : was).filter((x) => x !== id);
  const at = before ? list.indexOf(before) : -1;
  list.splice(at < 0 ? list.length : at, 0, id);
  return [...list, ...was.filter((x) => !list.includes(x))];
}

async function calibrate(action: string, body: Body): Promise<Outcome> {
  const out = await call('POST', `calibration/${action}`, body);
  if (out.kind === 'done' && out.reply.data) store.setWire('calibration', out.reply.data as State);
  return out;
}

function presetBody(id: string): Body | null {
  const p = wire().presets?.find((x) => x.id === id);
  if (!p) return null;
  return {
    id: p.id, ...(p.name ? { name: p.name } : {}), ...(p.targets ? { targets: p.targets } : {}), ...(p.except ? { except: p.except } : {}),
    effect: p.effect, ...(p.params ? { params: p.params } : {}), pinned: p.pinned,
  };
}

/** putOn puts the try-on on the house: one undo step, sharing one drag_id. */
async function putOn(): Promise<Outcome> {
  const items = d.tryItems();
  if (items.length === 0) return refuse('There is nothing to put on.', 'nothing');
  const drag = randomID();
  const ids: string[] = [];
  // Bottom first, so the top item ends on top.
  for (const it of [...items].reverse()) {
    const body = { ...d.bodyOf(it), ...lifetimeOf(it.lifetime), drag_id: drag };
    const out = it.edit ? await call('PATCH', `layers/${enc(it.edit)}`, { ...body, replace: true }) : await call('POST', 'layers', body);
    if (out.kind !== 'done') return out;
    // Off the try-on as soon as it is on the house, so a refusal later leaves only what is not on yet.
    d.tryDrop(it.item);
    ids.push(it.edit ?? (out.reply.data as { id?: string } | null)?.id ?? '');
  }
  return done(null, ids);
}

function showEdit(show: string, text: string, fn: Parameters<typeof d.editShow>[2], item?: string): Outcome {
  const refused = d.editShow(show, text, fn);
  return refused ? refuse(refused) : done(null, item ? [item] : [], item, `${text}.`);
}

/** request is what a named request does. */
async function request(name: keyof CommandArgs, a: Body, opts: SendOptions): Promise<Outcome> {
  const drag = opts.group ? { drag_id: opts.group } : {};
  switch (name) {
    case 'look.change': {
      const targets = a.add ? [...new Set([...layerTargets(a.look as string), a.add as string])] : undefined;
      const place = a.place as { targets: string[] | null; except: string[] | null } | undefined;
      return call('PATCH', `layers/${enc(a.look as string)}`, {
        ...drag, ...(a.settings ? { params: a.settings } : {}),
        ...(place ? { targets: place.targets ?? [], except: place.except ?? [] } : targets ? { targets } : {}),
        ...(a.lifetime ? lifetimeOf(a.lifetime as LifetimeSet) : {}),
      });
    }
    case 'look.take_off': {
      const id = a.look as string;
      if (!a.place) return call('DELETE', `layers/${enc(id)}`);
      const rest = layerTargets(id).filter((t) => t !== a.place);
      return rest.length === 0 ? call('DELETE', `layers/${enc(id)}`) : call('PATCH', `layers/${enc(id)}`, { targets: rest });
    }
    case 'quick_light':
      return call('POST', 'layers', {
        effect: 'solid', targets: [a.place], params: { color: a.color === 'white' ? '#ffffff' : '#000000' },
        ...(a.for ? { for: a.for } : {}),
      });
    case 'dimmer.set':
      return call('PUT', 'dimmers', a.zone ? { zones: { [a.zone as string]: a.level }, ...drag } : { master: a.level, ...drag });
    case 'dimmer.raise': {
      const dm = wire().dimmers;
      const zones = Object.fromEntries(Object.entries(dm?.zones ?? {}).filter(([, v]) => v === 0).map(([k]) => [k, 1]));
      return call('PUT', 'dimmers', { ...(dm?.master === 0 ? { master: 1 } : {}), zones });
    }
    case 'undo':
      return call('POST', 'undo');
    case 'redo':
      return call('POST', 'redo');

    case 'tryon.start':
    case 'tryon.add': {
      const it = d.tryStart(a, name === 'tryon.add');
      return done(null, [it.item], it.item);
    }
    case 'tryon.change': {
      const it = d.tryChange(a);
      return it ? done(null, [it.item], it.item) : refuse('There is nothing being tried on.', 'nothing');
    }
    case 'tryon.drop':
      d.tryDrop(a.item as string);
      return done();
    case 'tryon.clear':
      d.tryClear();
      return done();
    case 'tryon.put_on':
      return putOn();

    case 'looks.save': {
      const it = a.look ? undefined : a.item ? d.tryItems().find((x) => x.item === a.item) : d.tryItems()[0];
      if (!a.look && !it) return refuse('There is nothing to save.', 'nothing');
      const taken = (wire().presets ?? []).map((p) => p.id);
      const id = (a.replace as string) || newID((a.name as string) || it?.look || 'look', taken);
      const body: Body = it
        ? { effect: it.pattern, params: { ...(wire().presets?.find((p) => p.id === it.look)?.params ?? {}), ...it.settings }, targets: it.targets, ...(it.except.length ? { except: it.except } : {}) }
        : { from_layer: a.look };
      return withIds(await call('PUT', `presets/${enc(id)}`, { ...body, ...(a.name ? { name: a.name } : {}) }), [id]);
    }
    case 'looks.rename': {
      const b = presetBody(a.look as string);
      return b ? call('PUT', `presets/${enc(a.look as string)}`, { ...b, name: a.name }) : refuse('That look is gone.');
    }
    case 'looks.duplicate': {
      const b = presetBody(a.look as string);
      if (!b) return refuse('That look is gone.');
      const name = (a.name as string) || `${(b.name as string) || (a.look as string)} copy`;
      const id = newID(name, (wire().presets ?? []).map((p) => p.id));
      return withIds(await call('PUT', `presets/${enc(id)}`, { ...b, id, name, pinned: false }), [id]);
    }
    case 'looks.delete':
    case 'looks.restore':
      return call('DELETE', `presets/${enc(a.look as string)}`);
    case 'looks.favorite':
      return call('PATCH', `presets/${enc(a.look as string)}/pin`, { pinned: a.favorite });

    case 'travel.save': {
      let id = a.travel as string;
      if (!id) {
        const all = await travels();
        if (!Array.isArray(all)) return all;
        id = newID((a.name as string) || 'path', all.map((t) => t.id));
      }
      const out = await call('PUT', `travels/${enc(id)}`, { ...(a.def as Body), ...(a.name ? { name: a.name } : {}) });
      if (out.kind === 'done') d.pathDiscard(id);
      return withIds(out, [id]);
    }
    case 'travel.rename':
    case 'travel.duplicate': {
      const all = await travels();
      if (!Array.isArray(all)) return all;
      const t = all.find((x) => x.id === a.travel);
      if (!t) return refuse('That travel is gone.');
      const id = name === 'travel.rename' ? t.id : newID((a.name as string) || `${t.name || t.id} copy`, all.map((x) => x.id));
      return withIds(await call('PUT', `travels/${enc(id)}`, { ...t.fields, name: a.name ?? `${t.name || t.id} copy` }), [id]);
    }
    case 'travel.move': {
      const all = await travels();
      if (!Array.isArray(all)) return all;
      const order = all.map((t) => t.id);
      return withIds(await call('PUT', 'order/travels', moved(order, order, a.travel as string, a.before as string)), [a.travel as string]);
    }
    case 'travel.delete':
    case 'travel.restore':
      return call('DELETE', `travels/${enc(a.travel as string)}`);
    case 'travel.draft':
      d.pathDraft(a.travel as string, '', a.def as Body | null, (a.version as string) ?? '');
      return done();
    case 'travel.discard':
      d.pathDiscard(a.travel as string);
      return done();

    case 'controller.mark_off':
      return call('PUT', `controllers/${enc(a.controller as string)}`, { powered_off: a.off });
    case 'place.rename': {
      const g = wireSite()?.groups?.find((x) => x.id === a.place);
      // No name for a config place takes back the name given here: the config's shows again.
      if (!g && !String(a.name ?? '').trim()) return call('DELETE', `zones/${enc(a.place as string)}`);
      return call('PUT', `zones/${enc(a.place as string)}`, { name: a.name, ...(g ? { zones: g.zones } : {}) });
    }
    case 'place.also':
      return withIds(await call('PUT', `places/${enc(a.place as string)}/also`, a.also ?? []), [a.place as string]);
    case 'place.move': {
      const site = await loadSite();
      const kind = site.groups?.some((g) => g.id === a.place) ? 'groups' : site.places?.find((p) => p.id === a.place)?.zone ? 'zones' : 'places';
      const was = wireSite()?.order?.[kind] ?? [];
      return withIds(await call('PUT', `order/${kind}`, moved(was, (a.expect as string[]) ?? [], a.place as string, a.before as string)), [a.place as string]);
    }
    case 'place.group': {
      const site = await loadSite();
      const taken = [...(site.places ?? []).map((p) => p.id), ...(site.groups ?? []).map((g) => g.id), ...(site.strips ?? []).map((s) => s.place)];
      const id = (a.place as string) || newID(a.name as string, taken);
      return withIds(await call('PUT', `zones/${enc(id)}`, { id, name: a.name, zones: a.places }), [id]);
    }
    case 'place.ungroup':
      return call('DELETE', `zones/${enc(a.place as string)}`);

    case 'schedule.save': {
      const id = (a.timed as string) || randomID().slice(0, 8);
      const dr = a.draft as ScheduleSave['draft'];
      const was = wire().schedule?.entries?.find((e) => e.id === id);
      const body = {
        look: dr.look, place: dr.place, start: dr.start, end: dr.end, days: dr.days ?? [],
        ...(dr.brightness !== null ? { brightness: dr.brightness } : {}), on: (a.on as boolean | undefined) ?? was?.on ?? true,
        ...(was ? { order: was.order } : {}),
      };
      return withIds(await call('PUT', `schedule/${enc(id)}`, body), [id]);
    }
    case 'schedule.switch': {
      const e = wire().schedule?.entries?.find((x) => x.id === a.timed);
      if (!e) return refuse('That timed look is gone.');
      const { armed: _armed, ...rest } = e;
      return call('PUT', `schedule/${enc(e.id)}`, { ...rest, on: a.on });
    }
    case 'schedule.remove':
      return call('DELETE', `schedule/${enc(a.timed as string)}`);
    case 'schedule.locate':
      return withIds(await call('PUT', 'location', a.location ?? null), ['location']);

    case 'show.set':
      return showEdit(a.show as string, 'Change the show', (s) => {
        if (typeof a.name === 'string') s.show.name = a.name;
        if (typeof a.length === 'number') s.show.length = `${a.length}s`;
        if (typeof a.loop === 'boolean') s.show.loop = a.loop;
        if (typeof a.hold === 'boolean') s.show.hold = a.hold;
        if (typeof a.speed === 'number') s.show.speed = a.speed;
      });
    case 'show.cue.add': {
      const key = randomID().slice(0, 8);
      return showEdit(a.show as string, 'Add a cue', (s) => {
        const cues = s.show.cues ?? [];
        const at = a.before ? d.cueOf(s, a.before as string) : -1;
        const i = at < 0 ? cues.length : at;
        cues.splice(i, 0, d.cueFrom(a as Parameters<typeof d.cueFrom>[0]));
        s.cueKeys.splice(i, 0, key);
        s.show.cues = cues;
      }, key);
    }
    case 'show.cue.change':
      return showEdit(a.show as string, 'Change a cue', (s) => {
        const i = d.cueOf(s, a.cue as string);
        const c = s.show.cues?.[i];
        if (!c || !s.show.cues) return 'That cue is gone.';
        s.show.cues[i] = d.changeCue(c, a);
      });
    case 'show.cue.move':
      return showEdit(a.show as string, 'Move a cue', (s) => {
        const i = d.cueOf(s, a.cue as string);
        const cues = s.show.cues ?? [];
        if (i < 0) return 'That cue is gone.';
        const [c] = cues.splice(i, 1);
        const [k] = s.cueKeys.splice(i, 1);
        const j = a.before ? d.cueOf(s, a.before as string) : -1;
        const to = j < 0 ? cues.length : j;
        cues.splice(to, 0, c!);
        s.cueKeys.splice(to, 0, k!);
      });
    case 'show.cue.remove':
    case 'show.act.remove':
      return showEdit(a.show as string, a.cue ? 'Remove a cue' : 'Remove an act', (s) => {
        if (a.cue) {
          const i = d.cueOf(s, a.cue as string);
          if (i < 0) return 'That cue is gone.';
          s.show.cues?.splice(i, 1);
          s.cueKeys.splice(i, 1);
        } else {
          const i = d.actOf(s, a.act as string);
          if (i < 0) return 'That act is gone.';
          s.show.acts?.splice(i, 1);
          s.actKeys.splice(i, 1);
        }
      });
    case 'show.act.add':
      return showEdit(a.show as string, 'Add an act', (s) => {
        s.show.acts = [...(s.show.acts ?? []), d.actFrom(a.name as string, a.at as number, a.for as number | undefined)];
        s.actKeys.push(randomID().slice(0, 8));
      });
    case 'show.act.change':
      return showEdit(a.show as string, 'Change an act', (s) => {
        const i = d.actOf(s, a.act as string);
        const act = s.show.acts?.[i];
        if (!act || !s.show.acts) return 'That act is gone.';
        const next = d.actFrom((a.name as string) ?? act.name, (a.at as number) ?? 0, a.for as number | undefined);
        s.show.acts[i] = { ...next, ...(a.at === undefined && act.at !== undefined ? { at: act.at } : {}), ...(a.for === undefined && act.for !== undefined ? { for: act.for } : {}) };
      });
    case 'show.undo':
      return d.showUndo(a.within as string | undefined) ? done() : refuse('There is nothing to undo.', 'nothing');
    case 'show.redo':
      return d.showRedo(a.within as string) ? done() : refuse('There is nothing to redo.', 'nothing');
    case 'show.discard':
      d.showDiscard(a.show as string);
      return done();
    case 'show.save': {
      const s = d.showDraft(a.show as string);
      if (!s) return refuse('That show is gone.');
      // Save as is always a new show; Save keeps the id.
      const id = a.name ? newID(a.name as string, [s.id, ...(wire().shows ?? []).map((x) => x.id)]) : s.id;
      // The changed shows it plays first, so the saved root plays what was shown.
      for (const e of (a.expect as ShowSaveShown[] | null) ?? []) {
        const n = e.show === s.id ? null : d.showDraft(e.show, true);
        if (!n) continue;
        const out = await call('PUT', `shows/${enc(n.id)}`, d.showBody(n));
        if (out.kind !== 'done') return out;
        d.showDiscard(n.id);
      }
      const out = await call('PUT', `shows/${enc(id)}`, { ...d.showBody(s), id, ...(a.name ? { name: a.name } : {}) });
      if (out.kind === 'done') d.showDiscard(s.id);
      return withIds(out, [id]);
    }
    case 'show.put_on': {
      const place = a.place as { targets: string[] | null; except: string[] | null } | undefined;
      return call('POST', 'layers', { effect: a.show, targets: place?.targets?.length ? place.targets : ['all'], ...(place?.except?.length ? { except: place.except } : {}) });
    }
    case 'rehearse':
      d.rehearse(a as unknown as Rehearse);
      return done();

    case 'cal.restore':
      return calibrate('forget', { ...a });
    case 'cal.pass':
    case 'cal.photo': {
      const { run, ...rest } = a;
      return calibrate(name.slice(4), { ...rest, ...(run ? { strip: run } : {}) });
    }
    case 'cal.aim':
    case 'cal.start':
    case 'cal.stop':
    case 'cal.keep':
    case 'cal.nudge':
    case 'cal.set':
    case 'cal.side':
    case 'cal.confirm':
    case 'cal.skip':
    case 'cal.out':
    case 'cal.dark':
    case 'cal.back':
      return calibrate(name.slice(4), a);
  }
  return refuse('Glowstack no longer does that from this screen.', 'unknown');
}

type LibTravel = { id: string; name?: string; fields: Record<string, unknown> | null };
/** travels is GET /travels: the list, or its failure, returned before any write so a new id never lands on a taken one. */
async function travels(): Promise<LibTravel[] | Outcome> {
  const o = await call('GET', 'travels');
  return o.kind === 'done' ? ((o.reply.data ?? []) as LibTravel[]) : o;
}

/** send sends a request as a control does, once. */
export function send<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts: SendOptions = {}): Sent {
  const id = opts.id ?? randomID();
  if (!local(name) && store.getSnapshot().status.kind !== 'open') return { id, outcome: Promise.resolve(NOT_SENT) };
  return { id, outcome: request(name, args as unknown as Body, opts) };
}

/** Requests only this screen's drafts hear: they need no link. */
const local = (name: keyof CommandArgs) => /^(tryon\.(?!put_on)|show\.(?!save|put_on)|rehearse|travel\.(draft|discard))/.test(name);

/** act sends a request whose result a screen shows: "done" means the store already holds its effect. */
export function act<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Sent {
  const sent = send(name, args, opts);
  return local(name) ? sent : settled(sent);
}

/** press makes a request now and sends it when fired: for a value held back while another is in flight. */
export function press<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Pressed {
  return pressOf(() => send(name, args, opts).outcome, opts?.group);
}

/** pressAct is press, its outcome settled as act's is. */
export function pressAct<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Pressed {
  const p = press(name, args, opts);
  return local(name) ? p : { id: p.id, fire: () => settled(p.fire()) };
}

/** settle resolves with the outcome once a done request's effect has reached the store: the next topic after it, or a moment. */
export function settle(outcome: Promise<Outcome>): Promise<Outcome> {
  return outcome.then(
    (out) =>
      new Promise<Outcome>((resolve) => {
        if (out.kind !== 'done') return resolve(out);
        const off = store.subscribe(() => finish());
        const t = setTimeout(() => finish(), 300);
        function finish() {
          off();
          clearTimeout(t);
          resolve(out);
        }
      }),
  );
}

/** settled is a sent request whose outcome is settled. */
export function settled(sent: Sent): Sent {
  return { id: sent.id, outcome: settle(sent.outcome) };
}

/** What is known of a save: its outcome, or for one unanswered, that it is not known. */
export type Known = Outcome | { kind: 'checking' } | { kind: 'saved'; things: string[] } | { kind: 'not_known' };

/** followSave tells on what is known of a save. */
export function followSave(sent: Sent, on: (k: Known) => void): () => void {
  let live = true;
  void sent.outcome.then((out) => {
    if (live) on(out.kind === 'unconfirmed' ? { kind: 'not_known' } : out);
  });
  return () => {
    live = false;
  };
}

/** idOf is the id a save's write names for a kind ("timed", "group"). */
export function idOf(things: readonly string[], kind: 'timed' | 'group'): string | null {
  const t = things.find((x) => x.startsWith(`${kind}:`) && !x.slice(kind.length + 1).includes('/'));
  return t ? t.slice(kind.length + 1) : null;
}

let nudge: (() => void) | null = null;
/** provideNudge gives the screens the connection's nudge (main.tsx). */
export function provideNudge(fn: () => void): void {
  nudge = fn;
}
/** tryNow asks the connection to try again now, if it is lost. */
export function tryNow(): void {
  nudge?.();
}

/** useMine is this screen's own state: its drafts and the house's undo. */
export function useMine(): Mine | undefined {
  return useTopic('mine');
}

/** UndoState is what the Undo button says. */
export interface UndoState {
  text: string | null;
  step: string | null;
  restarted: boolean;
  label: string | null;
  full: string | null;
  redo: { label: string; full: string; step: string } | null;
}

const noSub = () => () => undefined;

/** useUndo is what Undo says now: the house's newest step. */
export function useUndo(): UndoState {
  useSyncExternalStore(noSub, () => 0);
  const mine = useMine();
  const text = mine?.undo ?? null;
  const label = text === null ? null : (mine?.undo_label ?? text);
  const redo = mine?.redo_step ? { label: mine.redo ?? 'Redo', full: mine.redo ?? 'Redo', step: mine.redo_step } : null;
  return { text, step: mine?.undo_step ?? null, restarted: false, label, full: label, redo };
}

/** A reply as a screen reads it, for tests. */
export type Reply = CommandReply;
