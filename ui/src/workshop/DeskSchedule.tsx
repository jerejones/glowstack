// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Schedule at a desk (slice W7; d-schedule): looks that go on and come off
// by themselves, drawn as one day, noon to noon, so a night is never cut
// in two. Across is the time, marked every two hours; down is where on the
// house, Everything and then each zone in the stack's order; each timed
// look is a bar in its look's own light. Sunset is a dashed line with a
// flag, now a solid one on today's page only. The last row is what the
// home-automation system did that day, from the record of what happened
// (schedule.ts, marksOf), never from what was planned: past only, its
// changes less than a minute apart one mark. Under the day, every timed
// look with its times, its days, what it is doing and its switch; at the
// right the one chosen, in the panel (TimedPanel.tsx).
//
// The page has no warm button: nothing on it puts light on the house when
// it is pressed. A timed look starts by itself at its time, through the
// same command path a person's press takes (WP14). Saving, switching and
// removing change the schedule only; what a run put on stays until the end
// it started with. "Off" at a time is a look ending, never a power-off.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { act } from '../api/client.ts';
import { nightOf } from '../api/adapt.ts';
import { apiURL, pageAPIBase } from '../api/base.ts';
import type { HouseLook, LibraryLook, ScheduleNight, ScheduleTopic, TimedLook } from '../api/model.ts';
import { useTopic, useWorkshopTopic } from '../api/useTopic.ts';
import { useLights } from '../app/LightsGate.tsx';
import { Shape } from '../app/Shape.tsx';
import { useSprite } from '../app/Thumb.tsx';
import { useSite } from '../app/useSite.ts';
import { restColors } from '../api/thumbs.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { lookGradient, Ribbon } from '../kit/Ribbon.tsx';
import { Subject, useSubjectOf } from '../kit/subject.ts';
import { Switch } from '../kit/Switch.tsx';
import { useNow } from '../app/useNow.ts';
import {
  addDays, AUTOMATION, axisOf, barsOf, daysOf, headOf, layFlags, listOrder, marksOf, nameSpot, pinnedNow, pinOf, placeOn, rowsOf, SCHEDULE, statusOf, timeOf, timesOf, zoneNote, zoneOf, type Bar, type FlagOut, type Zone,
} from './schedule.ts';
import { TimedPanel, type Panel } from './TimedPanel.tsx';
import { answerSave, newDraft, useSaveAnswer } from './answerSave.ts';
import { SideList } from './SideList.tsx';
import styles from './DeskSchedule.module.css';
import desk from './Desk.module.css';
import { PageHeader } from './PageHeader.tsx';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';

/** A row of the flags' line, px, at the design's text size; and the room a flag keeps under it. */
const PITCH = 32;
const PITCH_GAP = 4;

/** The width of a character of the m style's semibold, for laying names out before they are drawn. */
const CHAR = 7.6;

/** The page's night: today's from the topic, another fetched (GET schedule/night) and fetched again when the topic moves. */
function useNight(topic: ScheduleTopic | undefined, date: string | null): { night: ScheduleNight | null; failed: string | null } {
  const [got, setGot] = useState<{ date: string; night: ScheduleNight | null; failed: string | null } | null>(null);
  const today = topic?.night.date;
  const ask = date && date !== today ? date : null;
  // Asked again when the schedule moves (a run, a change, a reload): the topic object is new then.
  useEffect(() => {
    if (!ask) return;
    let live = true;
    fetch(apiURL(pageAPIBase(document), `schedule/night?date=${ask}`))
      .then(async (res) => (res.ok ? { night: nightOf(await res.json()), failed: null } : { night: null, failed: `Glowstack couldn’t read that day (${res.status}).` }))
      .catch(() => ({ night: null, failed: 'Glowstack couldn’t be reached for that day.' }))
      .then((r) => live && setGot({ date: ask, ...r }));
    return () => {
      live = false;
    };
  }, [ask, topic]);
  if (!topic) return { night: null, failed: null };
  if (!ask) return { night: topic.night, failed: null };
  return got?.date === ask ? { night: got.night, failed: got.failed } : { night: null, failed: null };
}

