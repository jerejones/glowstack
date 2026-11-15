// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A draft (FX5c review 3; decisions.md, "A draft is one unit"): what a
// person types into a form that saves one thing, from the first change to
// its end. One pure unit for the five forms that have one (a timed look's,
// a place's rename, its other names, a group's editing, where the house
// is); the forms keep these states where they kept their drafts, call the
// events below as things happen, and draw what see() says. Nothing else
// decides what a draft is, says or may send.
//
// Its rules, and nothing else:
//
//  1. What the person typed is the draft, all of it: every change of any
//     field's visible text, parsed or not, is a change (typed), and a new
//     revision. A save's completion ends the draft only when it completed
//     the revision that is still there; typed on since, the draft goes on,
//     on the thing saved.
//  2. What a draft knows of the server is only what the server said in
//     answer to its own command: the id it made, and the version it wrote
//     (CommandReply.wrote). That is its base, and no other: any other
//     version of its thing arriving is another screen's change, and the
//     person chooses (Use theirs, Keep mine), whenever it arrives. A save
//     found done with no answer (its write listed, api/known.ts) has no
//     version from the server: its draft is on no version until the person
//     chooses one.
//  3. A list is compared with a draft only when the list is past that
//     draft's own write (its position: the site generation, or the state
//     version, the answer gave; for a save found with no answer, the
//     screen's when it was found). Before that the draft is saved, waiting
//     for the list: it never says gone, never says another screen, never
//     offers to make its thing again. Absence from an older list proves
//     nothing.
//  4. What a draft may send is decided here, at the one place it sends
//     (send): a make that is not known sends nothing, by any route (a
//     button, Enter in any field, a form's implicit submit); a save in
//     flight is not sent again; nor one on a version the person has not
//     chosen, nor one whose thing is gone (until they choose to make it
//     again: remake). The forms' buttons only reflect it.

/** Where a list is: a site generation, or a state version. Higher is later. */
export type At = number;

/** How a form's drafts compare two of their thing's versions (a timed look's revision, a name, a group, a location). */
export type Same<B> = (a: B, b: B) => boolean;

export interface Draft<V, B> {
  /** Kept across its edits; new for each draft begun (answerSave.ts: a save's words show on its own draft only). */
  readonly token: string;
  /** It makes a new thing: it has no id yet. */
  readonly makes: boolean;
  /** The thing it is on: an id, or null for a new one not yet made. */
  readonly thing: string | null;
  /** Everything the person typed, as the form shows it. */
  readonly value: V;
  /** Its revision: one more for each change typed. */
  readonly rev: number;
  /** The version of its thing it is on; null for a new thing, or for one saved with no version said. */
  readonly base: B | null;
  /** The revision a save in flight sent, or null. */
  readonly sent: number | null;
  /** That save has no answer, and is being checked (api/known.ts). */
  readonly checking: boolean;
  /** Saved: where a list holds its own write. Until a list is there, it is waiting for the list. */
  readonly ownAt: At | null;
  /** A list past its own write has been seen. */
  readonly listed: boolean;
  /** Another screen's version, arrived: the person chooses theirs or theirs-as-base with theirs (mine). */
  readonly theirs: B | null;
  /** Its thing is not in a list past its own write: deleted on another screen. */
  readonly gone: boolean;
  /** What the last save's end said that is not done: refused, not known (none, restarted). */
  readonly outcome: { kind: 'refused'; code: string; text: string; fix?: string } | { kind: 'not_known' } | { kind: 'restarted' } | null;
  /** It is over: its last revision saved, discarded, or the page left. The form lets it go. */
  readonly over: boolean;
}

/** begin is a draft from its first change: on a thing as the list shows it (base), or on a new one. */
export function begin<V, B>(token: string, value: V, thing: string | null, base: B | null): Draft<V, B> {
  return { token, makes: thing === null, thing, value, rev: 1, base, sent: null, checking: false, ownAt: null, listed: true, theirs: null, gone: false, outcome: null, over: false };
}

/** typed is any change of what the form shows, parsed or not: a new revision. */
export function typed<V, B>(d: Draft<V, B>, value: V): Draft<V, B> {
  if (d.over) return d;
  return { ...d, value, rev: d.rev + 1 };
}

/** Why a draft may not send now, or null when it may (rule 4). */
export function holdsBack<V, B>(d: Draft<V, B>): 'over' | 'in flight' | 'not known' | 'choose' | 'gone' | null {
  if (d.over) return 'over';
  if (d.sent !== null) return 'in flight';
  if (d.makes && d.outcome !== null && d.outcome.kind !== 'refused') return 'not known';
  if (d.theirs !== null || (!d.makes && d.base === null)) return 'choose';
  if (d.gone) return 'gone';
  return null;
}

/** send is the one place a draft sends: whether it may, and the draft as sent. Every route to sending calls it. */
export function send<V, B>(d: Draft<V, B>): { draft: Draft<V, B>; send: boolean } {
  if (holdsBack(d) !== null) return { draft: d, send: false };
  return { draft: { ...d, sent: d.rev, checking: false, outcome: null }, send: true };
}

/** noAnswer: the save has no answer; it is being checked. */
export function noAnswer<V, B>(d: Draft<V, B>): Draft<V, B> {
  return d.over || d.sent === null ? d : { ...d, checking: true };
}

/**
 * saved: the save was done. thing: the id it made or changed; wrote: the version it wrote (the answer's), or null when
 * found done with no answer; at: where a list holds it. It ends the draft if the revision it sent is still the last.
 */
