// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The show editor's drags, each an adapter of the one press (decision 29,
// kit/press.ts): a pure reducer from a pointer's events to what the
// setting it feeds is given. The press keeps the state, delivers the
// pointer's later events and ends the setting with itself (a blur, a lost
// link, a system cancel, the control gone). Nothing here listens, keeps a
// timer, or sends: the owner carries out the effects, and the setting and
// the one sender behind it do the sending (show/send.ts).
//
//   cueAdapter  a cue's middle moves it; an end changes its length; a
//               slope changes a fade. Nothing is given until the pointer
//               has moved SLACK px (a click chooses the cue and changes
//               nothing); then each move gives the cue's times as they
//               would be (a step: the setting is release-only, so only the
//               end is sent, one edit for Undo), and the release gives the
//               last as the end.
//   actAdapter  an act's middle moves it, an end changes its length, the
//               same way. Acts are kept in order of their start, so moving
//               one past another reorders them.
//   scrubAdapter the playhead: the pointer's place on the ruler is the
//               moment of the show, given at once and at every move (steps
//               the sender paces), and at the release as the end.
//
// The rules of the times (cueTimes, actTimes) are pure functions of where
// the drag began and how far it has gone, so a drag that comes back to
// where it began gives what it began with. Every time is in tenths of a
// second (STEP), the panel's precision.

import { SLACK } from '../kit/arbiter.ts';
import type { Adapter, Effect } from '../kit/press.ts';

/** The precision of a time dragged or stepped: a tenth of a second. */
export const STEP = 0.1;
/** The shortest a cue or an act is made by a drag. */
export const MIN_LEN = 0.5;

const round = (t: number) => Math.round(t / STEP) * STEP;
const tenth = (t: number) => Math.round(t * 10) / 10;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** A cue's times, in seconds: for 0 runs to the show's end. */
export interface CueTimes {
  at: number;
  for: number;
  fade_in: number;
  fade_out: number;
}

/** What part of a cue is dragged. */
export type CueEdge = 'move' | 'start' | 'end' | 'fadeIn' | 'fadeOut';

/**
 * cueTimes is a cue's times after its edge is moved by dt seconds, from
 * from (its times when the drag began); end is when it ends as it plays,
 * and limit the timeline's span. A cue keeps at least MIN_LEN, and its
 * fades fit inside it.
 */
export function cueTimes(from: CueTimes, end: number, edge: CueEdge, dt: number, limit: number): CueTimes {
  const len = Math.max(end - from.at, 0);
  const out = { ...from };
  switch (edge) {
    case 'move': {
      // A cue that runs to the end moves its start only; one of a length moves whole, and stays inside the span.
      const room = from.for > 0 ? limit - from.for : limit - MIN_LEN;
      out.at = clamp(round(from.at + dt), 0, room);
      break;
    }
    case 'start': {
      out.at = clamp(round(from.at + dt), 0, end - MIN_LEN);
      if (from.for > 0) out.for = end - out.at;
      break;
    }
    case 'end': {
      const e = clamp(round(end + dt), from.at + MIN_LEN, limit);
      out.for = e - from.at;
      break;
    }
    case 'fadeIn':
      out.fade_in = clamp(round(from.fade_in + dt), 0, len - from.fade_out);
      break;
    case 'fadeOut':
      out.fade_out = clamp(round(from.fade_out - dt), 0, len - from.fade_in);
      break;
  }
  // A start or an end moved can leave the fades longer than the cue: they shrink to fit, the fade out first.
  const now = (out.for > 0 ? out.at + out.for : end) - out.at;
  if (out.fade_in + out.fade_out > now) {
    out.fade_out = Math.max(0, now - out.fade_in);
    out.fade_in = Math.min(out.fade_in, now);
  }
  return { at: tenth(out.at), for: tenth(out.for), fade_in: tenth(out.fade_in), fade_out: tenth(out.fade_out) };
}

/** An act's times: for 0 runs to the next act. */
export interface ActTimes {
  at: number;
  for: number;
}

export type ActEdge = 'move' | 'start' | 'end';

/** actTimes is an act's times after its edge is moved by dt seconds (end: when it ends as drawn). */
export function actTimes(from: ActTimes, end: number, edge: ActEdge, dt: number, limit: number): ActTimes {
  const len = Math.max(end - from.at, MIN_LEN);
  switch (edge) {
    case 'move':
      return { at: tenth(clamp(round(from.at + dt), 0, limit - len)), for: from.for };
    case 'start': {
      const at = clamp(round(from.at + dt), 0, end - MIN_LEN);
      return { at: tenth(at), for: tenth(end - at) };
    }
    case 'end': {
      const e = clamp(round(end + dt), from.at + MIN_LEN, limit);
      return { at: from.at, for: tenth(e - from.at) };
    }
  }
}

/** The state of a drag of a cue or an act, kept in its press. */
export interface DragState {
  x: number;
  moved: boolean;
}

