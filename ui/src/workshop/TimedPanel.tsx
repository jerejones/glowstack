// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Schedule's panel (slice W7; d-schedule): one timed look, as the
// sentence with a start ("Put Hearth glow on Everything at sunset until
// 11:00 pm"), its days, its brightness and its switch; what it is doing;
// and Remove. A change shows Save and Discard at the foot with when it
// first runs and the dates it will not run; nothing on the house changes,
// and what a run put on stays until the end it started with. The switch
// and Remove act at once and are each one step for Undo; neither takes off
// what is on. "Add a timed look" opens a new one with "Choose a look".
// With no location it offers to set where the house is.
//
// Every command here changes the schedule (schedule.json) and names the
// timed look open here, its subject (decision 31), and the version shown
// (decision 19). Nothing here puts light on the house when it is pressed.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { act } from '../api/client.ts';
import { apiURL, pageAPIBase } from '../api/base.ts';
import type { Sent } from '../api/commands.ts';
import type { HouseLook, LibraryLook, ScheduleCheckReply, ScheduleNight, ScheduleTopic, Site, SiteLocation, TimedLook } from '../api/types.gen.ts';
import { Link } from '../app/Link.tsx';
import { useLights } from '../app/LightsGate.tsx';
import { Button, ButtonRow } from '../kit/Button.tsx';
import { Chip } from '../kit/Chip.tsx';
import { Reasoned } from '../kit/control.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Slider } from '../kit/Slider.tsx';
import { Subject, useSubjectOf } from '../kit/subject.ts';
import { Switch } from '../kit/Switch.tsx';
import { TextField } from '../kit/TextField.tsx';
import { useSetting } from '../kit/useSetting.ts';
import {
  WAITING,
  AUTOMATION, daysOf, draftOf, formAgainst, formOf, formProblem, lengthWords, marksOf, newForm, nightNote, offsetWords, clockWords, readClock, readPair, runWords, saveOf, SCHEDULE, statusOf, wall,
  timeOf, whenOf, zoneOf, type Form,
} from './schedule.ts';
import type { SaveAction } from './saveWords.ts';
import { answerSave, newDraft, useSaveAnswer, type Done } from './answerSave.ts';
import { begin, keepMine, list, remake, see, send as sendDraft, typed, useTheirs, type Draft } from './draft.ts';
import { FormFocus } from './FormFocus.tsx';
import { buttonNamed } from './formFocus.ts';
import { answerDraft, DraftBook, stateNow, useDraftBook, useDrafts, type Apply } from './draftSave.ts';
import { saveWords } from './saveWords.ts';
import { THEIRS_UNSURE } from './PlaceTree.tsx';
import styles from './DeskSchedule.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export type Panel = { kind: 'timed'; id: string } | { kind: 'new' } | { kind: 'locate' };

interface PanelProps {
  panel: Panel | null;
  setPanel: (p: Panel | null) => void;
  topic: ScheduleTopic;
  site: Site;
  library: readonly LibraryLook[];
  night: ScheduleNight | null;
  now: number;
  house: readonly HouseLook[];
  /** Steps the page to a day, as the arrows do (FX5c, WR21). */
  showDay: (date: string) => void;
  /** A timed look saved, by id: the page brings its row into view (FX5c, WR21). */
  onSaved: (id: string) => void;
  /** This visit of the page: the token of a press with no draft (a switch, Remove; answerSave.ts). */
  visit: string;
}

/** The days as the chips show them, Sunday first (d-schedule): a letter, with the day's name spoken. */
const DAY_CHIPS: readonly (readonly [string, string, string])[] = [
  ['sun', 'S', 'Sunday'], ['mon', 'M', 'Monday'], ['tue', 'T', 'Tuesday'], ['wed', 'W', 'Wednesday'], ['thu', 'T', 'Thursday'], ['fri', 'F', 'Friday'], ['sat', 'S', 'Saturday'],
];
const OFFSETS = Array.from({ length: 49 }, (_, i) => -120 + i * 5);
const LENGTHS = [3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480, 600, 720];

/** A place, a group, a zone or Everything, for the sentence's place. */
function placeOptions(site: Site): { label: string; options: { id: string; name: string }[] }[] {
  const places = site.places ?? [];
  const zones = new Set((site.zones ?? []).map((z) => z.place));
  const groups = site.groups ?? [];
  const groupIds = new Set(groups.map((g) => g.id));
  return [
    { label: 'The house', options: places.filter((p) => p.everything).map((p) => ({ id: p.id, name: p.name })) },
    { label: 'Groups', options: groups.map((g) => ({ id: g.id, name: g.name })) },
    { label: 'Zones', options: places.filter((p) => zones.has(p.id)).map((p) => ({ id: p.id, name: p.name })) },
    { label: 'Places', options: places.filter((p) => !p.everything && !zones.has(p.id) && !groupIds.has(p.id)).map((p) => ({ id: p.id, name: p.name })) },
  ].filter((g) => g.options.length > 0);
}

