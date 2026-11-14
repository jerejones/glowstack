// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A look's end as the house's clock reads it (WP7 review 2, M1). The
// server sends the reading in the site's zone (WallEnd: "23:30", "11:30
// pm", the site's date, the zone, a skipped time moved), and the screen
// says those, formatting nothing in its own zone: the time field holds the
// same reading it sends back, so confirming an unchanged field keeps the
// house's clock reading ("23:30"); the server resolves its next occurrence
// as it answers, which is tomorrow's once its clock has passed it. When the phone's zone is not the house's, or the house's zone
// is not named (the server's own, unnamed), the words say "house time".
// Which day it falls on is worked out again from the server's clock
// (api/serverClock.ts) in the site's zone, so "tomorrow" becomes "today" at
// the house's midnight without a new message. Pure, so node --test runs it.

import type { WallEnd } from '../api/types.gen.ts';

/** siteDate is the site's date ("2026-11-14") at the moment ms, in zone (an IANA name). */
export function siteDate(ms: number, zone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}

/** nextDate is the calendar date after date ("2026-11-14" → "2026-11-15"): a day of the calendar, not 24 hours. */
export function nextDate(date: string): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** dayOf is the site's day the end falls on, against the server's now: today, tomorrow (the site's next calendar date) or later. */
export function dayOf(e: Pick<WallEnd, 'day' | 'date' | 'zone'>, serverNow: number): WallEnd['day'] {
  if (!e.zone) return e.day; // the server's own unnamed zone: its word, as of the message
  const today = siteDate(serverNow, e.zone);
  if (e.date === today) return 'today';
  if (e.date === nextDate(today)) return 'tomorrow';
  return e.date < today ? 'today' : 'later';
}

/** houseTime says whether a screen in phoneZone must say the time is the house's: in another zone, or one not named. */
export const houseTime = (e: Pick<WallEnd, 'zone'>, phoneZone: string): boolean => !e.zone || e.zone !== phoneZone;

/** endWords is the end as a sentence says it: "11:30 pm", "7:05 am tomorrow", "8:00 pm on Nov 16", with ", house time" when the phone's zone is another. */
export function endWords(e: WallEnd, phoneZone: string, serverNow: number): string {
  const day = dayOf(e, serverNow);
  const when = day === 'tomorrow' ? `${e.words} tomorrow` : day === 'later' ? `${e.words} on ${e.date_words}` : e.words;
  return houseTime(e, phoneZone) ? `${when}, house time` : when;
}

/** clockWords reads a time of day as a person does: "02:30" is "2:30 am". */
export function clockWords(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** movedWords says why the end is not the time asked: the clock skips it that night. Null when it is the time asked. */
export function movedWords(e: Pick<WallEnd, 'moved' | 'words'>): string | null {
  if (!e.moved) return null;
  return `The clocks change that night and never read ${clockWords(e.moved)}, so it ends at ${e.words}, when they jump past it.`;
}

/** phoneZone is this screen's own zone (an IANA name). */
export function phoneZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