export function saved<V, B>(d: Draft<V, B>, thing: string, wrote: B | null, at: At): Draft<V, B> {
  // Ended is final (review 4, S2): the save is still followed by its form for its outcome, but no draft comes back.
  if (d.over || d.sent === null) return d;
  const ended = d.rev === d.sent;
  return { ...d, makes: false, thing, base: wrote, sent: null, checking: false, ownAt: at, listed: false, theirs: null, gone: false, outcome: null, over: ended };
}

/** refused: the server refused it; nothing was done. What was typed stays, and Save sends it again. */
export function refused<V, B>(d: Draft<V, B>, text: string, fix?: string, code = 'refused'): Draft<V, B> {
  if (d.over || d.sent === null) return d;
  return { ...d, sent: null, checking: false, outcome: { kind: 'refused', code, text, ...(fix ? { fix } : {}) } };
}

/** notKnown: not answered and not found (or Glowstack restarted before it answered): not known, and it stays so. */
export function notKnown<V, B>(d: Draft<V, B>, restarted = false): Draft<V, B> {
  if (d.over || d.sent === null) return d;
  const out = { ...d, sent: null, checking: false, outcome: restarted ? ({ kind: 'restarted' } as const) : ({ kind: 'not_known' } as const) };
  // A restart ended it: the old process's positions mean nothing to the new one (review 4, M2).
  return restarted ? restart(out) : out;
}

/**
 * restart: Glowstack restarted (a new boot): its lists are counted afresh, so the old process's position for the
 * draft's own write means nothing (review 4, M2). The draft is put against the new process's next list from its own
 * base: that version is no other screen's; any other is said (rule 2), its absence is gone; nothing is taken unchosen.
 * A save in flight is not answered by it (notKnown(d, true) ends that, and comes here).
 */
export function restart<V, B>(d: Draft<V, B>): Draft<V, B> {
  if (d.over || d.ownAt === null) return d;
  return { ...d, ownAt: null, listed: true };
}

/**
 * list: a list arrived (at: where it is) with its thing's version, or null when the thing is not in it. Compared only
 * once it is past the draft's own write (rule 3); then another version is another screen's (rule 2), and absence is
 * its thing deleted elsewhere.
 */
export function list<V, B>(d: Draft<V, B>, at: At, version: B | null, same: Same<B>): Draft<V, B> {
  if (d.over || d.thing === null) return d;
  // In flight, its own write's place is not known yet: a list may already hold it, so nothing is compared.
  if (d.sent !== null) return d;
  if (d.ownAt !== null && at < d.ownAt) return d; // before its own write: nothing it shows is known to be after it
  let next: Draft<V, B>;
  if (version === null) next = { ...d, listed: true, gone: true, theirs: null };
  else if (d.theirs !== null && same(d.theirs, version)) next = { ...d, listed: true };
  else if (d.base !== null && same(d.base, version)) next = { ...d, listed: true, gone: false, theirs: null };
  else next = { ...d, listed: true, gone: false, theirs: version };
  // Nothing changed: the same draft (a form calls this whenever its list is drawn).
  const unchanged = next.listed === d.listed && next.gone === d.gone && (next.theirs === d.theirs || (next.theirs !== null && d.theirs !== null && same(next.theirs, d.theirs)));
  return unchanged ? d : next;
}

/** useTheirs: the person takes the other version, its values replacing what they typed (value: the form filled from it). */
export function useTheirs<V, B>(d: Draft<V, B>, value: V): Draft<V, B> {
  if (d.over || d.theirs === null) return d;
  return { ...d, base: d.theirs, theirs: null, value, rev: d.rev + 1 };
}

/** keepMine: the person keeps what they typed, on the other version (Save names it). */
export function keepMine<V, B>(d: Draft<V, B>): Draft<V, B> {
  if (d.over || d.theirs === null) return d;
  return { ...d, base: d.theirs, theirs: null };
}

/**
 * remake: the person chooses to make a thing that is gone again from what they typed: a new thing. What the last
 * save's end said was of the change of the thing gone, not of this make (review 4, M3: kept, a change not known made
 * the remake "a make not known" and Save sent nothing, for good).
 */
export function remake<V, B>(d: Draft<V, B>): Draft<V, B> {
  if (d.over || !d.gone) return d;
  return { ...d, makes: true, thing: null, base: null, gone: false, ownAt: null, listed: true, outcome: null };
}

/** end: discarded, cancelled, closed, or the page left: the draft is over (a save in flight is still followed). */
export function end<V, B>(d: Draft<V, B>): Draft<V, B> {
  return d.over ? d : { ...d, over: true };
}

/** What a form draws for its draft. */
export interface DraftView {
  /** What the draft says, the first that holds: checking; another screen's version; gone; waiting for the list; the outcome. */
  says: 'checking' | 'theirs' | 'gone' | 'waiting' | 'refused' | 'not_known' | 'restarted' | null;
  /** Its save is in flight. */
  busy: boolean;
  /** Save may send (send() decides; this is what the button shows). */
  maySend: boolean;
  /** A make that is not known: the form offers only to close. */
  closeOnly: boolean;
}

/** see is what a form draws for its draft. */
export function see<V, B>(d: Draft<V, B>): DraftView {
  const says: DraftView['says'] = d.checking ? 'checking'
    : d.theirs !== null ? 'theirs'
      : d.gone ? 'gone'
        : d.ownAt !== null && !d.listed ? 'waiting'
          : d.outcome?.kind ?? null;
  return { says, busy: d.sent !== null, maySend: holdsBack(d) === null, closeOnly: d.makes && d.outcome !== null && d.outcome.kind !== 'refused' };
}