/** A native select in the sentence: its words, its choices. It changes this panel's form only. */
function Pick({ label, value, onChange, disabled, children }: { label: string; value: string; onChange: (v: string) => void; disabled: boolean; children: ReactNode }) {
  return (
    <label className={styles.pick}>
      <span className={styles.pickLabel}>{label}</span>
      <select className={cx(text.m, styles.select)} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
      <Icon name="down" size={18} className={styles.pickArrow} />
    </label>
  );
}

/** The widest times the page writes (FX5c, WR1): a time field is as wide as the widest of them, in its own font. */
const CLOCK_WIDEST = [clockWords('12:45'), clockWords('22:55'), clockWords('00:00')];

/** Why a time field holds Save back: its words are not a time (review 1, M6). */
const clockReason = (what: string) => `Write the ${what} as a time, like 6:30 pm`;

/**
 * ClockField is a time of day as the page writes every time ("6:00 pm"), not the browser's own field (FX3c, WS65): it
 * takes what is typed in the forms a person writes (readClock) and sets the time as soon as the words read as one,
 * showing beside it what it read. What it shows is part of what Save checks (review 1, M6): blank or unreadable
 * words are the form's problem (onBad), never the last time that read. Leaving the field (review 1, S1), a time
 * typed some other way takes the page's form, and a polite status says what it was read as.
 */
function ClockField({ label, what, value, typed, onTyped, onBad, disabled }: { label: string; /** What it is, in Save's reason ("start time"). */ what: string; value: string; /** What is being typed, while it is not the time shown: part of the draft (draft.ts, rule 1), kept by its form. */ typed: ClockText | null; /** Every change of what the field shows, with the time it now reads as when that is new. */ onTyped: (typed: ClockText | null, at?: string) => void; onBad: (bad: boolean) => void; disabled: string | null }) {
  // What leaving the field read the words as, said once (a live region), until typing starts again.
  const [said, setSaid] = useState<string | null>(null);
  const mine = typed && (readClock(typed.text) ?? typed.at) === value ? typed : null;
  const read = mine ? readClock(mine.text) : null;
  const bad = !!mine && !read;
  useEffect(() => {
    onBad(bad);
  }, [bad, onBad]);
  // Gone (its start or end no longer a time of day): it holds Save back no more.
  useEffect(() => () => onBad(false), [onBad]);
  const change = (text: string) => {
    setSaid(null);
    const at = readClock(text);
    onTyped({ text, at: at ?? value }, at && at !== value ? at : undefined);
  };
  // While typing, what the words are read as, tied to the field (review 2, R2-S1); with no am or pm, the rule said.
  const reading = mine && read && mine.text.trim() !== clockWords(read) ? (/[ap]\.?m\.?|noon|midnight/i.test(mine.text) ? clockWords(read) : `${clockWords(read)}: with no am or pm, the 24-hour clock`) : null;
  const input = useRef<HTMLInputElement>(null);
  const readId = useId();
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    if (reading) el.setAttribute('aria-describedby', readId);
    else if (el.getAttribute('aria-describedby') === readId) el.removeAttribute('aria-describedby');
  });
  const leave = () => {
    if (!mine || !read) return;
    if (mine.text.trim() !== clockWords(read)) setSaid(`Read “${mine.text.trim()}” as ${clockWords(read)}.`);
    onTyped(null);
  };
  // Enter reads the field as leaving it does, before anything is sent; with nothing to read, it saves as ever.
  const enter = () => {
    if (mine && read) leave();
    else input.current?.form?.requestSubmit();
  };
  return (
    <span className={styles.clockField} data-clock-field={label} onBlur={leave}>
      {/* As wide as the widest time the page writes, in the field's own font (FX5c, WR1): hidden copies of those times
          size the cell the field fills, with its padding and room for the caret; it grows with the text's size. */}
      <span className={styles.clockBox}>
        {CLOCK_WIDEST.map((w) => (
          <span key={w} className={cx(text.b, styles.clockSizer)} aria-hidden="true">
            {w}
          </span>
        ))}
        <TextField label={label} value={mine ? mine.text : clockWords(value)} onChange={change} disabled={disabled} error={bad ? clockReason(what) : null} inputRef={input} onEnter={enter} enterOffer />
      </span>
      {/* One place for what the words are read as: while typing, the reading, tied to the field; leaving it, what it
          was read as. One slot, so leaving the field moves nothing under the pointer (a press on a day chip lands). */}
      <span id={readId} className={cx(text.m, styles.note, styles.clockSlot)} role="status" aria-live="polite" {...(reading ? { 'data-clock-reads': '' } : said ? { 'data-clock-said': '' } : {})}>
        {reading ?? said ?? ''}
      </span>
    </span>
  );
}

/** The check Save is told first (POST schedule/check): problems, when it first runs, the dates it does not. */
/**
 * useCheck asks the server's check for the draft, and gives its reply only while that reply is the one for what is
 * on the page now (review 1, M2): the draft, and what the check worked from beside it, the house's location, its
 * clock's zone and the house's date. Anything of those changed (a location set on another screen, the day moving
 * on) asks again, and nothing of the old reply is shown while the new one is asked; an answer to an older asking,
 * whichever order the answers come in, is never taken.
 */