/** A timed look's bar: in its look's own light, an outline when switched off, an amber outline when missed. */
function BarView({ bar, t, library, chosen, onChoose, spot, full, z, night }: { bar: Bar; t: TimedLook; library: readonly LibraryLook[]; chosen: boolean; onChoose: () => void; spot: 'inside' | 'after' | 'none'; full: boolean; z: Zone; night: ScheduleNight }) {
  const saved = library.find((l) => l.id === t.look);
  const sprite = useSprite(saved ? { url: saved.thumb } : t.look ? { look: t.look } : null);
  const colors = sprite ? restColors(sprite, 6) : null;
  const run = night.runs?.find((r) => r.timed === t.id);
  const span = run?.start && run.end ? `${timeOf(Date.parse(run.start), z)} to ${timeOf(Date.parse(run.end), z)}` : timesOf(t);
  const name = t.look_name;
  return (
    <AriaButton
      className={cx(styles.bar, bar.kind === 'off' && styles.barOff, bar.kind === 'missed' && styles.barMissed, chosen && styles.barChosen, bar.cutStart && styles.cutStart, bar.cutEnd && styles.cutEnd)}
      style={vars({ '--from': bar.from, '--to': bar.to, '--lane': bar.lane, '--look': bar.kind === 'lit' && colors ? lookGradient(colors) : 'none' })}
      aria-label={`${name} on ${t.place_name}, ${span}${bar.kind === 'off' ? ', switched off' : bar.kind === 'missed' ? ', missed' : ''}`}
      aria-pressed={chosen}
      data-bar={t.id}
      onPress={onChoose}
    >
      {spot !== 'none' && (
        <span className={cx(text.m, styles.plate, spot === 'after' && styles.after)}>
          {name}
          {full && t.place !== bar.row && <span className={styles.placeOf}> · {t.place_name}</span>}
        </span>
      )}
    </AriaButton>
  );
}

