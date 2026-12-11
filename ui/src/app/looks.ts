// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Looks shows: the filter chips and the looks that match a filter
// and a search. Pure, so node --test runs it (looks.test.ts).
//
// Chips are by mood and occasion, from the looks' own tags, never engine
// types; then Shows (a show is a look that changes over time) and Build
// your own (the raw patterns). Favorites comes first when there are any.
// A search finds by name and by tag, whatever the chip.

import type { HouseLook, LibraryLook } from '../api/model.ts';
import { count } from '../words.ts';

/** The MIME type a look carries while dragged from Looks onto the house or show timeline. */
export const LOOK_DRAG = 'application/x-glowstack-look';

/** A look as Looks reads it: the library's, with its line and tags. */
export type Described = LibraryLook;

export type Filter = { kind: 'favorites' } | { kind: 'all' } | { kind: 'tag'; tag: string } | { kind: 'shows' } | { kind: 'build' };

export interface ChipDef {
  key: string;
  label: string;
  filter: Filter;
}

export function filterKey(f: Filter): string {
  return f.kind === 'tag' ? `tag:${f.tag}` : f.kind;
}

/** chips lists the filters, in order: Favorites (when there are any), All, each tag, Shows, Build your own. */
export function chips(looks: readonly Described[], patterns: number): ChipDef[] {
  const out: ChipDef[] = [];
  if (looks.some((l) => l.favorite)) out.push({ key: 'favorites', label: 'Favorites', filter: { kind: 'favorites' } });
  out.push({ key: 'all', label: 'All', filter: { kind: 'all' } });
  const tags: string[] = [];
  for (const l of looks) for (const t of l.tags ?? []) if (!tags.includes(t)) tags.push(t);
  for (const t of tags) out.push({ key: `tag:${t}`, label: t[0]?.toUpperCase() + t.slice(1), filter: { kind: 'tag', tag: t } });
  if (looks.some((l) => l.show)) out.push({ key: 'shows', label: 'Shows', filter: { kind: 'shows' } });
  if (patterns > 0) out.push({ key: 'build', label: 'Build your own', filter: { kind: 'build' } });
  return out;
}

/** defaultFilter is Favorites when there are any, else All. */
export function defaultFilter(looks: readonly Described[]): Filter {
  return looks.some((l) => l.favorite) ? { kind: 'favorites' } : { kind: 'all' };
}

/** matches says whether a look's name or one of its tags holds every word of a search. */
export function matches(l: Described, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = [l.name, ...(l.tags ?? [])].join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** inFilter says whether a look belongs under a chip (Build your own holds patterns, not looks). */
export function inFilter(l: Described, f: Filter): boolean {
  switch (f.kind) {
    case 'favorites':
      return l.favorite;
    case 'all':
      return true;
    case 'tag':
      return (l.tags ?? []).includes(f.tag);
    case 'shows':
      return Boolean(l.show);
    case 'build':
      return false;
  }
}

export function pick(looks: readonly Described[], f: Filter, query: string): Described[] {
  return looks.filter((l) => inFilter(l, f) && matches(l, query));
}

/** noMatch is what an empty result says: what was searched, and the wider search. */
export function noMatch(f: Filter, query: string, total: number): { title: string; line: string; wider: string | null } {
  const q = `“${query.trim()}”`;
  const where = f.kind === 'favorites' ? 'favorites' : f.kind === 'shows' ? 'shows' : f.kind === 'tag' ? `${f.tag} looks` : 'looks';
  if (f.kind === 'all' || f.kind === 'build') return { title: `No looks match ${q}`, line: `There are ${count(total)} looks in all.`, wider: null };
  return {
    title: `No ${where} match ${q}`,
    line: `You searched your ${where}. There are ${count(total)} looks in all.`,
    wider: `Search all ${count(total)} looks`,
  };
}

/**
 * onWords is what Looks says of a saved look that is on the house (S38): "On the house now" when any of it shows,
 * or, when a newer look covers it everywhere, that it is on and hidden, under which look. Null when it is not on.
 */
export function onWords(on: readonly Pick<HouseLook, 'showing' | 'hidden_by'>[], w: { on: string; hidden: (under: string) => string }): string | null {
  if (on.length === 0) return null;
  if (on.some((l) => l.showing !== 'hidden')) return w.on;
  const under = on.flatMap((l) => l.hidden_by ?? []).map((x) => x.name);
  return w.hidden([...new Set(under)].join(' and '));
}