function useCheck(timed: string | null, form: Form, basis: unknown): ScheduleCheckReply | null {
  const [got, setGot] = useState<{ key: string; reply: ScheduleCheckReply } | null>(null);
  const draft = draftOf(form);
  const key = JSON.stringify([timed, draft, basis]);
  useEffect(() => {
    if (!form.look) return;
    let live = true;
    fetch(apiURL(pageAPIBase(document), 'schedule/check'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(timed ? { timed } : {}), draft }) })
      .then(async (res) => (res.ok ? ((await res.json()) as ScheduleCheckReply) : null))
      .catch(() => null)
      .then((reply) => live && reply && setGot({ key, reply }));
    return () => {
      live = false;
    };
    // key names the draft and what the check worked from, exactly.
  }, [key]);
  return got?.key === key ? got.reply : null;
}

/** The timed look open in the panel (its subject), or a new one (':new'). */
/** What is typed into a time field while it is not the time shown: its words, and the time they last read as. */
export interface ClockText {
  text: string;
  at: string;
}

/**
 * A timed look's draft (draft.ts): everything its form shows, the half-typed words of its time fields with it (rule
 * 1), on the look's revision as the list showed it (its base: a revision, TimedLook.rev).
 */
export interface TimedValue {
  form: Form;
  clock: { start: ClockText | null; end: ClockText | null };
}
export type TimedDraft = Draft<TimedValue, string>;

type EditorProps = Omit<PanelProps, 'panel'> & {
  t: TimedLook | null;
  /** Its draft, if one is begun, kept by the panel's book under bookKey (':new', or the look's id). */
  draft: TimedDraft | null;
  book: DraftBook<TimedValue, string>;
  bookKey: string;
};

