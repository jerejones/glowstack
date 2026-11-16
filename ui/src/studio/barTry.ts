// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The command bar's try-on (decision 30), the pure part: the look the bar
// wants tried on, from what it reads now, and the gate for Enter. The
// server holds one look per screen for the bar (tryon.bar, item "b"), set
// whole at each reading through the one sender (studio/useBarTry.ts); a
// tie tries on its highlighted candidate; anything that is not a look to
// put on wants none. Enter is the studio's ordinary Put on, and only when
// the gate says the picture is the bar's newest reading.

import type { TryOnBar } from '../api/types.gen.ts';
import { untilOf } from './bar.ts';
import type { Result } from './reader.ts';

/** BAR_KEY is the one sender's key for the bar's reading: one queue, newest wins. */
export const BAR_KEY = 'bar';

/** NONE is the bar wanting nothing tried on. */
export const NONE: TryOnBar = { none: true };

/** desired is what the bar wants tried on for what it reads now (now: the time an "until" is counted from). */
export function desired(result: Result, now: Date): TryOnBar {
  if (result.kind !== 'resolved' && result.kind !== 'ambiguous') return NONE;
  const r = result.reading;
  if (r.act !== 'put' || !r.look || !r.place) return NONE;
  const out: TryOnBar = r.look.quick ? { quick: r.look.quick } : { look: r.look.id };
  out.place = r.place.set ? { targets: [...r.place.set.targets], except: [...r.place.set.except] } : { targets: [r.place.id], except: [] };
  if (r.level !== null && !r.look.quick) out.settings = { brightness: r.level / 100 };
  if (r.time) out.lifetime = 'for' in r.time ? { for: `${r.time.for} ${r.time.unit}` } : { until: untilOf(r.time.until.h, r.time.until.m, now).toISOString() };
  return out;
}

/**
 * finishes says whether an answer to a press made in opening `pressed` of the bar may finish the bar now (close it,
 * or say why there): only while that same opening is still the one open (review 2, M1). A later opening is someone's
 * new work, and an old answer leaves it alone; nothing is ever sent because of an answer.
 */
export function finishes(pressed: number, bar: { open: boolean; opening: number }): boolean {
  return bar.open && bar.opening === pressed;
}

/** What the gate reads: the bar, its sender, the try-on as shown, and the screen. */
export interface GateIn {
  /** The reading is resolved, and is a look to put on. */
  resolved: boolean;
  /** The seq of the bar's newest press, or 0 for none yet. */
  newest: number;
  /** The seq that wrote the bar's look in the try-on shown, or null when it has none. */
  slot: number | null;
  /** The bar's sender holds nothing waiting or in flight. */
  idle: boolean;
  /** A change to what is waiting is unanswered (the normal Put on's gate). */
  pending: boolean;
  /** A Put on is unanswered. */
  putting: boolean;
  /** The lights are live (the button's own gate says why when not). */
  live: boolean;
  /** The bar's last set was refused, its answer lost, or the server could not try the reading on: why, in its words. */
  failed: string | null;
}

/** The gate's answer: Enter can put on, or not, and the words the button says why with (null: quietly, it is coming). */
export type Gate = { ok: true } | { ok: false; why: string | null };

/**
 * barGate is Enter's gate for a look (decision 30, item 5). It opens only
 * when the try-on shown holds the bar's look as its newest press wrote
 * it, nothing of the bar's is on its way, nothing else waiting is
 * unanswered and no Put on is, with the link live. While the reading is
 * on its way the button is disabled and says nothing; it says why only
 * when the reading was refused, lost or could not be tried on. A press
 * while closed does nothing and is not kept.
 */
export function barGate(g: GateIn): Gate {
  if (!g.resolved) return { ok: false, why: null };
  if (!g.live) return { ok: false, why: null };
  if (g.failed !== null) return { ok: false, why: g.failed };
  if (g.putting) return { ok: false, why: null };
  if (g.pending) return { ok: false, why: null };
  if (!g.idle) return { ok: false, why: null };
  if (g.newest === 0 || g.slot !== g.newest) return { ok: false, why: null };
  return { ok: true };
}
