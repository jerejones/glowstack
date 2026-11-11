// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The words of the trying-on screen, worked out from `mine` and the site.
// Pure, so node --test runs it (tryon.test.ts).

import type { LifetimeSet, LookRef, RaisedDimmer, Strip } from '../api/types.gen.ts';
import { joinNames } from '../app/placeLine.ts';

/** The three lifetimes the time sheet offers (P9b adds "until a time"). */
export const TIMES: readonly { key: string; label: string; lifetime: LifetimeSet | null }[] = [
  { key: '10m', label: '10 minutes', lifetime: { for: '10m' } },
  { key: '1h', label: '1 hour', lifetime: { for: '1h' } },
  { key: 'off', label: 'until I take it off', lifetime: null },
];

/** seconds reads a duration as the server or a person writes it ("10m", "1h", "600 s", "90"). */
export function seconds(d: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(h|m|min|s)?\s*$/i.exec(d);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? 's').toLowerCase();
  return unit === 'h' ? n * 3600 : unit === 'm' || unit === 'min' ? n * 60 : n;
}

/** timeKey says which of TIMES a lifetime is, or null for another (a time of day, another length). */
export function timeKey(l: LifetimeSet | null | undefined): string | null {
  if (!l || (!l.for && !l.until)) return 'off';
  if (l.until) return null;
  const s = seconds(l.for ?? '');
  if (s === 600) return '10m';
  if (s === 3600) return '1h';
  return null;
}

/** timeWords is the time token's words: "10 minutes", "until I take it off", "until 11:30 pm". */
export function timeWords(l: LifetimeSet | null | undefined, clock: (ms: number) => string): string {
  const k = timeKey(l);
  const t = TIMES.find((x) => x.key === k);
  if (t) return t.label;
  if (l?.until) {
    const at = Date.parse(l.until);
    return Number.isNaN(at) ? 'until a time' : `until ${clock(at)}`;
  }
  const s = seconds(l?.for ?? '');
  if (s === null) return 'a while';
  return s >= 3600 ? `${+(s / 3600).toFixed(1)} hours` : `${Math.round(s / 60)} minutes`;
}

/** overLine says what the try-on goes on top of: "Goes on top of Tide breath and Cinder walk on Fence." */
export function overLine(over: readonly LookRef[] | null | undefined, place: string): string {
  const names = (over ?? []).map((l) => l.name);
  if (names.length === 0) return `Nothing else is on ${place} now.`;
  return `Goes on top of ${joinNames(names)} on ${place}.`;
}

/** unwired lists the strips in a set of lights that cannot light: not wired, needing repair or to be replaced. */
export function unwired(spans: readonly (readonly [number, number])[] | null | undefined, strips: readonly Pick<Strip, 'name' | 'first' | 'last' | 'condition' | 'unassigned'>[] | null | undefined): string[] {
  const out: string[] = [];
  for (const s of strips ?? []) {
    if (s.condition === 'working') continue;
    if ((spans ?? []).some(([lo, hi]) => lo <= s.last && hi >= s.first)) out.push(s.name);
  }
  return out;
}

/** unwiredLine: "Loft eave isn't wired yet, so it stays dark." */
export function unwiredLine(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} isn't wired yet, so it stays dark.`;
  if (names.length <= 3) return `${joinNames(names)} aren't wired yet, so they stay dark.`;
  return `${names.length} strips here aren't wired yet, so they stay dark.`;
}

/** darkLine: "Porch is at 0% now, so this won't show", for the dimmers at 0% that hide the try-on. */
export function darkLine(dark: readonly RaisedDimmer[] | null | undefined): string | null {
  const names = (dark ?? []).map((d) => (d.zone === '' ? 'the whole house' : d.name));
  if (names.length === 0) return null;
  const text = `${joinNames(names)} ${names.length === 1 ? 'is' : 'are'} at 0% now, so this won't show.`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** raiseWords is the raise button's words: "Raise Porch" or "Raise them". */
export function raiseWords(dark: readonly RaisedDimmer[]): string {
  const only = dark.length === 1 ? dark[0] : undefined;
  if (only) return `Raise ${only.zone === '' ? 'the whole house' : only.name} to ${Math.round(only.to * 100)}%`;
  return 'Raise them';
}

/** alsoLine: what raising them lights besides the try-on. */
export function alsoLine(also: readonly LookRef[] | null | undefined): string | null {
  const names = (also ?? []).map((l) => `${l.name} on ${l.place}`);
  return names.length === 0 ? null : `That also lights ${joinNames(names)}.`;
}