function TimedEditor({ t, topic, site, library, night, now, house, setPanel, showDay, onSaved, visit, draft, book, bookKey }: EditorProps) {
  const { id } = useSubjectOf(['timed'], 'TimedEditor');
  const lights = useLights();
  const off = lights.live ? null : lights.reason;
  const z = zoneOf(topic.time_zone);
  const everything = site.places?.find((p) => p.everything)?.id ?? 'everything';
  const [fresh] = useState<Form>(() => newForm(everything, !!topic.location));
  // What it shows: its draft, or the timed look as the list has it, or a new one's first form.
  const v = draft ? see(draft) : null;
  const form = draft ? draft.value.form : t ? formOf(t) : fresh;
  const clock = draft?.value.clock ?? { start: null, end: null };
  const gone = v?.says === 'gone';
  // The answer of its presses with no draft (the switch, Remove), kept by the look (answerSave.ts).
  const answer = useSaveAnswer(`timed:${id}`, [visit]);
  const busy = v?.busy ? 'save' : (answer.busy as 'switch' | 'remove' | null);
  // Whether each time field shows words that are not a time (ClockField's onBad).
  const [badClock, setBadClock] = useState({ start: false, end: false });
  const badStart = useCallback((b: boolean) => setBadClock((c) => (c.start === b ? c : { ...c, start: b })), []);
  const badEnd = useCallback((b: boolean) => setBadClock((c) => (c.end === b ? c : { ...c, end: b })), []);
  const action: SaveAction = draft ? (draft.makes ? 'timed.add' : 'timed.change') : t ? 'timed.change' : 'timed.add';
  const error = draft?.checking ? saveWords(action, { kind: 'checking' }) : draft?.outcome ? saveWords(action, draft.outcome) : answer.words;
  // The house's date, as its clock reads now: the check looks a year ahead from it.
  const today = wall(now, z);
  const todayDate = `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`;
  const check = useCheck(t ? id : null, form, [topic.location ?? null, topic.time_zone, todayDate]);
  const dirty = !t || !!draft;
  // Every change of what the form shows is a change of its draft (draft.ts, rule 1): the first begins it, on the
  // look as the list shows it.
  const change = (p: Partial<Form>, words?: Partial<TimedValue['clock']>) => {
    const d = book.get(bookKey);
    const next = (cur: TimedValue): TimedValue => ({ form: { ...cur.form, ...p }, clock: { ...cur.clock, ...words } });
    if (!d) book.put(bookKey, begin(newDraft(), next({ form, clock }), t?.id ?? null, t?.rev ?? null));
    else book.apply(bookKey, d.token)((x) => typed(x, next(x.value)));
  };
  const set = (p: Partial<Form>) => change(p);
  const own = useSetting<number>(Math.round((form.brightness ?? 1) * 100), {
    things: [], // the form before it is saved: this screen's own
    send: (v, phase) => {
      if (typeof phase === 'boolean') set({ brightness: v / 100 });
    },
  });
  // What a press with no draft was doing, for the words if it is not done (FX5c, WR7).
  const answered = (what: 'switch' | 'remove', said: SaveAction, sent: Sent, done?: (k: Done) => void) => answerSave(`timed:${id}`, said, sent, visit, done, what);
  // A time field showing words that are not a time holds Save back, with its reason (review 1, M6).
  const clockProblem = form.startKind === 'at' && badClock.start ? clockReason('start time') : form.endKind === 'at' && badClock.end ? clockReason('end time') : null;
  const problem = v?.says === 'theirs' ? (draft?.base === null ? 'Choose which to keep first' : 'It changed on another screen: choose which to keep') : (formProblem(form) ?? clockProblem ?? check?.problems?.[0] ?? null);
  // The one place it sends (draft.ts, rule 4): Save, Keep it as a new timed look, Enter in any field (a time field's
  // own Enter submits its form), the form's implicit submit. The unit says whether it may.
  const save = (again = false) => {
    if (problem) return;
    let d = book.get(bookKey) ?? begin(newDraft(), { form, clock }, t?.id ?? null, t?.rev ?? null);
    if (again) d = remake(d);
    const s = sendDraft(d);
    if (!s.send) return;
    book.put(bookKey, s.draft);
    const token = s.draft.token;
    // Its events reach it by its token, wherever it is kept: a new look's moves to the id it made, and the panel with it.
    const apply: Apply<TimedValue, string> = (fn) => {
      const key = book.keyOf(token);
      if (key === null) return null;
      const next = book.apply(key, token)(fn);
      // A look it made (a new one, or one kept as new after it was removed elsewhere): the draft goes to it, and the panel
      // with it only while the panel still shows this draft (review 4, M1: never another form's panel).
      if (next && !next.over && next.thing && key !== next.thing) {
        const shown = book.showing(token);
        book.move(key, next.thing);
        if (shown) setPanel({ kind: 'timed', id: next.thing });
      }
      return next;
    };
    answerDraft(act('schedule.save', saveOf(s.draft.value.form, id === ':new' ? null : { id, rev: s.draft.base ?? '' })), {
      apply, kind: 'timed', wrote: (r) => r.wrote?.rev || null, at: (r) => r.v, atNow: stateNow,
      showing: () => book.showing(token),
      ended: (thing) => {
        if (thing !== bookKey) setPanel({ kind: 'timed', id: thing });
        onSaved(thing);
      },
    });
  };
  // Discard (FX3c, WS43): what is typed goes; a new timed look, or one removed elsewhere, closes, and nothing changes.
  const discard = () => {
    book.put(bookKey, null);
    if (!t || gone) setPanel(null);
  };
  // Escape does what Discard does, while Discard is offered; with nothing typed, it closes the form (FX6c, WT9).
  const escape = (e: KeyboardEvent<HTMLFormElement>) => {
    // A list that is open takes its own Escape (the browser closes it, and the page does not hear it); from a closed
    // one, as from any field, it discards (review 1, S3).
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    if (dirty || !t) discard();
    else setPanel(null);
  };
  const run = t ? night?.runs?.find((r) => r.timed === t.id) : undefined;
  const located = !!topic.location;
  const status = t && night ? statusOf(t, run, house, night, now, z, located) : null;
  const onNow = run?.status === 'on' && run.start && run.end;
  const sameMinute = run?.start && night ? marksOf(night.automation ?? [], z).find((m) => Math.abs(m.at - Date.parse(run.start!)) < 60_000) : undefined;
  const sunset = form.startKind === 'sunset';
  // Every sentence about when it runs, from one function (WS42): waiting with no location, else the check's.
  const words = runWords({ start: draftOf(form).start, located, first: check?.first?.start ?? null, skips: check?.skips ?? [], from: todayDate, days: 365 }, now, z);
  const noLocation = words.waiting;
  // It takes the keyboard as it opens (its first field); closed, back to its opener: the look's row, or Add a timed
  // look (FX6c, WT9). Keyed by the look, not the draft: a draft begun by typing is the same form.
  const back = () => (t ? document.querySelector<HTMLElement>(`[data-timed="${CSS.escape(t.id)}"] button`) : buttonNamed(document, 'Add a timed look'));
  return (
    <FormFocus k={`timed:${id}`} back={back}>
      <form className={styles.editor} aria-label={t ? `${t.look_name} on ${t.place_name}` : 'A new timed look'} onSubmit={(e) => { e.preventDefault(); save(); }} data-timed-editor={id} data-checked={check ? 'yes' : 'no'} data-check-from={todayDate} onKeyDown={escape}>
        <h2 className={cx(text.cap, styles.panelHead)}>{t ? 'Timed look' : 'A new timed look'}</h2>
        {gone && (
          <div className={cx(text.m, styles.conflict)} role="status" data-timed-gone>
            <p>It was removed on another screen while you were changing it. What you typed is still here: keep it as a new timed look, or discard it.</p>
          </div>
        )}
        {v?.says === 'waiting' && (
          <p className={cx(text.m, styles.note)} role="status" data-timed-waiting>
            Saved. The list shows it once Glowstack has it; what you typed since is still here.
          </p>
        )}
        <div className={cx(text.m, styles.sentence)}>
          <span>Put</span>
          <Pick label="Look" value={form.look} onChange={(look) => set({ look })} disabled={!!off}>
            {!form.look && <option value="">Choose a look</option>}
            {library.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </Pick>
          <span>on</span>
          <Pick label="Place" value={form.place} onChange={(place) => set({ place })} disabled={!!off}>
            {placeOptions(site).map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </optgroup>
            ))}
          </Pick>
          <span>at</span>
          <Pick label="Starts" value={sunset ? `sunset:${form.offset}` : 'at'} onChange={(v) => (v === 'at' ? set({ startKind: 'at' }) : set({ startKind: 'sunset', offset: Number(v.slice(7)) }))} disabled={!!off}>
            <option value="at">a time of day</option>
            {OFFSETS.map((o) => (
              <option key={o} value={`sunset:${o}`}>{offsetWords(o, false)}</option>
            ))}
          </Pick>
          {!sunset && <ClockField label="Start time" what="start time" value={form.startAt} typed={clock.start} onTyped={(w, at) => change(at ? { startAt: at } : {}, { start: w })} onBad={badStart} disabled={off} />}
          <Pick label="Ends" value={form.endKind === 'at' ? 'at' : `for:${form.length}`} onChange={(v) => (v === 'at' ? set({ endKind: 'at' }) : set({ endKind: 'for', length: Number(v.slice(4)) }))} disabled={!!off}>
            <option value="at">until a time of day</option>
            {[...new Set([...LENGTHS, form.length])].sort((a, b) => a - b).map((m) => (
              <option key={m} value={`for:${m}`}>for {lengthWords(m)}</option>
            ))}
          </Pick>
          {form.endKind === 'at' && <ClockField label="Until" what="end time" value={form.endAt} typed={clock.end} onTyped={(w, at) => change(at ? { endAt: at } : {}, { end: w })} onBad={badEnd} disabled={off} />}
        </div>
        {v?.says === 'theirs' && draft && (
          <div className={cx(text.m, styles.conflict)} role="status" data-timed-conflict>
            <p>{draft.base === null || !t ? THEIRS_UNSURE : `Changed on another screen while you were changing it: now “${t.text}”, ${daysOf(t.days).toLowerCase()}.`}</p>
            <ButtonRow>
              <Button tone="quiet" size="sm" onPress={() => book.apply(bookKey, draft.token)((x) => (t ? useTheirs(x, { form: formOf(t), clock: { start: null, end: null } }) : x))}>Use theirs</Button>
              <Button tone="quiet" size="sm" onPress={() => book.apply(bookKey, draft.token)(keepMine)}>Keep mine</Button>
            </ButtonRow>
          </div>
        )}
        {noLocation && (
          <div className={cx(text.m, styles.warnLine)} data-waiting>
            <p>{WAITING}. {SCHEDULE.noLocation}.</p>
            <Button tone="quiet" size="sm" opens="editor" onPress={() => setPanel({ kind: 'locate' })}>Set where the house is</Button>
          </div>
        )}
        <div className={styles.daysField}>
          <div className={styles.daysHead}>
            <span className={cx(text.m, styles.fieldName)}>Days</span>
            <span className={cx(text.m, styles.fieldValue)}>{daysOf(form.days)}</span>
          </div>
          {/* Every day in view (FX3c, WS7): the chips wrap to a second row at the panel's narrowest, never scroll. */}
          <Reasoned reason={off} block>
            {(describedBy) => (
              <div className={styles.days} role="group" aria-label="Days" {...(describedBy ? { 'aria-describedby': describedBy } : {})} data-days>
                {DAY_CHIPS.map(([d, letter, name]) => (
                  <Chip key={d} label={name} chosen={form.days.includes(d)} disabled={off} reasonElsewhere onChange={(on) => set({ days: on ? [...form.days, d] : form.days.filter((x) => x !== d) })}>
                    {letter}
                  </Chip>
                ))}
              </div>
            )}
          </Reasoned>
          {nightNote(draftOf(form)) && <p className={cx(text.m, styles.note)}>{nightNote(draftOf(form))}</p>}
        </div>
        <div className={styles.brightness}>
          <Slider label="Brightness" valueText={form.brightness === null ? 'Its own' : `${Math.round(form.brightness * 100)}%`} value={own.value} setting={own} disabled={off} />
          {form.brightness !== null && (
            <Button tone="quiet" size="sm" onPress={() => set({ brightness: null })}>
              Use the look’s own
            </Button>
          )}
        </div>
        {t && (
          <div className={styles.switchField}>
            <Switch label="Switched on" on={t.on} busy={busy === 'switch'} disabled={off} onChange={(on) => answered('switch', on ? 'timed.on' : 'timed.off', act('schedule.switch', { timed: id, on, expect: t.rev }))} />
            <p className={cx(text.m, styles.note)}>{SCHEDULE.switchSays}</p>
          </div>
        )}
        {t && status && (
          <dl className={cx(text.m, styles.facts)} data-panel-status>
            <dt>{status.heading}</dt>
            <dd className={styles.statusWords}>
              <span data-panel-words {...(status.at ? { 'data-at': status.at } : {})}>{onNow ? `Since ${timeOf(Date.parse(run!.start!), z)}, until ${timeOf(Date.parse(run!.end!), z)}` : status.words}</span>
              {/* One press to the page of the run its words name, as the arrows step (FX5c, WR21). */}
              {status.day && night && status.day !== night.date && (
                <Button tone="quiet" size="sm" onPress={() => showDay(status.day!)}>
                  {SCHEDULE.goTo(status.day)}
                </Button>
              )}
            </dd>
            {status.inside && <dd className={styles.detail} data-put-on-now>{SCHEDULE.putOnNow}</dd>}
            {status.detail && (
              <dd className={cx(status.warn && styles.warn, styles.detail)}>
                {status.warn && <Icon name="alert" size={18} />}
                <span>{status.detail}</span>
                {status.warn && run?.status === 'on' && run.look && (
                  <Link to={`why/look/${run.look}`} className={cx(text.m, styles.why)}>
                    Why?
                  </Link>
                )}
              </dd>
            )}
            {sameMinute && (
              <dd className={styles.detail}>
                In the same minute {AUTOMATION}: {sameMinute.words.split(' · ').slice(1).join(', ')}. The house lists whichever went on last on top.
              </dd>
            )}
            {/* Its next start, unless its words already name it (review 1, N2: said once). */}
            {t.next?.start && run?.status !== 'upcoming' && status.at !== t.next.start && (
              <>
                <dt>Next</dt>
                <dd>{whenOf(Date.parse(t.next.start), now, z)}</dd>
              </>
            )}
          </dl>
        )}
        <div className={styles.panelFoot}>
          {dirty && (
            <>
              {/* A new timed look whose save is not known offers only to close: the list shows it if it was added, and Save
                  again could add it twice (FX5c review 2, B3). */}
              {v?.closeOnly ? (
                <>
                  <p className={cx(text.m, styles.error)} role="alert">
                    {error}
                  </p>
                  <ButtonRow>
                    <Button tone="quiet" size="sm" onPress={discard}>
                      Close
                    </Button>
                  </ButtonRow>
                </>
              ) : (
                <ButtonRow>
                  {gone ? (
                    <Button tone="gray" size="sm" busy={busy === 'save'} disabled={problem ?? off} error={error} onPress={() => save(true)}>
                      Keep it as a new timed look
                    </Button>
                  ) : (
                    <Button tone="gray" size="sm" submit busy={busy === 'save'} disabled={problem ?? off} error={error}>
                      Save
                    </Button>
                  )}
                  <Button tone="quiet" size="sm" onPress={discard}>
                    Discard
                  </Button>
                </ButtonRow>
              )}
              {!problem && words.waiting && <p className={cx(text.m, styles.note)} data-run-words="waiting">{WAITING}: it starts once the house’s location is set, as sunset is worked out from it.</p>}
              {!problem && check && words.first && <p className={cx(text.m, styles.note)} data-first-runs data-at={check.first?.start ?? undefined}>{words.first}</p>}
              {!problem && check && words.skips && <p className={cx(text.m, styles.note)} data-run-words="skips">{words.skips}</p>}
              {t && onNow && <p className={cx(text.m, styles.note)}>{SCHEDULE.stays(timeOf(Date.parse(run!.end!), z))}</p>}
            </>
          )}
          {t && (
            <Button tone="quiet" size="sm" busy={busy === 'remove'} disabled={off} onPress={() => answered('remove', 'timed.remove', act('schedule.remove', { timed: id, expect: t.rev }), () => setPanel(null))}>
              Remove
            </Button>
          )}
          {!dirty && t && (
            <p className={cx(text.m, styles.note)}>
              {SCHEDULE.changeFoot}
              {onNow ? ` ${SCHEDULE.stays(timeOf(Date.parse(run!.end!), z))}` : ''}
            </p>
          )}
          {!dirty && error && (
            <p className={cx(text.m, styles.error)} role="alert">
              {error}
            </p>
          )}
        </div>
      </form>
    </FormFocus>
  );
}

