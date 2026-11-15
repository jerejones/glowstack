// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The settings panel, on the right of the studio (d-travel): the look
// being tried on, or the chosen row's look. Its first line is the
// sentence ("Put Ember sweep on Everything"), each part a control; then
// the brightness strip; then every setting of the look, generated from
// its pattern's schema (kit/SettingsColumn), each opening its own editor
// in the panel where the phone opens a screen (app/SettingEditor). At its
// foot: what Put on is doing, the amber 0% line with its one-press raise,
// Discard, and Put on the house.
//
// At a desk an edit is tried on first (studio/useTryEdit.ts): nothing in
// this panel changes the house except Put on, the raise (whose words say
// what it sets) and nothing else. Discard and Escape drop what is waiting
// (all of it, as one try-on), which changes nothing on the house.
//
// Put on names the try-on's version as shown (decision 19, app/putting.ts),
// waits while a change is unanswered, and from the press until the answer
// the panel's sentence holds still.

import { abandonEverywhere } from '../kit/press.ts';
import { act } from '../api/client.ts';
import { vars } from '../styles/vars.ts';
import { ownColors } from './stack.ts';
import { Ribbon } from '../kit/Ribbon.tsx';
import { ROW_WORDS } from './rowWords.ts';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { restColors } from '../api/thumbs.ts';
import type { HouseLook, LifetimeSet, Site, TryOn } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { useEdits } from '../app/edits.ts';
import { useLights } from '../app/LightsGate.tsx';
import { raise, useLock } from '../app/lock.ts';
import { placeRows } from '../app/places.ts';
import { putOn, refusedText, usePutting } from '../app/putting.ts';
import { SettingEditor } from '../app/SettingEditor.tsx';
import { LookRibbon, useSprite } from '../app/Thumb.tsx';
import { alsoLine, conditionLine, conditionShort, darkLine, raiseList, raiseWords, TIMES, timeKey, timeWords, unlit } from '../app/tryon.ts';
import { placeLine } from '../app/placeLine.ts';
import { BrightnessStrip } from '../kit/BrightnessStrip.tsx';
import { SettingValue, type Phase } from '../kit/useSetting.ts';
import { Button } from '../kit/Button.tsx';
import { Reasoned, ShareReason } from '../kit/control.tsx';
import { ChoiceList } from '../kit/ChoiceList.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { Notice } from '../kit/Notes.tsx';
import { SettingsColumn, errorFor } from '../kit/SettingsColumn.tsx';
import { Token } from '../kit/Settings.tsx';
import { read, sections } from '../kit/settings.ts';
import { speedWords } from '../kit/units.ts';
import type { Reading } from '../kit/seeThrough.ts';
import { clock, WORDS as ROOT } from '../words.ts';
import { cardForm } from '../app/tonight.ts';
import { Conflict } from '../app/Conflict.tsx';
import { Link } from '../app/Link.tsx';
import { pathTo } from '../app/routes.ts';
import { enterHint, putOnReady, type Context } from './keys.ts';
import { studio, useStudio } from './state.ts';
import { changing, footOf } from './tryEdit.ts';
import { useValueThings } from '../kit/members.ts';
import { useSubjectPath } from '../kit/subject.ts';
import { afterFootRoom, holdFoot, sendsInView } from './sendsSeen.ts';
import { shownOf, useEditSender, useLines, useTryEdit, type Subject } from './useTryEdit.ts';
import { WORDS } from './words.ts';
import { PanelTravel } from './PanelTravel.tsx';
import { Sends } from './Sends.tsx';
import { typedTime } from './typedTime.ts';
import { TextField } from '../kit/TextField.tsx';
import type { StageAPI } from '../app/HouseStage.tsx';
import styles from './Panel.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { discardTryOn, dropBarLook } from './actions.ts';

export interface PanelProps {
  subject: Subject;
  site: Site;
  /** The try-on as the panel shows it (held still from the press of Put on), or null. */
  tryon: TryOn | null;
  /** The look on the house this one changes, for See-through's reading and what is under it. */
  onHouse: HouseLook | null;
  context: Omit<Context, 'holding'>;
  /** Put on's key was pressed while it could not be: nothing was put on (review 1, M1). */
  notDone: boolean;
  /** Let go of the chosen row. */
  onClose: () => void;
  /** Put on's button, so a pointer that starts a try-on can give it the keyboard. */
  putOnRef: Ref<HTMLButtonElement>;
  /** The house's overlay and what the picture can be asked, for the travel's handles (D6); null until drawn. */
  house: { el: HTMLElement | null; stage: StageAPI | null };
}