/** What a cue's drag reads when it is called (the cue as it was at the claim, and the zoom). */
export interface CueCtx {
  edge: CueEdge;
  from: CueTimes;
  end: number;
  limit: number;
  pps: number;
  /** Its place and its row now; rowAt says which row a pointer at y is over (read when called: the rows scroll), or null. */
  place: string;
  row: string;
  rowAt: (y: number) => { id: string; place: string } | null;
}

/** A cue's drag's value: its times, and its place (a move to another row puts it on that row's place). */
export type CueDragValue = CueTimes & { place: string };

/**
 * placeAt is a moved cue's place: the row under the pointer's place when that is another row than its own, else
 * the place it had (a cue on part of a zone stays there while it moves along its own row). Only the middle moves rows.
 */
export function placeAt(ctx: Pick<CueCtx, 'edge' | 'place' | 'row' | 'rowAt'>, y: number): string {
  if (ctx.edge !== 'move') return ctx.place;
  const r = ctx.rowAt(y);
  return r && r.id !== ctx.row ? r.place : ctx.place;
}

/** isMine says whether a pointer is a drag's: a main button, a touch or a pen. */
const isMine = (kind: string, button: number) => kind !== 'mouse' || button === 0;

/** cueAdapter: see the top of the file. */
export const cueAdapter: Adapter<CueDragState, CueCtx> = {
  down(d) {
    if (!isMine(d.kind, d.button)) return null;
    return [{ x: d.x, y: d.y, moved: false }, [{ do: 'capture' }, { do: 'prevent' }]];
  },
  on(s, e, ctx) {
    if (e.type === 'touchmove') return [s, []];
    const dx = e.x - s.x;
    const dy = e.y - s.y;
    if (!s.moved && Math.abs(dx) < SLACK && Math.abs(dy) < SLACK) return [s, []];
    // Past the slack (now or before): the cue's times and place as they would be, the release's as the end.
    const value: CueDragValue = { ...cueTimes(ctx.from, ctx.end, ctx.edge, dx / ctx.pps, ctx.limit), place: placeAt(ctx, e.y) };
    return [{ ...s, moved: true }, [{ do: 'give', value, end: e.type === 'up' }]];
  },
};

/** A cue's drag's state: where it went down, and whether it has left the slack. */
export interface CueDragState {
  x: number;
  y: number;
  moved: boolean;
}

/** What an act's drag reads. */
export interface ActCtx {
  edge: ActEdge;
  from: ActTimes;
  end: number;
  limit: number;
  pps: number;
}

/** actAdapter: see the top of the file. */
export const actAdapter: Adapter<DragState, ActCtx> = {
  down(d) {
    if (!isMine(d.kind, d.button)) return null;
    return [{ x: d.x, moved: false }, [{ do: 'capture' }, { do: 'prevent' }]];
  },
  on(s, e, ctx) {
    if (e.type === 'touchmove') return [s, []];
    const dx = e.x - s.x;
    if (!s.moved && Math.abs(dx) < SLACK) return [s, []];
    const value = actTimes(ctx.from, ctx.end, ctx.edge, dx / ctx.pps, ctx.limit);
    return [{ ...s, moved: true }, [{ do: 'give', value, end: e.type === 'up' }]];
  },
};

/** What the playhead's scrub reads: where time 0 is on the screen now (the timeline scrolls), the zoom, the span. */
export interface ScrubCtx {
  origin: () => number;
  pps: number;
  span: number;
}

/** momentAt is the moment of the show under a pointer at clientX, in tenths, within the span. */
export function momentAt(clientX: number, ctx: ScrubCtx): number {
  return tenth(clamp(round((clientX - ctx.origin()) / Math.max(ctx.pps, 1e-9)), 0, ctx.span));
}

/** scrubAdapter: see the top of the file. Its state is the last moment given, so a move to the same tenth gives nothing. */
export const scrubAdapter: Adapter<{ at: number }, ScrubCtx> = {
  down(d, ctx) {
    if (!isMine(d.kind, d.button)) return null;
    const at = momentAt(d.x, ctx);
    const effects: Effect[] = [{ do: 'capture' }, { do: 'prevent' }, { do: 'focus' }, { do: 'give', value: { at }, end: false }];
    return [{ at }, effects];
  },
  on(s, e, ctx) {
    if (e.type === 'touchmove') return [s, []];
    const at = momentAt(e.x, ctx);
    if (e.type === 'up') return [{ at }, [{ do: 'give', value: { at }, end: true }]];
    if (at === s.at) return [s, []];
    return [{ at }, [{ do: 'give', value: { at }, end: false }]];
  },
};

/**
 * nudge is the keyboard's step of a drag (an arrow on a cue, a handle, an
 * act or the playhead): a tenth of a second with Alt, a second, or ten
 * with Shift. Its sign is the arrow's.
 */
export function nudge(key: string, shift: boolean, alt: boolean): number {
  const size = alt ? STEP : shift ? 10 : 1;
  if (key === 'ArrowRight') return size;
  if (key === 'ArrowLeft') return -size;
  return 0;
}