/** Where the house is (schedule.locate): degrees north and east, and its time zone; kept in the data folder. */
/** Why Save waits while a pasted pair cannot be read. */
const PASTE_PROBLEM = 'Paste two figures, latitude then longitude, like 12.5, -34.25';

/** A field of the location form, its name in the one field-label style (FX3c, WS69; FX2's, S45). */
function LocateField({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={styles.locateField}>
      <span className={cx(text.m, styles.fieldName)} aria-hidden="true">{name}</span>
      {children}
    </div>
  );
}

/** Where the house is, as a draft's version of it (draft.ts): one string per location, the same for the same place. */
const locationKey = (l: SiteLocation | null | undefined): string => JSON.stringify(l ? { latitude: l.latitude, longitude: l.longitude, time_zone: l.time_zone ?? '' } : null);

/** The location form's draft (draft.ts): all it shows, the paste with it (rule 1), on the location as the list had it. */
interface LocateValue {
  lat: string;
  lon: string;
  zone: string;
  pasted: string;
}

function Locate({ topic, setPanel }: Pick<PanelProps, 'topic' | 'setPanel'>) {
  const lights = useLights();
  const off = lights.live ? null : lights.reason;
  // The form is one draft, from when it opens to when it closes, on where the house was as it was filled from it:
  // what Save names (decision 19; review 1, M2). The zone offered is the server's own (review 1, M5).
  const fill = (l: SiteLocation | null | undefined, pasted = '') => ({ lat: l ? String(l.latitude) : '', lon: l ? String(l.longitude) : '', zone: l?.time_zone || topic.time_zone, pasted });
  // Its book lives as the form does (useDraftBook, review 4, M1): when the form closes, a save of it still on the way
  // closes nothing that opened since.
  const book = useDraftBook<LocateValue, string>();
  const [first] = useState(() => begin<LocateValue, string>(newDraft(), fill(topic.location), 'where', locationKey(topic.location)));
  useLayoutEffect(() => {
    if (!book.get('locate')) book.put('locate', first);
  }, [book, first]);
  const d = useDrafts(book).get('locate') ?? first;
  useEffect(() => book.show(d.token), [book, d.token]);
  // The schedule drawn, told to the draft (draft.ts, rule 3).
  useEffect(() => {
    const cur = book.get('locate');
    if (cur) book.apply('locate', cur.token)((x) => list(x, stateNow(), locationKey(topic.location), (a, b) => a === b));
  }, [topic, d, book]);
  const value = d?.value ?? fill(topic.location);
  const { lat, lon, zone, pasted } = value;
  const change = (next: (v: LocateValue) => LocateValue) => {
    const cur = book.get('locate');
    if (cur) book.apply('locate', cur.token)((x) => typed(x, next(x.value)));
  };
  // Typing a figure retires a paste, in view: the fields are then what Save sends (review 1, M4).
  const setLat = (v: string) => change((f) => ({ ...f, lat: v, pasted: '' }));
  const setLon = (v: string) => change((f) => ({ ...f, lon: v, pasted: '' }));
  const setZone = (v: string) => change((f) => ({ ...f, zone: v }));
  // A pair pasted at once: read, it fills the two fields; what is pasted stays to say what was read. Every change of
  // it, read or not, is a change of the draft (rule 1).
  const paste = (v: string) => {
    const p = readPair(v);
    change((f) => (p ? { ...f, pasted: v, lat: String(p.latitude), lon: String(p.longitude) } : { ...f, pasted: v }));
  };
  // A paste that cannot be read is the form's problem: Save never sends the pair from before it (review 1, M4).
  const pasteBad = pasted.trim() !== '' && !readPair(pasted);
  const v = d ? see(d) : null;
  const theirs = v?.says === 'theirs';
  // Taking theirs takes the whole draft: their figures, and no paste (review 2, R2-M1).
  const takeTheirs = () => d && book.apply('locate', d.token)((x) => useTheirs(x, fill(topic.location)));
  const error = d?.checking ? saveWords('locate', { kind: 'checking' }) : d?.outcome ? saveWords('locate', d.outcome) : null;
  const busy = v?.busy ?? false;
  const la = Number(lat);
  const lo = Number(lon);
  const problem = theirs ? 'It changed on another screen: choose which to keep' : pasteBad ? PASTE_PROBLEM : lat.trim() === '' || !Number.isFinite(la) || la < -90 || la > 90 ? 'Type degrees north, from -90 to 90' : lon.trim() === '' || !Number.isFinite(lo) || lo < -180 || lo > 180 ? 'Type degrees east, from -180 to 180' : null;
  // The one place it sends (draft.ts, rule 4): Save, Enter in a field, the form's own submit.
  const save = () => {
    const cur = book.get('locate');
    if (problem || !cur) return;
    const s = sendDraft(cur);
    if (!s.send) return;
    book.put('locate', s.draft);
    const location = { latitude: la, longitude: lo, time_zone: zone.trim() };
    const base = s.draft.base === null ? null : (JSON.parse(s.draft.base) as SiteLocation | null);
    // Done: the form closes, unless it was typed in since (FX5c review 2, B4): then it stays, on the location saved.
    answerDraft<LocateValue, string>(act('schedule.locate', { location, expect: { location: base } }), {
      apply: (fn) => book.apply('locate', s.draft.token)(fn), kind: null, at: (r) => r.v, atNow: stateNow,
      wrote: (r) => (r.wrote ? locationKey(r.wrote.location) : null),
      showing: () => book.showing(s.draft.token),
      ended: () => setPanel(null),
    });
  };
  return (
    <FormFocus k={`locate:${d.token}`} back={() => buttonNamed(document, 'Set where the house is')} onEscape={() => { book.put('locate', null); setPanel(null); }}>
      <form className={styles.editor} aria-label="Where the house is" onSubmit={(e) => { e.preventDefault(); save(); }} data-locate>
        <h2 className={cx(text.cap, styles.panelHead)}>Where the house is</h2>
        <p className={cx(text.m, styles.note)}>
          It is used to work out sunset at the house, on its clock ({zone.trim() || topic.time_zone}). It is kept in Glowstack’s data folder; nothing is sent anywhere.
        </p>
        {theirs && d && (
          <div className={cx(text.m, styles.conflict)} role="status" data-locate-conflict>
            <p>{d.base === null ? THEIRS_UNSURE : topic.location ? `Set on another screen while this was open: now ${topic.location.latitude}° north, ${topic.location.longitude}° east.` : 'Forgotten on another screen while this was open.'}</p>
            <ButtonRow>
              <Button tone="quiet" size="sm" onPress={takeTheirs}>Use theirs</Button>
              <Button tone="quiet" size="sm" onPress={() => book.apply('locate', d.token)((x) => keepMine(x))}>Keep mine</Button>
            </ButtonRow>
          </div>
        )}
        {v?.says === 'waiting' && (
          <p className={cx(text.m, styles.note)} role="status" data-locate-waiting>
            Saved. The day shows sunset once Glowstack has it; what you typed since is still here.
          </p>
        )}
        {/* One paste of both figures, as a map copies them (FX3c, WS44); read here, never looked up. */}
        <LocateField name="Both, pasted">
          <TextField label="Both, pasted" value={pasted} onChange={paste} disabled={off} error={pasteBad ? PASTE_PROBLEM : null} />
        </LocateField>
        <p className={cx(text.m, styles.note)} data-locate-help>
          In a map, press and hold the house and copy the two figures it shows: latitude, then longitude. North and east are positive; south and west are negative.
        </p>
        <LocateField name="Degrees north">
          <TextField label="Degrees north" numeric decimal value={lat} onChange={setLat} disabled={off} />
        </LocateField>
        <LocateField name="Degrees east">
          <TextField label="Degrees east" numeric decimal value={lon} onChange={setLon} disabled={off} />
        </LocateField>
        <LocateField name="Time zone">
          <TextField label="Time zone" value={zone} onChange={setZone} disabled={off} />
        </LocateField>
        <ButtonRow>
          <Button tone="gray" size="sm" submit busy={busy} disabled={problem ?? off} error={error}>
            Save
          </Button>
          <Button tone="quiet" size="sm" onPress={() => { book.put('locate', null); setPanel(null); }}>
            Cancel
          </Button>
        </ButtonRow>
      </form>
    </FormFocus>
  );
}