function Sub({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  return (
    <div className={styles.sub}>
      <div className={styles.subHead}>
        <IconButton icon="left" label={WORDS.backToSettings} onPress={onBack} buttonRef={back} />
        <h3 className={cx(text.h, styles.subTitle)}>{title}</h3>
      </div>
      <div className={styles.subBody}>{children}</div>
    </div>
  );
}

/**
 * Where it goes (S31): every place, zones with their places under them, narrowed by typing (the phone's search:
 * a name, an other name, a place inside it), in the panel's whole height.
 */
function PlaceChoice({ site, house, value, disabled, onChange }: { site: Site; house: Parameters<typeof placeRows>[1]; value: string; disabled: string | null; onChange: (id: string) => void }) {
  const [q, setQ] = useState('');
  const rows = placeRows(site, house, q).map((r) => ({
    id: r.id,
    name: r.name,
    says: WORDS.lights(r.lights),
    start: r.depth ? <span className={styles.indent} aria-hidden="true" /> : undefined,
  }));
  return (
    <div className={styles.placeChoice} data-place-choice>
      <TextField label={WORDS.findPlace} value={q} placeholder={WORDS.findPlace} icon="search" onChange={setQ} />
      {rows.length === 0 ? (
        <p className={cx(text.m, styles.line)}>{WORDS.noPlaceFits(q)}</p>
      ) : (
        <ChoiceList label={WORDS.chooseOn} rows={rows} value={value} changesLights disabled={disabled} onChange={onChange} />
      )}
    </div>
  );
}

/**
 * A length or an end time typed in the bar's forms (typedTime.ts): used with Enter or its button; what is wrong is said
 * once it is asked for. Enter and the button both go through the kit (FX2 review 1, M3): Enter is the field's own
 * reported action, the button its press, and each gives one offer drawn in the same render, the lifetime parsed and
 * the subject this instance has for its life (decision 31), so what is sent is what was shown, and a disabled or
 * inert field or button sends nothing.
 */
function TypedTime({ disabled, onPick }: { disabled: string | null; onPick: (lifetime: LifetimeSet) => void }) {
  const [typed, setTyped] = useState('');
  const [asked, setAsked] = useState(false);
  const subject = useSubjectPath();
  const got = typedTime(typed, new Date());
  const error = asked && got && 'error' in got ? got.error : null;
  const offer: TimeOffer = { lifetime: got && 'lifetime' in got ? got.lifetime : null, subject };
  const use = (o: unknown) => {
    const t = o as TimeOffer;
    setAsked(true);
    // The subject is the instance's for its life: an offer of another is never this one's to send.
    if (t.lifetime && t.subject === subject) onPick(t.lifetime);
  };
  return (
    <div className={styles.typedTime} data-typed-time>
      <TextField
        label={WORDS.typeATime}
        showLabel
        value={typed}
        placeholder={WORDS.typeATimeHint}
        error={error}
        disabled={disabled}
        onChange={(v) => {
          setTyped(v);
          setAsked(false);
        }}
        onEnter={use}
        enterOffer={offer}
      />
      <Button tone="gray" size="sm" changesLights disabled={disabled ?? (offer.lifetime ? null : WORDS.typeATimeFirst)} onPress={() => use(offer)}>
        {got && 'words' in got ? WORDS.useTime(got.words) : WORDS.useTime(null)}
      </Button>
    </div>
  );
}

/** What a typed time's Enter or button sends: the lifetime parsed (null: nothing to use) and the subject it is for. */
interface TimeOffer {
  lifetime: LifetimeSet | null;
  subject: string;
}

/** The common settings' section, by its title (kit/settings.ts sections). */
const EVERY_LOOK = 'Every look';

export function Panel({ subject, site, tryon, onHouse, context, notDone, onClose, putOnRef, house: houseAt }: PanelProps) {
  // Three parts, so a control's gesture reaches only the one sender (decision 27): the lines, the subject's
  // edit (its place and time), and the controls' path. One panel per subject (decision 31): the studio keys it by
  // its look, so its sender is this subject's alone.
  const lines = useLines();
  const edit = useTryEdit(lines.line);
  const set = useEditSender(lines.line);
  // What the brightness is, as the server names its writes: another hand's ends a completed step's showing (S50).
  const brightnessThings = useValueThings('brightness');
  const shown = shownOf(subject);
  const put = usePutting();
  const edits = useEdits();
  const lock = useLock();
  // A control waits, saying why, while a Put on is unanswered (the lock). A chosen row's controls are ready at once:
  // their first change makes its edit (decision 28).
  const controlsWait = lock;
  // The lock's one line (under the sentence), which the travel's group shares: its token says its reason elsewhere.
  const lockLine = useId();
  const house = useTopic('house');
  const server = useTopic('server');
  const st = useStudio();
  const lights = useLights();
  const look = subject.kind === 'item' ? subject.item : subject.look;
  const sprite = useSprite(look.look ? { look: look.look } : { pattern: look.pattern });
  // A look with no saved picture (a quick light) in its own color, as the stack draws it (SB29), never its pattern's.
  const ownLed = ownColors(look);
  const colors = ownLed ?? (sprite ? restColors(sprite, 8) : undefined);
  const pattern = site.patterns?.find((p) => p.id === look.pattern);
  const schema = [...(pattern?.settings ?? []), ...(site.common_settings ?? [])];
  const perMeter = look.pitch ? 1 / look.pitch : null;
  const isEdit = subject.kind === 'house' || Boolean(subject.item.edit);
  // When it takes itself off: a try-on's own; an edit's once its time was changed, else the look's on the house.
  const houseUntil = subject.kind === 'house' ? subject.look.until : (onHouse?.until ?? null);
  const life: LifetimeSet | null = subject.kind === 'item' && subject.item.lifetime ? subject.item.lifetime : isEdit && houseUntil ? { until: houseUntil } : null;
  // What waits to be put on: the try-on's looks, less one that is gone (tryEdit.ts); and what the foot shows: with
  // a first change unanswered and nothing yet to put on, Discard alone (footOf, review 5, S1).
  const waiting = changing(tryon?.looks).length > 0;
  const foot = footOf(tryon?.looks, edits.pending);
  const where = placeLine(look.place, { places: site.places });
  const underneath = (() => {
    const list = house?.looks ?? [];
    const at = onHouse ? list.findIndex((l) => l.id === onHouse.id) : -1;
    return at >= 0 ? (list[at + 1]?.name ?? null) : (list[0]?.name ?? null);
  })();
  // See-through's reading: the try-on's own, the engine's from its settings (TryOnLook.see_through, as the stack's
  // row reads it, stack.ts seenThrough); a row chosen and not changed, the look on the house's (review 1, M3).
  const own = subject.kind === 'item' ? subject.item.see_through : subject.look.see_through;
  const reading = (prefix: string): Reading => ({ leavesGaps: prefix === '' ? (own?.gaps ?? null) : null, replaceBelowFull: 'over' });
  // Travels has its own group (PanelTravel, D6): its tiles, its handles on the house and Save this travel; the list of
  // saved travels still opens from it, by its row.
  const secs = sections(look.name, pattern?.settings ?? [], site.common_settings ?? [], new Set(['brightness', 'mapping']));
  const ownSecs = secs.filter((x) => x.title !== EVERY_LOOK);
  const everySecs = secs.filter((x) => x.title === EVERY_LOOK);
  const rows = sections(look.name, pattern?.settings ?? [], site.common_settings ?? [], new Set(['brightness'])).flatMap((s) => s.rows);
  // The speed on the travel's label on the house, read and said as its setting is (FX1's one function; S15).
  const speedRow = rows.find((r) => r.kind === 'speed');
  const speedRead = speedRow && perMeter !== null ? read(speedRow, shown.values, schema, perMeter) : null;
  const speedSaid = speedRead?.kind === 'number' ? speedWords(speedRead.value) : null;
  const sub = st.sub;
  const close = () => studio.open(null);
  // A setting, the place or the time closed (Back, Escape, a choice, the address): the keyboard goes back to what
  // opened it, its row in the list or its part of the sentence, never to the page (review 1, S3).
  const panelRef = useRef<HTMLElement>(null);
  // Whether the settings go on below what is in view (S20), measured from the scroll and kept as it changes size.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  // The room the foot's list is held to while the control just used is near the window's bottom (SB6); null: its own,
  // again once Put on is gone.
  const [footRoom, setFootRoom] = useState<number | null>(null);
  const putOnShown = foot.putOn;
  useEffect(() => {
    if (!putOnShown) setFootRoom(null);
  }, [putOnShown]);
  // How a press of Put on lets the held foot go (sendsSeen.ts afterFootRoom), published at the commit.
  useEffect(() => {
    holdFoot(footRoom !== null ? () => setFootRoom(null) : null);
    return () => holdFoot(null);
  }, [footRoom]);
  const measureMore = () => {
    const el = scrollRef.current;
    if (el) setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 2);
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    measureMore();
    // The settings' window loses room at its bottom when Put on arrives (SB6): the control just used neither moves nor
    // is covered. Where the foot would cover it, the foot's list gives way instead (it scrolls inside itself, its
    // buttons whole), held to the room that leaves the control in view.
    let tall = el.clientHeight;
    const keepUsed = () => {
      const shrank = el.clientHeight < tall;
      tall = el.clientHeight;
      const used = document.activeElement;
      if (!shrank || !(used instanceof HTMLElement) || !el.contains(used)) return;
      const over = used.getBoundingClientRect().bottom + 6 - el.getBoundingClientRect().bottom;
      const more = el.parentElement?.querySelector<HTMLElement>('[data-foot-more]');
      if (over > 0 && more) setFootRoom(Math.max(0, Math.floor(more.getBoundingClientRect().height - over)));
    };
    const ro = new ResizeObserver(() => {
      keepUsed();
      measureMore();
    });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    const mo = new MutationObserver(measureMore);
    mo.observe(el, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
  // Travels brought to the top of the settings' window, its first control given the keyboard (SB8): from the row
  // under Brightness, and from the travel's label on the house (studio.ts toTravels).
  const toTravels = () => {
    const el = scrollRef.current;
    const t = el?.querySelector<HTMLElement>('[data-setting="mapping"]');
    if (!el || !t) return;
    el.scrollTop += t.getBoundingClientRect().top - el.getBoundingClientRect().top;
    t.querySelector<HTMLElement>('button:not(:disabled), [role="radio"]')?.focus({ preventScroll: true });
  };
  useEffect(() => studio.onTravels(toTravels));
  // The panel's Take off (M1): the look named at the press's down (its offer), the house's answer said here.
  const [offBusy, setOffBusy] = useState(false);
  const [offError, setOffError] = useState<string | null>(null);
  const takeOff = (look: string) => {
    setOffBusy(true);
    setOffError(null);
    // A press that removes a member of the stack ends every press at its source first (decision 31).
    abandonEverywhere();
    void act('look.take_off', { look }).outcome.then((out) => {
      setOffBusy(false);
      if (out.kind === 'done') onClose();
      else setOffError(out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : out.text) : WORDS.barUnconfirmed);
    });
  };
  const was = useRef(sub);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = sub;
    if (!before || sub) return;
    const p = panelRef.current;
    const at = before.kind === 'setting' ? p?.querySelector(`[data-setting="${CSS.escape(before.key)}"]`) : p?.querySelector(`[data-part="${before.kind}"]`)?.closest('button');
    const target = at?.matches('button, input, [tabindex]') ? at : at?.querySelector<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])');
    const now = document.activeElement;
    if (target instanceof HTMLElement && (!now || now === document.body || p?.contains(now))) target.focus();
  }, [sub]);

  // Put on: the warm button, or Try again; it waits for every change to settle.
  let main: { words: string; busy: boolean };
  if (put.kind === 'checking') main = { words: WORDS.checking, busy: true };
  else if (put.kind === 'putting') main = { words: WORDS.puttingOn, busy: true };
  else if (put.kind === 'notOn') main = { words: WORDS.tryAgain, busy: false };
  else main = { words: server?.practice ? WORDS.putOnPractice : WORDS.putOnHouse, busy: false };
  // Put on's one rule (keys.ts, putOnReady), as its key and its cap read it: not ready and not busy, it is disabled and says why.
  const ready = putOnReady(context);
  // A change on its way (no lock) is a moment's wait: Put on turns busy (its ring, inert, no line), so the foot keeps its
  // height and the settings above it do not move on a first change (S19; FX2 review 2: its reason line under Put on
  // grew the foot by two lines for the answer's time). A lock is not a moment's: disabled, its reason said.
  const changeOnItsWay = !main.busy && !ready && !lock && edits.pending;
  const wait = !main.busy && !ready && !changeOnItsWay ? lock : null;
  const press = () => {
    if (!tryon) return;
    if (put.kind === 'notOn') putOn(put.held, put.only, put.id);
    // Everything waiting goes (decision 30): seen first, whole (M2). With no list wholly in view, Put on's question shows
    // it; the foot's list given its room first (SB6: held back only while the control just used was near it).
    else afterFootRoom(() => (sendsInView() ? putOn(tryon, false) : studio.setAskSends(true)));
  };
  // The Enter cap: only where Enter presses this button (keys.ts), or with the keyboard on it.
  const focusedHere = st.where === 'button' && document.activeElement?.closest('[data-put-on]') !== null;
  const cap = ready && (enterHint(st.where, { ...context, holding: st.holding }) || focusedHere);
  const dark = tryon?.dark ?? [];
  const showDark = dark.length > 0 && (waiting || subject.kind !== 'house');
  const unlitHere = unlit(look.place.spans, site.strips);
  const cannot = conditionLine(unlitHere);
  // The lead's why, two lines at most (FX2b-room, item 5): the full line where it fits them, else the count, with the
  // full line as its tip and the light path a press away for a look on the house.
  const [whyShort, setWhyShort] = useState(false);
  const whyRef = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => setWhyShort(false), [cannot]);
  useLayoutEffect(() => {
    const p = whyRef.current;
    if (!p || whyShort) return;
    // The lines the full line and the way to Travels beside it take: more than two, and the line is its count form.
    const tops = new Set<number>();
    for (const r of p.querySelector('[data-why-words]')?.getClientRects() ?? []) tops.add(Math.round(r.bottom));
    const travels = p.querySelector('[data-travels-row]')?.getBoundingClientRect();
    if (travels && ![...tops].some((b) => Math.abs(b - travels.bottom) < travels.height)) tops.add(Math.round(travels.bottom));
    if (tops.size > 2) setWhyShort(true);
  });
  const form = onHouse ? cardForm(onHouse) : null;
  const amber = form?.kind === 'amber' ? form.text : null;
  const whyLink = onHouse ? (
    <Link to={pathTo('why-look', { look: onHouse.id })} className={cx(text.m, styles.why)}>
      {WORDS.why}
    </Link>
  ) : null;

  let body;
  if (sub?.kind === 'place') {
    const now = look.place.targets?.length === 1 && !(look.place.except?.length) ? (look.place.targets[0]?.id ?? '') : '';
    body = (
      <Sub title={WORDS.chooseOn} onBack={close}>
        <PlaceChoice
          site={site}
          house={house}
          value={now}
          disabled={controlsWait}
          onChange={(id) => {
            edit.change({ place: { targets: [id], except: [] } }, 'place');
            close();
          }}
        />
      </Sub>
    );
  } else if (sub?.kind === 'time') {
    // How long it stays: the three choices, and any length or end time typed in the bar's forms (S18, S30). For a look
    // that is on it is an edit like any other, tried on first (its edit's lifetime, put on with it).
    const pick = (lifetime: LifetimeSet | null) => {
      edit.change({ lifetime: (lifetime ?? {}) as { for?: string; until?: string } }, 'time');
      close();
    };
    body = (
      <Sub title={WORDS.forHowLong} onBack={close}>
        <ChoiceList
          label={WORDS.forHowLong}
          rows={TIMES.map((t) => ({ id: t.key, name: t.label }))}
          value={timeKey(life) ?? ''}
          changesLights
          disabled={controlsWait}
          onChange={(k) => pick(TIMES.find((x) => x.key === k)?.lifetime ?? null)}
        />
        <TypedTime disabled={controlsWait} onPick={pick} />
      </Sub>
    );
  } else if (sub?.kind === 'setting' && perMeter !== null) {
    const row = rows.find((r) => r.key === sub.key);
    body = row ? (
      <Sub title={sub.band !== null ? 'Color' : row.label} onBack={() => (sub.band !== null ? studio.open({ ...sub, band: null }) : close())}>
        <SettingEditor
          row={row}
          values={shown.values}
          schema={schema}
          perMeter={perMeter}
          palettes={site.palettes ?? []}
          travels={site.travels ?? []}
          reading={reading}
          band={sub.band}
          // A travel chosen from the list closes it, as a place or a time chosen does: the panel's Travels and the
          // chosen travel's handles on the house show at once (review 3, S1).
          set={row.key === 'mapping' ? (v, phase) => {
            set(v, phase);
            if (phase === true) close();
          } : set}
          disabled={controlsWait}
          onRecolor={(i) => studio.open({ kind: 'setting', key: row.key, band: i })}
        />
        {errorFor(lines.errors, row) && (
          <p className={cx(text.m, styles.error)} role="alert">
            {errorFor(lines.errors, row)}
          </p>
        )}
      </Sub>
    ) : null;
  }

  return (
    <section ref={panelRef} className={styles.panel} aria-label={WORDS.settingsOf(look.name)} data-panel="settings" data-subject={subject.kind === 'item' ? (subject.item.edit ?? subject.item.item) : subject.look.id}>
      {/* The sentence first, then the settings, in one scroll; the foot never scrolls (review 1, M4): Put on, and the
          amber line's consequence and raise beside it, stay in view in a panel of any height. */}
      {/* Close, at the top right of the panel's head whatever the length of the sentence, and there whether or not an
          edit waits (S19, S21): what waits stays waiting, and Discard is in the foot. */}
      {/* Close in a place of its own (FX2b, SB14): the settings scroll under its corner of the panel, which is drawn
          over them, so nothing is ever drawn under it. */}
      {isEdit && (
        <div className={styles.closeCorner}>
          <IconButton icon="x" label={WORDS.close} className={styles.closeBtn} onPress={onClose} />
        </div>
      )}
      <div ref={scrollRef} className={styles.scroll} onScroll={measureMore} data-panel-scroll>
        {/* What a decision needs, first in the panel's window (FX2b review 1, M4): the look's why (its row leaves it to
            this panel, choice (c)) and the way to its Travels, above the sentence, in the opening view at every size,
            the sentence's wrapped height under them. */}
        {!body && (cannot || perMeter !== null) && (
          <div className={styles.lead} data-panel-lead>
              {/* The look's why, the one its row leaves to this panel while it is open (FX2b, choice (c)), and the way to its
                  Travels on its line (FX2b-room, (i)): two lines at most, the why in its count form where the full line and
                  Travels would take more, with the full line as its tip and "Why?" to the light path. */}
              {cannot ? (
                <p ref={whyRef} className={cx(text.m, styles.line, styles.cannot)} data-panel-why data-short={whyShort || undefined}>
                  <span data-why-words {...(whyShort ? { title: cannot } : {})}>
                    {whyShort ? conditionShort(unlitHere) : cannot}
                  </span>
                  {whyShort && onHouse && (
                    <>
                      {' '}
                      <Link to={pathTo('why-look', { look: onHouse.id })} className={cx(text.m, styles.why)} aria-label={`${WORDS.why} ${cannot}`}>
                        {WORDS.why}
                      </Link>
                    </>
                  )}
                  {perMeter !== null && (
                    <>
                      {' '}
                      <span className={styles.travelsInline} data-travels-row title={WORDS.toTravels}>
                        <Button tone="quiet" size="sm" icon="travel-sweep" trail="right" label={WORDS.toTravels} onPress={toTravels}>
                          {WORDS.travelsShort}
                        </Button>
                      </span>
                    </>
                  )}
                </p>
              ) : (
                // Where it is aimed, a press away (FX2b, SB8): its Travels comes into view and takes the keyboard; the look's
                // own settings stay first below the sentence (S20).
                perMeter !== null && (
                  <div className={styles.toTravels} data-travels-row>
                    <Button tone="quiet" size="sm" icon="travel-sweep" trail="right" onPress={toTravels}>
                      {WORDS.toTravels}
                    </Button>
                  </div>
                )
              )}
          </div>
        )}
        {/* The lock's reason, under the sentence, for its place and time tokens (K2b, item 8: they say it elsewhere). */}
        <Reasoned reason={controlsWait} block lineId={lockLine}>
          {() => (
        <div className={styles.sentence} data-sentence>
          <span className={cx(text.m, styles.word)}>{isEdit ? 'Change' : WORDS.sPut}</span>
          <span className={cx(styles.lookToken)} data-part="look" data-look={look.look}>
            {ownLed ? <Ribbon colors={ownLed} width={22} height={22} /> : <LookRibbon of={look.look ? { look: look.look } : { pattern: look.pattern }} width={22} height={22} />}
            <span className={styles.lookWords}>{look.name}</span>
          </span>
          <span className={cx(text.m, styles.word)}>{WORDS.sOn}</span>
          <Token changesLights disabled={controlsWait} reasonElsewhere onPress={() => studio.open({ kind: 'place' })}>
            <span data-part="place">{where}</span>
          </Token>
          {/* How long it stays, for a look that is on too (S18): the edit's time once one is chosen, else the house's. */}
          <span className={cx(text.m, styles.word)}>{WORDS.sFor}</span>
          <Token changesLights disabled={controlsWait} reasonElsewhere onPress={() => studio.open({ kind: 'time' })}>
            <span data-part="time">{timeWords(life, clock)}</span>
          </Token>

        </div>
          )}
        </Reasoned>
        {(lines.errors.place || lines.errors.time) && (
          <p className={cx(text.m, styles.error)} role="alert">
            {lines.errors.place ?? lines.errors.time}
          </p>
        )}

        {/* What the raise sets and what else is on those dimmers: the long part of the amber line, first in the scroll
            (review 1, M4); the consequence and the raise stay beside Put on, in the foot. */}
        {showDark && (raiseList(dark).length > 0 || alsoLine(dark, tryon?.also)) && (
          <div className={styles.darkMore} data-dark-more>
            {raiseList(dark).length > 0 && (
              <>
                <p className={cx(text.m, styles.darkMoreHead)}>{WORDS.raiseSets}</p>
                <ul className={cx(text.m, styles.darkList)}>
                  {raiseList(dark).map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </>
            )}
            {alsoLine(dark, tryon?.also) && <p className={cx(text.m, styles.darkAlso)}>{alsoLine(dark, tryon?.also)}</p>}
          </div>
        )}
        {body ?? (
          <>
            {/* Someone else changed it after this screen did: Keep theirs or Put mine back (D3c). */}
            {onHouse && (
              <div className={styles.amber}>
                <Conflict />
              </div>
            )}
            {/* A look on the house that shows nothing: Tonight's amber line, and the light path a press away (E9, D3b). */}
            {amber && onHouse && (
              <div className={styles.amber} data-amber>
                <Notice tone="warn" icon="dimmer">
                  {ROOT.notShowing(amber)} {whyLink}
                </Notice>
              </div>
            )}
            <div className={styles.group} data-brightness-group>
              <SettingValue server={Math.round(shown.brightness * 100)} send={(v: number, phase: Phase) => set({ brightness: v / 100 }, phase)} inert={controlsWait !== null} things={brightnessThings}>
                {(h) => {
                      // The panel's Brightness is the look's only brightness control at a desk (FX2b-room: the chosen row draws
                      // no strip of its own), so it draws its own held value.
                      const v = h.value;
                      // A value waiting is marked here as in its row (FX2b, SB24; rowWords.ts): the house's, then the one waiting.
                      const was = subject.kind === 'item' && subject.item.edit && onHouse ? Math.round(onHouse.brightness * 100) : null;
                      const aside =
                        was !== null && was !== Math.round(v) ? (
                          // On the heading's one line, never wrapping it (S19: the strip under it never moves when an edit begins).
                          <span className={cx(text.m, styles.waitWords)} data-brightness-waiting title={`${ROW_WORDS.waiting(`${Math.round(v)}%`)} · ${ROW_WORDS.onHouse(`${was}%`)}`}>
                            <span className={cx(styles.waitCool)}>{WORDS.waitingWord}</span> · {ROW_WORDS.onHouse(`${was}%`)}
                          </span>
                        ) : undefined;
                      return <BrightnessStrip heading={WORDS.brightness} label={WORDS.brightnessOf(look.name)} value={v} colors={colors} changesLights disabled={controlsWait} setting={h} aside={aside} />;
                }}
              </SettingValue>
              {lines.errors.brightness && (
                <p className={cx(text.m, styles.error)} role="alert">
                  {lines.errors.brightness}
                </p>
              )}
            </div>
            {/* The look's own settings first, under the brightness, then its Travels, then what every look has (S20):
                what makes this look this look is in the first view. */}
            {perMeter === null ? (
              <p className={cx(text.m, styles.line)}>{WORDS.noPitch}</p>
            ) : (
              <div className={styles.settings} data-own-settings>
              <SettingsColumn
                sections={ownSecs}
                values={shown.values}
                errors={lines.errors}
                schema={schema}
                perMeter={perMeter}
                palettes={site.palettes ?? []}
                travels={site.travels ?? []}
                reading={reading}
                underneath={underneath}
                changesLights
                disabled={controlsWait}
                onSet={set}
                onOpen={(row) => studio.open({ kind: 'setting', key: row.key, band: null })}
              />
              </div>
            )}
            {/* The lock disables the travel's group too: it is described by the lock's line (K2b, item 8, after D6). */}
            <ShareReason id={controlsWait ? lockLine : undefined}>
            <PanelTravel
              site={site}
              lookName={look.name}
              speed={speedSaid}
              values={shown.values}
              effective={subject.kind === 'item' ? (subject.item.travel ?? '') : subject.look.travel}
              tried={subject.kind === 'item'}
              show={pattern?.show === true}
              set={set}
              version={tryon?.version ?? ''}
              refused={lines.errors.mapping}
              disabled={controlsWait}
              house={houseAt}
              covers={(subject.kind === 'item' ? subject.item.place : subject.look.place)?.spans ?? null}
              onChoose={() => studio.open({ kind: 'setting', key: 'mapping', band: null })}
            />
            </ShareReason>
            {perMeter === null ? null : (
              <div className={cx(styles.settings, styles.quiet)} data-every-settings>
              <SettingsColumn
                sections={everySecs}
                values={shown.values}
                errors={lines.errors}
                schema={schema}
                perMeter={perMeter}
                palettes={site.palettes ?? []}
                travels={site.travels ?? []}
                reading={reading}
                underneath={underneath}
                changesLights
                disabled={controlsWait}
                onSet={set}
                onOpen={(row) => studio.open({ kind: 'setting', key: row.key, band: null })}
              />
              </div>
            )}
            {/* Take this look off the house (FX2b, SB2, SB26, SB20; review 1, M1): a gray action apart from Put on, named
                for the look it was pressed on, which acts at once and says so; it sends the take-off alone, never what is
                tried on. */}
            {onHouse && (
              <div className={cx(styles.group, styles.takeOff)} data-take-off>
                <Button tone="gray" size="sm" changesLights busy={offBusy} error={offError} offer={onHouse.id} onPress={(pressed) => typeof pressed === 'string' && pressed && takeOff(pressed)}>
                  {WORDS.takeOffLook(onHouse.name)}
                </Button>
                <p className={cx(text.m, styles.line, styles.takeOffSays)}>{WORDS.takeOffNow}</p>
              </div>
            )}
          </>
        )}
      </div>

      {/* More below: the settings scroll, and the foot's edge says so (S20). */}
      <div className={styles.foot} data-more={more || undefined}>
        {foot.triedFirst ? (
          // A look that is on, nothing changed yet: its one note, and no room held under it (FX2b, SB6). The first change
          // brings Put on, and the settings above give up room at the bottom of their window: nothing above moves, and
          // the control just used is kept in view (keepUsed below).
          // As tall as the buttons that take its place, so the first change takes no more of the settings than the foot's
          // list can give back; the control just used is never left under it (review 1: the full run met the strip at the
          // settings' last line covered).
          <p className={cx(text.m, styles.line, styles.triedFirst)}>{WORDS.triedFirst}</p>
        ) : !foot.putOn ? (
          <div className={styles.buttons}>
            <span className={styles.discard}>
              <Button tone="quiet" size="md" reasonElsewhere onPress={discardTryOn}>
                {WORDS.discard}
              </Button>
            </span>
          </div>
        ) : (
          <>
            {/* Everything above the buttons: what Put on is doing, the 0% line, what it sends. It takes what it needs, up
                to part of the panel, and scrolls inside itself only past that, so the buttons and the settings above
                both keep their room at every width and text size (S13). */}
            <div className={styles.footMore} data-foot-more data-given={footRoom === 0 || undefined} style={vars(footRoom !== null ? { '--foot-room': `${footRoom}px` } : {})}>
            {put.kind === 'checking' && (
              <Notice tone="bad" live>
                <strong>{WORDS.couldNotConfirm(put.name)}</strong> {WORDS.checkingKept}
              </Notice>
            )}
            {put.kind === 'notOn' && (
              <Notice tone="bad" live>
                <strong>{WORDS.didNotGoOn(put.name)}</strong> {WORDS.tryAgainWhy}
              </Notice>
            )}
            {put.kind === 'refused' && (
              <Notice tone="bad" live>
                {refusedText(put, tryon)}
              </Notice>
            )}
            {put.kind === 'restarted' && (
              <Notice tone="bad" live>
                {WORDS.restartedPending}
              </Notice>
            )}
            {/* The amber line, from P3a: why it won't show and the one-press raise, beside Put on whatever the settings
                scroll to (review 1, M4); what the raise sets in full is first in the scroll (data-dark-more). */}
            {showDark && (
              <div className={styles.dark} data-dark>
                <p className={cx(text.m, styles.darkWords)}>
                  <Icon name="dimmer" size={18} className={styles.darkIcon} />
                  <span>{darkLine(dark)}</span>
                </p>
                <Button
                  tone="warn"
                  size="sm"
                  block
                  busy={edits.busy('raise')}
                  error={edits.error('raise')}
                  changesLights
                  disabled={edits.busy('raise') ? null : lock}
                  {...(raiseList(dark).length > 0 ? { label: `${raiseWords(dark)}: ${raiseList(dark).join(', ')}` } : {})}
                  onPress={() => raise(dark)}
                >
                  {raiseWords(dark)}
                </Button>
              </div>
            )}
            {notDone && (
              <p className={cx(text.m, styles.line)} role="status" data-not-done>
                {WORDS.notPutOn}
              </p>
            )}
            {/* The command bar's look, left behind when the bar closed without taking it away (a lost none, a reload):
                its own remove, beside Discard of everything (WP10 review 2, S1). */}
            {subject.kind === 'item' && subject.item.bar && (
              <div data-bar-leftover>
                <Button tone="quiet" size="sm" block disabled={lock ?? (main.busy ? WORDS.waitForIt : null)} onPress={dropBarLook}>
                  {WORDS.removeBarLook(subject.item.name)}
                </Button>
              </div>
            )}
            {/* Everything Put on sends, by name and place, beside it (S5, S7): from the try-on shown, the version Put on
                names. Where the panel is too short for all of it, Put on asks first with it whole (sendsSeen.ts, M2). */}
            {/* "Try another look with it" on the list's own line (S20: the foot gives the settings their room): Looks opens
                beside the panel, and a look clicked there is added (Studio's onTry). */}
            <Sends
              tryon={tryon}
              site={site}
              add={
                st.adding ? null : (
                  <Button tone="quiet" size="sm" icon="plus" label={WORDS.tryAnother} onPress={() => studio.setAdding(true)}>
                    {WORDS.addALook}
                  </Button>
                )
              }
            />
            </div>
            <div className={styles.buttons}>
              <span className={styles.discard}>
                <Button tone="quiet" size="md" disabled={main.busy ? WORDS.waitForIt : null} reasonElsewhere onPress={discardTryOn}>
                  {WORDS.discard}
                </Button>
              </span>
              <span className={styles.main} data-put-on>
                <Button tone="primary" size="md" icon={main.busy || cap ? undefined : 'arrowup'} busy={main.busy || changeOnItsWay} label={changeOnItsWay ? `${main.words}: ${WORDS.waitForChange}` : undefined} block changesLights disabled={wait} buttonRef={putOnRef} onPress={press}>
                  <span className={styles.putWords}>
                    {main.words}
                    {cap && (
                      <kbd className={cx(text.m, styles.cap)} data-cap="enter">
                        {WORDS.enter}
                      </kbd>
                    )}
                  </span>
                </Button>
              </span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