/** One row of the list: the look's picture, its name on its place, times, days, what it is doing, and its switch. */
function ListRow({ t, status, chosen, onChoose, library, visit }: { t: TimedLook; status: ReturnType<typeof statusOf>; chosen: boolean; onChoose: () => void; library: readonly LibraryLook[]; visit: string }) {
  const { id } = useSubjectOf(['timed'], 'ListRow');
  const lights = useLights();
  // Its switch's answer, kept by the look (answerSave.ts).
  const answer = useSaveAnswer(`timed-switch:${id}`, [visit]);
  const busy = answer.busy !== null;
  const error = answer.words;
  const saved = library.find((l) => l.id === t.look);
  const sprite = useSprite(saved ? { url: saved.thumb } : null);
  const nameId = `timed-${id}`;
  const flip = (on: boolean) => {
    answerSave(`timed-switch:${id}`, on ? 'timed.on' : 'timed.off', act('schedule.switch', { timed: id, on, expect: t.rev }), visit);
  };
  return (
    <li className={cx(styles.item, chosen && styles.itemChosen)} data-timed={t.id}>
      <AriaButton className={cx(styles.itemMain)} aria-pressed={chosen} onPress={onChoose}>
        <Ribbon colors={sprite ? restColors(sprite, 6) : [[255, 217, 168]]} width={40} height={22} off={!t.on || sprite === undefined} />
        <span id={nameId} className={cx(text.m, styles.itemName)}>
          <b>{t.look_name}</b> on {t.place_name}
        </span>
        <span className={cx(text.m, styles.itemTimes)}>{timesOf(t)}</span>
        <span className={cx(text.m, styles.itemDays)}>{daysOf(t.days)}</span>
        <span className={cx(text.m, styles.itemStatus, status.warn && styles.warn)} data-status {...(status.at ? { 'data-at': status.at } : {})}>
          {status.warn && <Icon name="alert" size={18} />}
          {status.words}
        </span>
      </AriaButton>
      <span className={styles.itemSwitch}>
        <Switch label={`${t.look_name} on ${t.place_name}`} labelledBy={nameId} on={t.on} onChange={flip} busy={busy} disabled={lights.live ? null : lights.reason} />
      </span>
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

/** One flag of the day's line: where its line is (0 to 1), how far its start sits left of its line, and what it shows. */
interface FlagItem {
  key: string;
  at: number;
  lead: number;
  fixed?: boolean;
  className: string;
  data: Record<string, string>;
  children: ReactNode;
}

/**
 * The day's line of flags (WP18b): each drawn, then measured, then laid out by layFlags so that none is drawn over
 * another and none leaves the page, at every width and every time of day: to the right of its line, else to its
 * left, else on a row of its own below. The line grows by a row for each row used.
 */
function Flags({ items, page }: { items: readonly FlagItem[]; page: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [lay, setLay] = useState<{ flags: readonly FlagOut[]; pitch: number; widths: readonly (readonly [string, number])[] }>({ flags: [], pitch: PITCH, widths: [] });
  // A flag whose size changes (the text made larger or smaller on a page already drawn, a font arriving) is laid out
  // again: a layout kept from the old sizes draws the Now flag over the offer (FX5c, WR40).
  const [, setSized] = useState(0);
  const keys = items.map((f) => f.key).join(' ');
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSized((n) => n + 1));
    for (const f of el.querySelectorAll('[data-flag]')) ro.observe(f);
    return () => ro.disconnect();
  }, [keys]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const drawn = [...el.querySelectorAll<HTMLElement>('[data-flag]')];
    const widths = new Map(drawn.map((f) => [f.dataset.flag ?? '', f.offsetWidth]));
    // A row is as tall as its tallest flag needs, never less than the design's: larger text keeps each row's flags
    // inside the flags' line, never over the day's first row.
    const pitch = Math.max(PITCH, ...drawn.map((f) => f.offsetHeight + PITCH_GAP));
    const flags = layFlags(items.map((f) => ({ key: f.key, x: f.at * page, width: widths.get(f.key) ?? 0, lead: f.lead, ...(f.fixed ? { fixed: true } : {}) })), page);
    // widths: the sizes this layout was made from, said on the line (data-laid) so a reader can tell it is current.
    const next = { flags, pitch, widths: [...widths] };
    setLay((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  });
  const rows = Math.max(1, ...lay.flags.map((l) => l.row + 1));
  return (
    <div ref={box} className={styles.flags} style={vars({ '--rows': rows, '--pitch': `${lay.pitch}px` })} data-flag-rows={rows} data-laid={JSON.stringify(lay.widths)}>
      {items.map((f) => {
        const l = lay.flags.find((x) => x.key === f.key);
        return (
          <span key={f.key} className={cx(text.m, styles.flag, f.className, l?.side === 'left' && styles.flagLeft)}
            style={vars({ '--at': l?.at !== undefined && page > 0 ? l.at / page : f.at, '--lead': `${l?.at !== undefined ? 0 : f.lead}px`, '--row': l?.row ?? 0 })} data-flag={f.key} {...f.data}>
            {f.children}
          </span>
        );
      })}
    </div>
  );
}

/** The seam's fixed now (schedule.ts, Pin): set in the page by the end-to-end tests and the sweep before it loads. */
const PIN = pinOf((globalThis as { __glowstackNow?: unknown }).__glowstackNow);

/** A page's date as an address names it ("2026-11-10"), or null. */
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default function DeskSchedule({ title, date: asked = null }: { title: string; date?: string | null }) {
  // The schedule as last sent: while a new link asks for it again (the first message of a new socket lists only the
  // topics it was sent), the page and what is typed in it stay, its controls held by the link's gate, rather than the
  // page drawn again from nothing (FX5c review 1, M4 and N1: what was typed, and what a save says, are kept).
  const liveTopic = useWorkshopTopic('schedule');
  const [kept, setKept] = useState(liveTopic);
  useEffect(() => {
    if (liveTopic) setKept(liveTopic);
  }, [liveTopic]);
  const topic = liveTopic ?? kept;
  const site = useSite();
  const house = useTopic('house');
  const library = useTopic('looks')?.looks ?? [];
  const live = useNow();
  // The page shown: the day the address asks for (?date=), else the one that holds now.
  const [date, setDate] = useState<string | null>(asked && DATE.test(asked) ? asked : null);
  const [panel, setPanel] = useState<Panel | null>(null);
  // This visit of the page: what a press with no draft said is said only on it (answerSave.ts; review 2, S1).
  const [visit] = useState(newDraft);
  // A timed look just saved (FX5c, WR21): its row in the list, once the topic has it, is brought into view (it is
  // the chosen one: the panel shows it).
  const [landOn, setLandOn] = useState<string | null>(null);
  const listBox = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!landOn) return;
    const row = listBox.current?.querySelector<HTMLElement>(`[data-timed="${CSS.escape(landOn)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    setLandOn(null);
  });
  const { night, failed: nightFailed } = useNight(topic, date);
  const track = useRef<HTMLDivElement>(null);
  // The held header's height (S2), for what else holds under it (the panel at a wide desk): --head-h on the page.
  const head = useRef<HTMLDivElement>(null);
  const drawn = !!topic && !!site;
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return;
    const ro = new ResizeObserver(() => el.parentElement?.style.setProperty('--head-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, [drawn]);
  const [width, setWidth] = useState(800);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 800));
    ro.observe(el);
    return () => ro.disconnect();
  });
  const z = zoneOf(topic?.time_zone);
  const timed = topic?.timed ?? [];
  const bars = useMemo(() => (site && night ? barsOf(site, night, timed, 24 / Math.max(width, 1)) : []), [site, night, timed, width]);

  if (!topic || !site) return <Shape kind="workshop" site={!site} />;
  const today = topic.night.date;
  const page = date ?? today;
  // Now: the server's clock, or the test seam's fixed moment on the night shown (WP18b).
  const pinned = PIN && night ? pinnedNow(PIN, night) : null;
  const now = pinned ?? live;
  const isToday = !!night && now >= Date.parse(night.from) && now < Date.parse(night.to);
  const looks: readonly HouseLook[] = house?.looks ?? [];
  const from = night ? Date.parse(night.from) : 0;
  const to = night ? Date.parse(night.to) : 1;
  const ticks = night ? axisOf(from, to, z) : [];
  // Every two hours where they fit (a label is about 48 px), every four where they do not.
  const hourStep = ticks.length > 0 && width / ticks.length < 48 ? 2 : 1;
  const rows = rowsOf(site);
  const marks = night ? marksOf(night.automation ?? [], z) : [];
  const recordFrom = topic.record_from ? Date.parse(topic.record_from) : null;
  const beforeRecord = !!night && recordFrom !== null && Date.parse(night.to) < recordFrom;
  const sunset = night?.sunset ? Date.parse(night.sunset) : null;
  const nowAt = isToday && night ? placeOn(now, from, to) : null;
  const chosenId = panel?.kind === 'timed' ? panel.id : null;
  const choose = (id: string) => setPanel(chosenId === id ? null : { kind: 'timed', id });
  const lanes = (row: string) => Math.max(1, ...bars.filter((b) => b.row === row).map((b) => b.lane + 1));
  const ordered = night ? listOrder(timed, night, z) : timed;
  const statusFor = (t: TimedLook) => statusOf(t, night?.runs?.find((r) => r.timed === t.id), looks, night ?? topic.night, now, z, !!topic.location);
  const missedOnPage = bars.some((b) => b.kind === 'missed');
  const offOnPage = bars.some((b) => b.kind === 'off');

  return (
    <div className={cx(desk.frame)}>
      <SideList current="schedule" />
      <div className={styles.page} data-schedule={night ? 'drawn' : 'loading'}>
        {/* The Workshop's one header (FX3c, WS52; FX3a's PageHeader): the name, no eyebrow, its line under it; whose
            clock its times are, the days and Add beside it. */}
        <div ref={head} className={styles.top} data-schedule-head>
          <div className={styles.headBox}>
            <PageHeader title={title} says={SCHEDULE.says} />
            <span className={cx(text.m, styles.zone)} data-zone-note>
              {zoneNote(topic.time_zone, topic.time_zone_from)}
            </span>
          </div>
          <nav className={styles.days} aria-label="Days">
            <IconButton icon="left" label="The day before" onPress={() => setDate(addDays(page, -1))} />
            <span className={cx(text.h, styles.head)} aria-live="polite" data-page={page}>
              {headOf(page)}
            </span>
            <IconButton icon="right" label="The day after" onPress={() => setDate(addDays(page, 1))} />
            {!isToday && (
              <Button tone="quiet" size="sm" onPress={() => setDate(null)}>
                {SCHEDULE.today}
              </Button>
            )}
          </nav>
          <Button tone="gray" size="sm" icon="plus" opens="editor" onPress={() => setPanel({ kind: 'new' })}>
            {SCHEDULE.add}
          </Button>
        </div>
        <div className={styles.body}>
          <div className={styles.main}>
            <section className={styles.chart} aria-label={`The day: ${headOf(page)}`}>
              <div className={styles.grid}>
                <span className={styles.corner} />
                <div className={styles.hours} aria-hidden="true">
                  {ticks.filter((_, i) => i % hourStep === 0).map((t, i) => (
                    <span key={i} className={cx(text.m, styles.hour)} style={vars({ '--at': t.at })}>
                      {t.label}
                    </span>
                  ))}
                </div>
                <span className={styles.corner} />
                <Flags
                  page={width}
                  items={[
                    ...(sunset !== null && night
                      ? [{ key: 'sunset', at: placeOn(sunset, from, to), lead: 12, className: styles.sunsetFlag!, data: { 'data-sunset': '' }, children: <><Icon name="sun" size={18} />Sunset {timeOf(sunset, z)}</> }]
                      : []),
                    ...(!topic.location
                      ? [{ key: 'offer', at: 0, lead: 0, fixed: true, className: styles.noLocation!, data: { 'data-no-location': '' }, children: <>{SCHEDULE.noLocation}<Button tone="quiet" size="sm" opens="editor" onPress={() => setPanel({ kind: 'locate' })}>Set where the house is</Button></> }]
                      : []),
                    ...(nowAt !== null && nowAt >= 0 && nowAt <= 1
                      ? [{ key: 'now', at: nowAt, lead: 0, className: styles.nowFlag!, data: { 'data-now': '' }, children: <>Now {timeOf(now, z)}</> }]
                      : []),
                  ]}
                />
                {rows.map((r) => {
                  const inRow = bars.filter((b) => b.row === r.place);
                  return (
                    <div key={r.place} className={styles.rowWrap} data-day-row={r.place}>
                      <span className={cx(text.m, styles.rowName, inRow.length === 0 && styles.thin)}>
                        <b>{r.name}</b>
                        {r.places !== null && inRow.length > 0 && <span className={styles.rowSub}>{r.places} places</span>}
                      </span>
                      <div ref={r === rows[0] ? track : undefined} className={cx(styles.track, inRow.length === 0 && styles.thin)} style={vars({ '--lanes': lanes(r.place) })}>
                        {inRow.map((b) => {
                          const t = timed.find((x) => x.id === b.timed);
                          if (!t || !night) return null;
                          const words = t.look_name.length * CHAR;
                          const where = nameSpot(b, inRow, words, width, t.place !== b.row ? words + 16 + t.place_name.length * CHAR : words);
                          return (
                            <BarView key={`${b.timed}:${b.from}`} bar={b} t={t} library={library} chosen={chosenId === t.id} onChoose={() => choose(t.id)}
                              spot={where.spot} full={where.full} z={z} night={night} />
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                <div className={styles.rowWrap} data-day-row="automation">
                  <span className={cx(text.m, styles.rowName)}>
                    <b>{AUTOMATION}</b>
                    <span className={styles.rowSub}>What it did</span>
                  </span>
                  <div className={cx(styles.track, styles.marks)} data-marks={marks.length}>
                    {beforeRecord ? (
                      <span className={cx(text.m, styles.markNone)}>{SCHEDULE.noRecord}</span>
                    ) : marks.length === 0 ? (
                      <span className={cx(text.m, styles.markNone)}>{SCHEDULE.nothingFrom}</span>
                    ) : (
                      marks.map((m, i) => (
                        <span key={m.at} className={cx(text.m, styles.mark)} style={vars({ '--at': placeOn(m.at, from, to), '--line': i % 2 })} title={m.detail} data-mark>
                          <span className={styles.dot} aria-hidden="true" />
                          {m.words}
                        </span>
                      ))
                    )}
                  </div>
                </div>
                {sunset !== null && night && <span className={styles.sunsetLine} style={vars({ '--at': placeOn(sunset, from, to) })} aria-hidden="true" />}
                {nowAt !== null && nowAt >= 0 && nowAt <= 1 && <span className={styles.nowLine} style={vars({ '--at': nowAt })} aria-hidden="true" />}
              </div>
              {nightFailed && <p className={cx(text.m, styles.error)}>{nightFailed}</p>}
              <ul className={cx(text.m, styles.key)} aria-label="Key">
                <li><span className={styles.keyLit} aria-hidden="true" />A timed look, in its own light</li>
                {offOnPage && <li><span className={styles.keyOff} aria-hidden="true" />Switched off</li>}
                {missedOnPage && <li><span className={styles.keyMissed} aria-hidden="true" />Missed</li>}
                {sunset !== null && <li><span className={styles.keySunset} aria-hidden="true" />Sunset</li>}
                <li><span className={styles.keyMark} aria-hidden="true" />What {AUTOMATION} changed in one minute</li>
              </ul>
            </section>
            <section className={styles.list} aria-labelledby="every-timed-look">
              <h2 id="every-timed-look" className={cx(text.cap, styles.listHead)}>
                {SCHEDULE.list(timed.length)}
              </h2>
              {timed.length === 0 ? (
                <div className={styles.empty}>
                  <p className={cx(text.b)}>{SCHEDULE.empty}</p>
                  <Button tone="gray" size="sm" icon="plus" opens="editor" onPress={() => setPanel({ kind: 'new' })}>
                    {SCHEDULE.add}
                  </Button>
                </div>
              ) : (
                <ul ref={listBox} className={styles.items}>
                  {ordered.map((t) => (
                    <Subject key={t.id} kind="timed" id={t.id}>
                      <ListRow t={t} status={statusFor(t)} chosen={chosenId === t.id} onChoose={() => choose(t.id)} library={library} visit={visit} />
                    </Subject>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <TimedPanel
            panel={panel}
            setPanel={setPanel}
            topic={topic}
            site={site}
            library={library}
            night={night}
            now={now}
            house={looks}
            showDay={(d) => setDate(d === today ? null : d)}
            onSaved={setLandOn}
            visit={visit}
          />
        </div>
      </div>
    </div>
  );
}