export function TimedPanel(props: PanelProps) {
  const { panel, topic } = props;
  const t = panel?.kind === 'timed' ? (topic.timed ?? []).find((x) => x.id === panel.id) ?? null : null;
  // Its drafts (draft.ts), by timed look (':new' for a new one), kept here so that nothing another screen does (a
  // removal included) drops what was typed (review 2, R2-M1).
  // Its book lives as the Schedule's panel does (useDraftBook, review 4, M1).
  const book = useDraftBook<TimedValue, string>();
  const drafts = useDrafts(book);
  // The draft the panel shows now (its key's): a completion moves the panel only for it (review 4, M1).
  const shownToken = (panel?.kind === 'new' ? drafts.get(':new') : panel?.kind === 'timed' ? drafts.get(panel.id) : undefined)?.token ?? null;
  useEffect(() => book.show(shownToken), [book, shownToken]);
  // What the schedule drawn shows of each draft's look, told to the draft (draft.ts): compared only once it is past
  // the draft's own write (rule 3), at the state version the screen holds.
  useEffect(() => {
    for (const [key, d] of book.all()) {
      if (d.thing) book.apply(key, d.token)((x) => list(x, stateNow(), (topic.timed ?? []).find((l) => l.id === x.thing)?.rev ?? null, (a, b) => a === b));
    }
  }, [topic, drafts, book]);
  // Under 1280 px the panel follows the list: what was just chosen is brought into view.
  const box = useRef<HTMLElement>(null);
  const shown = panel ? (panel.kind === 'timed' ? panel.id : panel.kind) : '';
  useEffect(() => {
    if (shown) box.current?.scrollIntoView({ block: 'nearest' });
  }, [shown]);
  // A look's draft without the look in the list: removed on another screen (gone), or saved and waiting for the list.
  const lone = panel?.kind === 'timed' && !t ? drafts.get(panel.id) ?? null : null;
  const loneSubject = lone && (lone.makes || see(lone).says === 'gone' || !lone.thing) ? ':new' : lone?.thing ?? ':new';
  return (
    <aside ref={box} className={styles.panel} aria-label="The timed look">
      {panel?.kind === 'locate' ? (
        <Locate topic={topic} setPanel={props.setPanel} />
      ) : panel?.kind === 'new' ? (
        <Subject kind="timed" id=":new">
          <TimedEditor t={null} {...props} draft={drafts.get(':new') ?? null} book={book} bookKey=":new" />
        </Subject>
      ) : t ? (
        <Subject kind="timed" id={t.id}>
          <TimedEditor t={t} {...props} draft={drafts.get(t.id) ?? null} book={book} bookKey={t.id} />
        </Subject>
      ) : lone && panel?.kind === 'timed' ? (
        <Subject kind="timed" id={loneSubject}>
          <TimedEditor t={null} {...props} draft={lone} book={book} bookKey={panel.id} />
        </Subject>
      ) : (
        <p className={cx(text.m, styles.panelIdle)}>
          {panel?.kind === 'timed' ? 'That timed look is gone: it was removed on another screen.' : `Choose a timed look on the day or in the list, or ${SCHEDULE.add.toLowerCase()}.`}
        </p>
      )}
    </aside>
  );
}
