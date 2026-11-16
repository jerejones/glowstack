// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The editor's panel, on the right (d-show): the chosen cue's settings
// (where, starts at, lasts, fades, see-through; a show inside the show has
// Open), the chosen act's, or, with nothing chosen, the show's own (its
// name, what it does at its end, its speed, Save). Its foot is the one warm
// button, "Put the show on the house" (Foot).
//
// Every field changes the draft, never the house: a typed time is set by
// Enter (one completed show.cue.change), a choice at once. The words of
// See-through are the list's ("Mixes with it", "Off"), never "On" as
// d-show draws (M2 review 2, note 4).

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode, type RefObject } from 'react';
import type { ShowView, ShowViewAct, ShowViewCue, Site } from '../api/types.gen.ts';
import { Button } from '../kit/Button.tsx';
import { Choice } from '../kit/Choice.tsx';
import { TextField } from '../kit/TextField.tsx';
import { choose, ROWS, type Reading, type Row } from '../kit/seeThrough.ts';
import { SettingsColumn } from '../kit/SettingsColumn.tsx';
import { sections } from '../kit/settings.ts';
import { useSetting, type Phase } from '../kit/useSetting.ts';
import { BrightnessStrip } from '../kit/BrightnessStrip.tsx';
import type { Sender } from '../api/sender.ts';
import { SettingEditor } from '../app/SettingEditor.tsx';
import { CUE_OWN, cueGaps, cueSeeThrough } from './cue.ts';
import { cx } from '../styles/cx.ts';
import text from '../styles/type.module.css';
import { baseOf, editsSettled, useActPresses, useCueBrightnessSender, useCuePresses, useCueSettingsSender, useRootPresses, useShowPresses } from './send.ts';
import { joinNames, type PutOnGate, type PutOnWhy } from './closure.ts';
import { footOf, ON_HOUSE_WORDS } from './onhouse.ts';
import { NAME_WORDS, type NameSays } from './name.ts';
import { useTopic } from '../api/useTopic.ts';
import type { Outcome } from '../api/commands.ts';
import type { SendMeta } from '../kit/setting.ts';
import { clockText, parseClock } from './timeline.ts';
import { leave, type Leave } from './typed.ts';
import { useCommitted } from '../kit/committed.ts';
import { SHOW_WORDS as W } from './words.ts';
import styles from './Panels.module.css';

/**
 * What a typed field asks of the editor (review 1, M1): Ctrl S finds the focused one by its element and commits it, then
 * saves only once it holds (true), or saves nothing (false: the field says why).
 */
export const typedCommits = new WeakMap<Element, () => Promise<boolean>>();

// The typed field last left toward Save, or toward nothing (a press's down on Save takes the keyboard out of the field
// before the press is made): Save is not held for the edit leaving it sends, and the press applies it, waits for it,
// then saves (FX4b, TB5). One for the page; cleared by the press, or when that field goes.
let leftForSave: { el: Element; commit: () => Promise<boolean> } | null = null;
const leftListeners = new Set<() => void>();
function noteLeftForSave(next: typeof leftForSave): void {
  if (next === leftForSave) return;
  leftForSave = next;
  for (const fn of leftListeners) fn();
}
function useLeftForSave(): (() => Promise<boolean>) | null {
  return useSyncExternalStore(
    (fn) => {
      leftListeners.add(fn);
      return () => leftListeners.delete(fn);
    },
    () => leftForSave?.commit ?? null,
  );
}

/** A typed field's state, seen and heard (review 1, M1): typing, its value applied and on its way, or refused. */
type FieldState = 'idle' | 'typing' | 'waiting' | 'refused';

/**
 * TypedField: a typed field of the panels (FX4, T3; show/typed.ts; review 1, M1). Leaving it by any means applies a
 * value that reads (Enter keeps the keyboard in it; Tab, Shift Tab, a click elsewhere, choosing another cue, the panel
 * going), Escape puts back the subject's value. A text that does not read, or a value check refuses (an end before its
 * start), is said at the field and not sent. Its state is shown and spoken under it: typing ("not applied yet"), its
 * value on its way ("Applying…") until the subject has it, refused (the server's words; the same value may be sent
 * again). Applied when the panel goes, it goes to the panel's own subject (decision 31). Every value applied is a
 * command like any other, so Save's gate counts it (send.ts).
 */
function TypedField<T>({ label, showLabel = false, value, format, parse, apply, check, disabled, decimal = false, badWords }: {
  label: string;
  showLabel?: boolean;
  value: T;
  format: (v: T) => string;
  parse: (text: string) => T | null;
  apply: (v: T) => Promise<Outcome>;
  /** Why a value that reads cannot be applied (an end before its start, as it will be), or null. */
  check?: ((v: T) => string | null) | undefined;
  disabled: string | null;
  decimal?: boolean;
  badWords: string;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const [state, setState] = useState<FieldState>('idle');
  const [said, setSaid] = useState<string | null>(null);
  // Who waits for this field to settle (Ctrl S), each for the edit it committed (the text sent): told true once the
  // subject has that edit's value, false when it cannot be applied.
  const waiters = useRef<{ text: string | null; done: (ok: boolean) => void }[]>([]);
  const settle = (ok: boolean, text?: string | null) => {
    const w = waiters.current;
    waiters.current = text === undefined ? [] : w.filter((x) => x.text !== text);
    for (const x of w) if (text === undefined || x.text === text) x.done(ok);
  };
  // The subject's value arriving (or changing elsewhere). What was sent has arrived: its text goes, unless the person
  // has typed since, which stays, as typing (review 2, R2-M2: text typed while an earlier edit was arriving is kept).
  useEffect(() => {
    const was = sent.current;
    const committed = shown();
    const now = committed.typed;
    sent.current = null;
    // A refusal of what was typed here and never sent (an end before its start) stands when the value arrives: the
    // echo of this screen's own change to another field (Lasts moving the cue's end) is not a change to this one, and
    // the person was told nothing went (WP21, WP20's read 3). Typing, leaving again and Escape withdraw it, as before.
    if (committed.state === 'refused' && was === null) {
      settle(true, was);
      return;
    }
    setSaid(null);
    setState('idle');
    if (now === null || now === was) setTyped(null);
    settle(true, was);
    // Only on a value arriving: what is typed is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  // What the committed render holds: read by the keyboard's leaving (focusout), Ctrl S and the panel going.
  const shown = useCommitted({ typed, value, parse, apply, check, state });
  // The text applied last and still on its way: leaving again sends it once only. Cleared by a refusal, so the same
  // value may be sent again (review 1, M1). Written by the handlers here, never in a render.
  const sent = useRef<string | null>(null);
  const left = useCallback(
    (how: Leave): 'none' | 'sent' | 'bad' => {
      const now = shown();
      const l = leave(now.typed, now.value, now.parse, how);
      const why = l.apply !== null && now.check ? now.check(l.apply) : null;
      if (how !== 'unmount') {
        setTyped(l.typed);
        setSaid(why ?? (l.bad ? badWords : null));
        if (l.typed === null) setState('idle');
      }
      if (why !== null) {
        if (how !== 'unmount') setState('refused');
        return 'bad';
      }
      if (l.bad) return 'bad';
      if (l.apply === null) return 'none';
      if (now.typed === sent.current) return 'sent';
      sent.current = now.typed;
      if (how !== 'unmount') setState('waiting');
      void now.apply(l.apply).then((o) => {
        if (o.kind === 'done') return; // what was applied shows, marked, until the subject has it (the effect above)
        sent.current = null;
        setState('refused');
        setSaid(o.kind === 'refused' ? (o.fix ? `${o.text} ${o.fix}` : o.text) : W.notConfirmed);
        settle(false);
      });
      return 'sent';
    },
    [shown, badWords],
  );
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // The keyboard leaving the field, by any means (Tab, Shift Tab, a click elsewhere, another cue chosen).
    const away = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
      // Toward Save, or toward nothing (a pointer's down on Save): noted for Save's press, before the value is sent.
      const to = e.relatedTarget instanceof Element ? e.relatedTarget : null;
      const commit = typedCommits.get(el);
      if (commit && (!to || to.closest('[data-save]'))) noteLeftForSave({ el, commit });
      left('away');
    };
    el.addEventListener('focusout', away);
    // Ctrl S with the keyboard here: apply what is typed and wait for the subject to have it, or say why not.
    typedCommits.set(el, () => {
      const r = left('enter');
      if (r === 'none') return Promise.resolve(shown().state !== 'refused');
      if (r === 'bad') return Promise.resolve(false);
      const text = sent.current;
      return new Promise<boolean>((done) => waiters.current.push({ text, done }));
    });
    return () => {
      el.removeEventListener('focusout', away);
      typedCommits.delete(el);
      if (leftForSave?.el === el) noteLeftForSave(null);
    };
  }, [left, shown]);
  // The panel going: what was typed and reads goes to the subject it was typed for.
  useEffect(
    () => () => {
      left('unmount');
    },
    [left],
  );
  useEffect(
    () => () => {
      settle(false);
    },
    [],
  );
  const shownState: FieldState = state === 'idle' && typed !== null ? 'typing' : state === 'refused' && typed === null ? 'idle' : state;
  const sayId = useId();
  // A field's own message is in view when the field is (FX4b, TB7; review 1, M1): said, the body scrolls to show the
  // field and its whole message, never past the field's own top, and again while it is said whenever the body's room
  // changes (the foot growing as Save comes, a larger text).
  useLayoutEffect(() => {
    if (!said) return undefined;
    const line = box.current?.closest<HTMLElement>('[data-line]') ?? box.current;
    if (!line) return undefined;
    const show = () => line.scrollIntoView({ block: 'nearest' });
    show();
    let body: HTMLElement | null = line.parentElement;
    while (body && !/(auto|scroll)/.test(getComputedStyle(body).overflowY)) body = body.parentElement;
    if (!body) return undefined;
    const ro = new ResizeObserver(show);
    ro.observe(body);
    // The keyboard moved on to another field in the body (Tab): the browser scrolls that field to the body's middle when
    // it was out of view, which can carry this line past the body's top. The line is shown again, and then the field
    // with the keyboard, which keeps its place where the body has room for only one (FX11 landing run, FX4b TB7).
    const inBody = body;
    const moved = (e: FocusEvent) => {
      const to = e.target instanceof HTMLElement ? e.target : null;
      if (!to || line.contains(to)) return;
      const both = () => {
        show();
        to.scrollIntoView({ block: 'nearest' });
      };
      both();
      requestAnimationFrame(both);
    };
    inBody.addEventListener('focusin', moved);
    return () => {
      ro.disconnect();
      inBody.removeEventListener('focusin', moved);
    };
  }, [said]);
  const says = shownState === 'typing' ? W.typingNotApplied : shownState === 'waiting' ? W.applying : null;
  return (
    <span
      ref={box}
      className={styles.typed}
      data-typed-field
      data-state={shownState}
      data-typed={shownState === 'waiting' || undefined}
      data-typing={typed !== null || undefined}
      aria-describedby={says ? sayId : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          left('enter');
        } else if (e.key === 'Escape' && typed !== null) {
          // Escape undoes one thing, the innermost first: the typing, and nothing else this press.
          e.preventDefault();
          e.stopPropagation();
          left('escape');
        }
      }}
    >
      <TextField label={label} showLabel={showLabel} value={typed ?? format(value)} onChange={(t) => { setTyped(t); setSaid(null); if (state === 'refused') setState('idle'); }} decimal={decimal} disabled={disabled} error={said} />
      {/* What the field holds, seen and heard: typing not applied yet, or its value on its way. */}
      <span id={sayId} className={cx(text.m, styles.fieldSays)} role="status" data-field-says={shownState}>
        {says ?? ''}
      </span>
    </span>
  );
}

/** readName reads a typed name: its words, or null when there are none. */
const readName = (t: string): string | null => (t.trim() ? t.trim() : null);

/** TimeField: a TypedField of a time, read as the editor's clock (timeline.ts, parseClock). */
function TimeField({ label, value, disabled, onSet, check }: { label: string; value: number; disabled: string | null; onSet: (t: number) => Promise<Outcome>; check?: (t: number) => string | null }) {
  return <TypedField label={label} value={value} format={(v) => clockText(v, true)} parse={parseClock} apply={onSet} check={check} disabled={disabled} decimal badWords={W.badTime} />;
}

function Line({ name, children, id }: { name: string; children: ReactNode; id?: string }) {
  return (
    <div className={styles.line} data-line={name}>
      <span className={cx(text.m, styles.name)} id={id}>
        {name}
      </span>
      <span className={styles.value}>{children}</span>
    </div>
  );
}

/** The places a cue can be on: the show's whole place, each zone, then the site's other places. */
function placeOptions(site: Site): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [{ id: '', name: W.wholeShow }];
  for (const z of site.zones ?? []) out.push({ id: z.place, name: z.name });
  for (const p of site.places ?? []) if (!p.everything && !out.some((o) => o.id === p.id)) out.push({ id: p.id, name: p.name });
  return out;
}

/** perMeterOf is the lights per meter of a cue's place: its strips' lights over their length, the whole house for none. */
function perMeterOf(site: Site, place: string): number {
  const strips = site.strips ?? [];
  const ids = place === '' ? null : (site.places?.find((p) => p.id === place)?.strips ?? site.zones?.find((z) => z.place === place)?.strips ?? null);
  const of = ids ? ids.map((i) => strips[i]).filter((x): x is NonNullable<typeof x> => !!x) : strips;
  const meters = of.reduce((n, x) => n + x.length, 0);
  const lights = of.reduce((n, x) => n + x.lights, 0);
  return meters > 0 && lights > 0 ? lights / meters : 30;
}

/**
 * CueSettings: the cue's pattern's own settings, the same settings column as any look's (kit/SettingsColumn,
 * generated from the pattern's schema), each sent as show.cue.change of this cue's settings through its own sender,
 * the end of a gesture only (one change is one step of the draft's undo). Keyed by its cue with the panel
 * (decision 31). A setting that opens its own editor (a palette, a color) opens it here, in the panel.
 */
function CueSettings({ draft, cue, site, pattern, reason }: { draft: ShowView; cue: ShowViewCue; site: Site; pattern: NonNullable<Site['patterns']>[number]; reason: string | null }) {
  // Its own sender, for the cue of its subject (decision 31): made once, left when it goes.
  const s = useCueSettingsSender(baseOf(draft));
  const [open, setOpen] = useState<{ key: string; band: number | null } | null>(null);
  const secs = sections(cue.name, pattern.settings ?? [], [], CUE_OWN);
  const rows = secs.flatMap((x) => x.rows);
  const schema = pattern.settings ?? [];
  const perMeter = perMeterOf(site, cue.place);
  const values = cue.settings ?? {};
  // A step is drawn by the control and not sent; the end is one change; an abandonment retires what waits.
  // A stepped value's adjustment (the column hands it on, decision 36) goes with its command as the group (R2-M4).
  const set = (v: Record<string, unknown>, phase: Phase, meta?: SendMeta) => {
    if (phase === false) return;
    s.set(v, phase, meta);
  };
  const reading = (prefix: string): Reading => ({ leavesGaps: prefix === '' ? cueGaps(pattern, values) : null, replaceBelowFull: 'over' });
  const row = open ? rows.find((r) => r.key === open.key) : undefined;
  if (row && open) {
    return (
      <div className={styles.block}>
        <Button tone="quiet" size="sm" icon="left" onPress={() => (open.band !== null ? setOpen({ ...open, band: null }) : setOpen(null))}>
          {W.backToSettings}
        </Button>
        <SettingEditor row={row} values={values} schema={schema} perMeter={perMeter} palettes={site.palettes ?? []} travels={site.travels ?? []} reading={reading} band={open.band} set={set} disabled={reason} onRecolor={(i) => setOpen({ key: row.key, band: i })} />
      </div>
    );
  }
  return (
    <div className={styles.cueSettings} data-cue-settings>
      <SettingsColumn sections={secs} values={values} schema={schema} perMeter={perMeter} palettes={site.palettes ?? []} travels={site.travels ?? []} reading={reading} disabled={reason} onSet={set} onOpen={(r) => setOpen({ key: r.key, band: null })} />
    </div>
  );
}

/**
 * CueBrightness: the cue's own brightness (WP20b), a look's cue and a show's cue alike, 0 to 100%: the strip's steps
 * are drawn and not sent, its end is one show.cue.change through the cue's own sender, one step of the one undo list.
 * Keyed by its cue with the panel (decision 31).
 */
function CueBrightness({ draft, cue, reason }: { draft: ShowView; cue: ShowViewCue; reason: string | null }) {
  const s = useCueBrightnessSender(baseOf(draft));
  const shown = Math.round((cue.brightness ?? 1) * 100);
  const setting = useSetting<number>(shown, {
    things: [], // the show's draft is this session's own (decision 32): no other hand writes it (review 2, B1)
    release: true,
    inert: reason !== null,
    // A stepped value carries its adjustment, so a held key's steps are one step of the show's undo (N1).
    send: (v, phase: Phase, meta) => s.set({ brightness: Math.round(v) / 100 }, phase, meta),
  });
  return (
    <div className={cx(styles.block, styles.brightBlock)} data-cue-brightness>
      <BrightnessStrip label={W.cueBrightness(cue.name)} heading={W.brightness} value={setting.value} disabled={reason} setting={setting} />
    </div>
  );
}

export interface CuePanelProps {
  draft: ShowView;
  cue: ShowViewCue;
  site: Site;
  reason: string | null;
  /** The act the cue starts in, for its eyebrow. */
  act: string | null;
  onOpen: (cue: ShowViewCue) => void;
  onRemoved: () => void;
  /** Back to the show's own panel (FX4, T24). */
  onBack: () => void;
  /** How much of the show this cue places plays, when not all of it (FX4, T17), or null. */
  plays?: string | null;
}

/** The chosen cue's settings. */
export function CuePanel({ draft, cue, site, reason, act, onOpen, onRemoved, onBack, plays = null }: CuePanelProps) {
  const whereId = useId();
  const seeId = useId();
  const cp = useCuePresses(baseOf(draft));
  const change = (c: Parameters<typeof cp.change>[0]): Promise<Outcome> => cp.change(c);
  // The start as it will be (review 1, M1): a start applied and still on its way is what an end is checked against and
  // worked out from, so an end typed meanwhile is never computed from the old start.
  const startWillBe = useRef<number | null>(null);
  useEffect(() => {
    if (startWillBe.current !== null && Math.abs(cue.at - startWillBe.current) < 0.05) startWillBe.current = null;
  }, [cue.at]);
  const startNow = () => startWillBe.current ?? cue.at;
  const setStart = (t: number) => {
    startWillBe.current = t;
    return change({ at: t }).then((o) => {
      if (o.kind !== 'done') startWillBe.current = null;
      return o;
    });
  };
  // The pattern the cue plays (a show inside the show has no settings of its own here: it is opened instead).
  const pattern = cue.is_show ? undefined : site.patterns?.find((p) => p.id === cue.pattern);
  // See-through's reading: the list's rule with the pattern's own gaps and the cue's strength, zero included (review 1, S3).
  const row = cueSeeThrough(cue, pattern);
  const order = (draft.cues ?? []).map((c) => c.key);
  const at = order.indexOf(cue.key);
  // A layer up (nearer the top: under the cue two above, or on top) or down (under the cue below it).
  const upBefore = at + 1 >= order.length ? null : (order[at + 2] ?? '');
  const downBefore = at <= 0 ? null : (order[at - 1] as string);
  return (
    <>
      <div className={styles.head}>
        <div className={styles.eyebrowLine}>
          <p className={cx(text.cap, styles.eyebrow)} title={act ? W.cueIn(act) : W.cue}>{act ? W.cueIn(act) : W.cue}</p>
          <span className={styles.backNarrow}>
            <Button tone="quiet" size="sm" icon="left" onPress={onBack}>
              {W.backToShow}
            </Button>
          </span>
        </div>
        {/* The title, and the way back to the show's panel at its end, on the title's own line (FX4b review 1, M1). */}
        <div className={styles.titleLine}>
          <h2 className={cx(text.d2, styles.title)} data-panel-title>
            {cue.name}
            {cue.is_show && <span className={cx(text.m, styles.aShow)}> {W.aShow}</span>}
          </h2>
          <span className={cx(styles.back, styles.backWide)}>
            <Button tone="quiet" size="sm" icon="left" onPress={onBack}>
              {W.backToShow}
            </Button>
          </span>
        </div>
      </div>
      <div className={styles.scroll}>
        <Line name={W.where} id={whereId}>
          <select className={cx(text.m, styles.select)} aria-labelledby={whereId} value={cue.place} disabled={reason !== null} onChange={(e) => void change({ place: e.currentTarget.value })}>
            {placeOptions(site).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Line>
        <Line name={W.startsAt}>
          <TimeField label={W.startsAt} value={cue.at} disabled={reason} onSet={setStart} />
        </Line>
        <Line name={W.lasts}>
          <TimeField label={W.lasts} value={cue.for > 0 ? cue.for : Math.max(cue.end - cue.at, 0)} disabled={reason} check={(t) => (t > 0 ? null : W.lastsNothing)} onSet={(t) => change({ for: t })} />
        </Line>
        {plays && (
          <p className={cx(text.m, styles.plays)} data-plays>
            {plays}
          </p>
        )}
        {/* Its end, set directly: changing it changes the length (FX4, T25); one change, one step. */}
        <Line name={W.endsAt}>
          <TimeField
            label={W.endsAt}
            value={cue.end}
            disabled={reason}
            check={(t) => (t > startNow() ? null : W.endBeforeStart(clockText(startNow(), true)))}
            onSet={(t) => change({ for: Math.round((t - startNow()) * 10) / 10 })}
          />
        </Line>
        <Line name={W.fades}>
          <span className={styles.pair}>
            <TimeField label={`${W.fades}, ${W.fadeIn}`} value={cue.fade_in} disabled={reason} onSet={(t) => change({ fade_in: t })} />
            <TimeField label={`${W.fades}, ${W.fadeOut}`} value={cue.fade_out} disabled={reason} onSet={(t) => change({ fade_out: t })} />
          </span>
        </Line>
        <Line name={W.seeThrough} id={seeId}>
          <select
            className={cx(text.m, styles.select)}
            aria-labelledby={seeId}
            value={row}
            disabled={reason !== null}
            data-see-through
            onChange={(e) => {
              const w = choose(row, cue.opacity ?? 1, e.currentTarget.value as Row);
              void change({ blend: w.blend, opacity: w.opacity });
            }}
          >
            {ROWS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Line>
        <CueBrightness draft={draft} cue={cue} reason={reason} />
        {pattern && <CueSettings draft={draft} cue={cue} site={site} pattern={pattern} reason={reason} />}
        <div className={styles.layers} role="group" aria-label={W.layers}>
          <Button tone="gray" size="sm" icon="up" disabled={reason ?? (upBefore === null ? W.onTop : null)} reasonElsewhere onPress={() => upBefore !== null && void cp.move(upBefore)}>
            {W.layerUp}
          </Button>
          <Button tone="gray" size="sm" icon="down" disabled={reason ?? (downBefore === null ? W.atBottom : null)} reasonElsewhere onPress={() => downBefore !== null && void cp.move(downBefore)}>
            {W.layerDown}
          </Button>
        </div>
        <div className={styles.actions}>
          {cue.is_show && (
            <Button tone="gray" size="md" icon="right" onPress={() => onOpen(cue)}>
              {W.openShow(cue.name)}
            </Button>
          )}
          <Button tone="quiet" size="md" icon="x" disabled={reason} onPress={() => void cp.remove().then((o) => o.kind === 'done' && onRemoved())}>
            {W.takeOut}
          </Button>
        </div>
      </div>
    </>
  );
}

/** The chosen act's settings: its name, its start and length, and Take the act out. */
export function ActPanel({ draft, act, reason, onRemoved, onBack }: { draft: ShowView; act: ShowViewAct; reason: string | null; onRemoved: () => void; onBack: () => void }) {
  const ap = useActPresses(baseOf(draft));
  return (
    <>
      <div className={styles.head}>
        <div className={styles.eyebrowLine}>
          <p className={cx(text.cap, styles.eyebrow)}>{W.actTitle}</p>
          <span className={styles.backNarrow}>
            <Button tone="quiet" size="sm" icon="left" onPress={onBack}>
              {W.backToShow}
            </Button>
          </span>
        </div>
        {/* The title, and the way back to the show's panel at its end, on the title's own line (FX4b review 1, M1). */}
        <div className={styles.titleLine}>
          <h2 className={cx(text.d2, styles.title)} data-panel-title>
            {act.name}
          </h2>
          <span className={cx(styles.back, styles.backWide)}>
            <Button tone="quiet" size="sm" icon="left" onPress={onBack}>
              {W.backToShow}
            </Button>
          </span>
        </div>
      </div>
      <div className={styles.scroll}>
        <Line name={W.actName}>
          <span className={styles.nameField}>
            <TypedField label={W.actName} value={act.name} format={(v) => v} parse={readName} apply={(v) => ap.change({ name: v })} disabled={reason} badWords={W.nameBlank} />
          </span>
        </Line>
        <Line name={W.startsAt}>
          <TimeField label={W.startsAt} value={act.at} disabled={reason} onSet={(t) => ap.change({ at: t })} />
        </Line>
        <Line name={W.lasts}>
          <TimeField label={W.lasts} value={Math.max(act.end - act.at, 0)} disabled={reason} check={(t) => (t > 0 ? null : W.lastsNothing)} onSet={(t) => ap.change({ for: t })} />
        </Line>
        <div className={styles.actions}>
          <Button tone="quiet" size="md" icon="x" disabled={reason} onPress={() => void ap.remove().then((o) => o.kind === 'done' && onRemoved())}>
            {W.takeActOut}
          </Button>
        </div>
      </div>
    </>
  );
}

type End = 'loop' | 'hold' | 'stop';

/** What Save does from the show's panel (the editor knows the opened show's closure): its words, and its press. */
export interface SaveProps {
  /** "Saves Harvest and Ember", or null when nothing of the closure is changed. */
  words: string | null;
  /** Why Save and Save as wait for this screen's own last change (review 2, M1), or for a root that is gone (S4), or null. */
  held: string | null;
  /** The reason is said elsewhere (the foot says a gone root's). */
  heldElsewhere?: boolean;
  /** Save (no name), or Save as a new show (a name): refused `wait` when, at the press, it must still wait. */
  run: (name?: string) => Promise<Outcome>;
}

/** The show's own settings, with nothing chosen: its name, what it does at its end, its speed, Save, and throwing its changes away. */
export function ShowPanel({ draft, reason, save, discard, savedName = null, lengthSays, nameSaid }: { draft: ShowView; reason: string | null; save: SaveProps; discard: () => Promise<Outcome>; savedName?: string | null; /** How long the show is and what decides it (FX4b, TB12; cue.ts, lengthLine). */ lengthSays: string; /** What the Name field says (FX4b, TB20, TB15; name.ts). */ nameSaid: NameSays }) {
  const [asNew, setAsNew] = useState('');
  const [asking, setAsking] = useState(false);
  // Save as a new show pressed with no name: said under it, until a name is typed.
  const [nameless, setNameless] = useState(false);
  useEffect(() => {
    if (asNew.trim()) setNameless(false);
  }, [asNew]);
  const [busy, setBusy] = useState(false);
  const end: End = draft.loop ? 'loop' : draft.hold ? 'hold' : 'stop';
  // A press that found, at its release, an edit still on its way: said under the button pressed, until it settles.
  const [waited, setWaited] = useState<{ on: 'save' | 'new'; text: string } | null>(null);
  useEffect(() => {
    if (!save.held) setWaited(null);
  }, [save.held]);
  // A save as a new show refused for its own reason (a name taken): said at the name, which may be sent again (M1).
  const [newRefused, setNewRefused] = useState<string | null>(null);
  const press = (n?: string): Promise<boolean> => {
    setBusy(true);
    setNewRefused(null);
    return save.run(n).then((o) => {
      setBusy(false);
      if (o.kind === 'done') {
        setAsNew('');
        setAsking(false);
      }
      setWaited(o.kind === 'refused' && o.code === 'wait' ? { on: n ? 'new' : 'save', text: o.text } : null);
      if (n && o.kind !== 'done' && !(o.kind === 'refused' && o.code === 'wait')) setNewRefused(o.kind === 'refused' ? (o.fix ? `${o.text} ${o.fix}` : o.text) : W.notConfirmed);
      return o.kind === 'done';
    });
  };
  // The save-as name is a typed field like the others (review 1, M1): Ctrl S in it presses Save as a new show with it.
  const asNewBox = useRef<HTMLSpanElement>(null);
  const pressNew = useCommitted({ asNew, press, setNameless });
  useEffect(() => {
    const el = asNewBox.current;
    if (!el) return;
    typedCommits.set(el, () => {
      const now = pressNew();
      if (!now.asNew.trim()) {
        now.setNameless(true);
        return Promise.resolve(false);
      }
      // Pressed here, so Ctrl S saves nothing else after it.
      return now.press(now.asNew.trim()).then(() => false);
    });
    return () => {
      typedCommits.delete(el);
    };
  });
  const asNewState = busy && asNew.trim() ? 'waiting' : newRefused ? 'refused' : asNew.trim() ? 'typing' : 'idle';
  const saveOff = reason ?? save.held;
  const fresh = draft.source === 'new';
  const status = fresh && !draft.draft ? W.newShow : draft.gone ? W.gone(draft.name) : draft.moved ? W.changedElsewhere : draft.unsaved ? W.notSaved : W.saved;
  const sp = useShowPresses(baseOf(draft));
  return (
    <>
      <div className={styles.head}>
        <p className={styles.eyebrowLine}>
          <span className={cx(text.cap, styles.eyebrow)}>{W.showTitle}</span>
          <span className={cx(text.m, styles.status)} data-saved={!draft.unsaved || undefined}>
            {status}
          </span>
        </p>
        <h2 className={cx(text.d2, styles.title)} data-panel-title>
          {draft.name}
        </h2>
      </div>
      <div className={styles.scroll}>
        {/* A saved show whose copy here differs from its save (an undo stepped it back, FX4 T2): what it is, and what
            Throw away returns it to. In the body, so the head stays short and the foot keeps its room (review 1, M4). */}
        {savedName && draft.draft && draft.unsaved && (
          <p className={cx(text.m, styles.status, styles.savedAs)} data-saved-as>
            {W.savedAs(savedName)}
          </p>
        )}
        {/* A line like a cue's: its label left, the field right (FX4, T6, T16). */}
        <Line name={W.name}>
          <span className={styles.nameField} data-name-field>
            <TypedField label={W.name} value={draft.name} format={(v) => v} parse={readName} apply={(v) => sp.setShow({ name: v })} disabled={reason} badWords={W.nameBlank} />
          </span>
        </Line>
        {/* What the name is, said at it (FX4b, TB20, TB15): to name it, once asked; or a name already in use, with the
            next free one in one press. Saving is never refused for it. */}
        {nameSaid.line && (
          <p className={cx(text.m, styles.nameSays)} data-name-says>
            {nameSaid.line}{' '}
            {nameSaid.offer && (
              <Button tone="quiet" size="sm" disabled={reason} onPress={() => void sp.setShow({ name: nameSaid.offer as string })}>
                {NAME_WORDS.useOffer(nameSaid.offer)}
              </Button>
            )}
          </p>
        )}
        {/* Its length, and what decides it, in the engine's rule (FX4b, TB12). */}
        <p className={cx(text.m, styles.lengthLine)} data-length-line>
          {lengthSays}
        </p>
        <div className={styles.block}>
          <p className={cx(text.m, styles.blockName)} aria-hidden="true">
            {W.loopsAtEnd} <span className={styles.savedWith}>· {W.savedWithIt}</span>
          </p>
          {/* Its three on one line, "Starts again" too (FX4, T40). */}
          <span className={styles.oneLine}>
            <Choice<End>
            label={`${W.loopsAtEnd}, ${W.savedWithIt}`}
            options={[
              { id: 'loop', label: W.endLoop },
              { id: 'hold', label: W.endHold },
              { id: 'stop', label: W.endStop },
            ]}
            value={end}
            disabled={reason}
            onChange={(v) => void sp.setShow({ loop: v === 'loop', hold: v === 'hold' })}
          />
          </span>
        </div>
        <div className={styles.block}>
          <p className={cx(text.m, styles.blockName)} aria-hidden="true">
            {W.showSpeed} <span className={styles.savedWith}>· {W.savedWithIt}</span>
          </p>
          <Choice<string>
            label={`${W.showSpeed}, ${W.savedWithIt}`}
            options={['0.5', '1', '2'].map((s) => ({ id: s, label: W.speedShort(Number(s)) }))}
            equal
            value={String(draft.speed)}
            disabled={reason}
            onChange={(v) => void sp.setShow({ speed: Number(v) })}
          />
        </div>
        <div className={styles.actions}>
          {/* Save is in the foot, whatever is chosen (FX4, T4). A second name is asked for only to keep a saved show as a
              new one, when that is chosen (T5); a new show has one name, its own. */}
          {!fresh && !draft.gone && (asking ? (
            <form
              className={styles.saveNew}
              onSubmit={(e) => {
                e.preventDefault();
                if (asNew.trim()) press(asNew.trim());
              }}
            >
              <span ref={asNewBox} className={styles.typed} data-typed-field data-state={asNewState}>
                <TextField label={W.newName} showLabel value={asNew} onChange={(t) => { setAsNew(t); setNewRefused(null); }} disabled={reason} error={newRefused} />
                <span className={cx(text.m, styles.fieldSays)} role="status" data-field-says={asNewState}>
                  {asNewState === 'typing' ? W.newNameNotUsed : asNewState === 'waiting' ? W.applying : ''}
                </span>
              </span>
              <Button tone="gray" size="md" icon="plus" busy={busy} disabled={saveOff} error={nameless ? W.giveName : waited?.on === 'new' ? waited.text : null} onPress={() => (asNew.trim() ? press(asNew.trim()) : setNameless(true))}>
                {W.saveNew}
              </Button>
            </form>
          ) : (
            <Button tone="quiet" size="md" icon="plus" disabled={saveOff} reasonElsewhere onPress={() => setAsking(true)}>
              {W.saveNewAsk}
            </Button>
          ))}
          {/* Only when there are changes to throw away (T26). */}
          {draft.draft && draft.unsaved && (
            <Button tone="quiet" size="md" icon="x" disabled={reason} onPress={() => void discard()}>
              {W.discard(savedName ?? draft.name)}
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * Foot: "Put the show on the house", the one warm button, the only control
 * in the editor whose press reaches the house. It puts on the show the
 * editor was opened for (the root), at the saved version the engine's
 * condition allows (closure.ts, putOnGate), never an inner show's; inside a
 * show inside a show a line says which. While it cannot be pressed it says
 * why: which shows to save first. A refusal that comes anyway (changed,
 * unsaved, not_found) is said under it.
 */
export function Foot({ gate, rootId, rootName, saved, unsaved = false, inside, live, save, fresh, saveRef, askName, looksOpen = false }: {
  gate: PutOnGate;
  rootId: string;
  rootName: string;
  saved: string | null;
  /** The opened show has changes here not saved: what the pictures rehearse (review 1, M3). */
  unsaved?: boolean;
  inside: boolean;
  live: string | null;
  save: SaveProps;
  /** The opened show is new: Save keeps it under its one name (T5). */
  fresh: boolean;
  /** Ctrl S presses this Save (T21). */
  saveRef: RefObject<(() => void) | null>;
  /** Before the first save of a show never named: asks for a name, once, and says whether it did (FX4b, TB20). */
  askName?: () => boolean;
  /** Looks is open in the panel: the foot takes its short form, so the list keeps its room (FX4b review 1, M1). */
  looksOpen?: boolean;
}) {
  // The foot's short form (M1: a bound per size): Looks open, a window under 1280 px, or text larger than 100%. Read
  // after layout, and again when the foot's own size changes (a change of text size changes it) or the window's.
  const footEl = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const read = () => setTight(window.innerWidth < 1280 || parseFloat(getComputedStyle(document.documentElement).fontSize) > 16.5);
    read();
    const ro = new ResizeObserver(read);
    if (footEl.current) ro.observe(footEl.current);
    window.addEventListener('resize', read);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', read);
    };
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A press answered done: said in the status region, with the place the house shows, while it is on.
  const [put, setPut] = useState(false);
  const house = useTopic('house');
  // Save, at the top of the fixed foot whatever is chosen (FX4, T4): the most prominent control while there is
  // something to keep, never in the warm tone of what reaches the house. A refusal is said under it, once, and Save
  // is the way to try again (FX4b, TB8).
  const [saving, setSaving] = useState(false);
  const [saveSaid, setSaveSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!save.held) setSaveSaid((w) => (w === W.waitToSave ? null : w));
  }, [save.held]);
  // What the foot holds, from one pure function (FX4b, TB8; onhouse.ts, footOf).
  const foot = footOf({
    show: rootId,
    name: rootName,
    saved,
    unsaved,
    gate: gate.ok ? null : { kind: gate.why.kind, text: gateWords(gate.why) },
    live,
    looks: house?.looks ?? [],
    pending: busy,
    save: save.words ? (fresh ? W.saves(rootName) : save.words) : null,
    saveSaid,
    putSaid: error,
    inside,
    under: house?.under_put_on ?? [],
    compact: looksOpen || tight,
  });
  const onLook = (house?.looks ?? []).find((l) => l.id === foot.statement?.takeOff) ?? null;
  const onPlace = onLook?.place.name ?? null;
  const measured = onLook !== null && onLook.showing !== 'unknown';
  useEffect(() => {
    if (!foot.statement) setPut(false);
  }, [foot.statement]);
  // The show the editor was opened for (its subject, `root`): what Put on puts on, at the saved version the gate gives.
  const root = useRootPresses();
  const [taking, setTaking] = useState(false);
  // A press that leaves a typed field (FX4b, TB5): the field's value is applied, its answer waited for, then the save
  // made, in one press, as Ctrl S does: the field the keyboard is in at the press, or the one Save took the keyboard
  // from (Tab); meanwhile Save is not held for the edit that leaving the field sends.
  const carrying = useLeftForSave();
  const pressSave = () => {
    if (saving || !save.words) return;
    setSaving(true);
    setSaveSaid(null);
    // The field the keyboard is in at the press (a pointer press leaves it there, as Ctrl S finds it), else the one
    // Save took the keyboard from.
    const inField = document.activeElement?.closest('[data-typed-field]');
    const first = (inField ? typedCommits.get(inField) : undefined) ?? carrying;
    // What the Name field holds at the press (a name being typed is that name), for the ask below (TB20; review 1, S2).
    const typedName = document.querySelector<HTMLInputElement>('[data-panel=show] [data-name-field] input')?.value.trim();
    noteLeftForSave(null);
    // The typed value first: applied and arrived, or the field says why and nothing is saved.
    const ready = first ? first().then((ok) => (ok ? editsSettled().then(() => true) : false)) : Promise.resolve(true);
    void ready.then((ok) => {
      if (!ok) {
        setSaving(false);
        return;
      }
      // Decided after the field's value is applied, not by whether a field was in use: a show still under the
      // placeholder (its Name unchanged, or not typed in) is asked for a name, once, and nothing is saved (S2).
      const named = !!typedName && typedName !== NAME_WORDS.placeholder;
      if (!named && latest.current.askName?.()) {
        setSaving(false);
        return;
      }
      pressSaveNow();
    });
  };
  // After the wait, the save as it is then (a new show's name is the one just applied), read from the last commit.
  const latest = useRef({ save, fresh, rootName, askName });
  useLayoutEffect(() => {
    latest.current = { save, fresh, rootName, askName };
  });
  const pressSaveNow = () => {
    const now = latest.current;
    void now.save.run(now.fresh ? now.rootName : undefined).then((o) => {
      setSaving(false);
      if (o.kind === 'done') return;
      // A press that must still wait says why; a save that did not go through says the changes are still here (T36).
      setSaveSaid(o.kind === 'refused' && o.code === 'wait' ? o.text : o.kind === 'refused' ? (o.fix ? `${o.text} ${o.fix}` : o.text) : W.saveFailed);
    });
  };
  useLayoutEffect(() => {
    saveRef.current = pressSave;
  });
  return (
    <div
      ref={footEl}
      className={styles.foot}
      data-put-show
      data-compact={looksOpen || tight || undefined}
      // The house's measure of the show's own look has come (its showing, and so what it covers): a read waits for it
      // (FX4b review 1, M3); absent while nothing of it is on the house.
      data-measured={measured || undefined}
    >
      {/* What a press of Put on says of itself comes first, at the foot's top: the foot is held to the panel's foot, so
          it grows upward and what is added above them never moves Save, Take it off or Put on from under the hand,
          from before the press through its answer (FX4b review 2, decision 3). Its status, and its refusal, whole and
          said once, with what a retry goes on top of still said under the buttons (R2-M4). */}
      <p className={cx(text.m, styles.putSaid, foot.statement && styles.said)} role="status" data-put-said>
        {put && onPlace ? ON_HOUSE_WORDS.put(rootName, onPlace) : busy ? ON_HOUSE_WORDS.putting : ''}
      </p>
      {foot.put?.kind === 'button' && foot.putSaid && (
        <p className={cx(text.m, styles.putRefused)} role="alert" data-put-refused>
          {foot.putSaid}
        </p>
      )}
      {foot.save && (
        <div
          className={styles.saveRow}
          data-save
          data-waited={(saveSaid !== null && saveSaid === save.held) || undefined}
        >
          <Button tone="gray" size="sm" icon="save" block busy={saving} disabled={live ?? (carrying ? null : save.held)} error={foot.saveSaid} onPress={pressSave}>
            {foot.save}
          </Button>
        </div>
      )}
      {(() => {
        const takeOffButton = (
          <Button
            tone="gray"
            size="sm"
            busy={taking}
            changesLights
            disabled={live}
            onPress={() => {
              const off = foot.statement?.takeOff;
              if (!off) return;
              setTaking(true);
              setError(null);
              void root.takeOff(off).then((o) => {
                setTaking(false);
                if (o.kind !== 'done') setError(o.kind === 'refused' ? (o.fix ? `${o.text} ${o.fix}` : o.text) : W.notConfirmed);
              });
            }}
          >
            {W.takeItOff}
          </Button>
        );
        const putButton = foot.put?.kind === 'button' && (
          <Button
            tone="primary"
            icon="arrowup"
            size={looksOpen || tight ? 'sm' : 'lg'}
            label={W.putOn}
            block
            busy={foot.put.busy}
            changesLights
            onPress={() => {
              if (!gate.ok) return;
              setBusy(true);
              setError(null);
              setPut(false);
              void root.putOn(gate.expect).then((o) => {
                setBusy(false);
                if (o.kind === 'done') setPut(true);
                else setError(o.kind === 'refused' ? (o.fix ? `${o.text} ${o.fix}` : o.text) : W.notConfirmed);
              });
            }}
          >
            {/* Short beside Take it off in the foot's short form; its spoken name whole (FX4b review 1, M1). */}
            {looksOpen || tight ? W.putOnShort : W.putOn}
          </Button>
        );
        return (
          <>
            {foot.statement && (
              <div className={styles.onHouse} data-on-house>
                {putButton ? (
                  <>
                    <p className={cx(text.m, styles.onHouseLine)}>{foot.statement.text}</p>
                    {/* Take it off and Put on in one row: the foot gives no row to each (FX4b review 1, M1). */}
                    <span className={styles.controlRow}>
                      <span className={styles.controlRowOff}>{takeOffButton}</span>
                      <span className={styles.controlRowPut}>{putButton}</span>
                    </span>
                  </>
                ) : (
                  <>
                    {/* Take it off at the line's end, its words flowing around it: no row of its own (review 1, M4). */}
                    <span className={styles.takeOff}>{takeOffButton}</span>
                    <p className={cx(text.m, styles.onHouseLine)}>{foot.statement.text}</p>
                  </>
                )}
              </div>
            )}
            {foot.putsOnRoot && <p className={cx(text.m, styles.putsOn)}>{W.putsOn(rootName)}</p>}
            {!foot.statement && putButton}
            {/* The looks under the show, said once: what it covers, or what Put on goes on top of (FX4b review 1, M1, M4). */}
            {foot.over && <OverLine text={foot.over.text} names={foot.over.names} />}
          </>
        );
      })()}
      {/* A Put on that cannot be pressed: one quiet line, in its place, saying why (FX4b, TB8). */}
      {foot.put?.kind === 'why' && (
        <p className={cx(text.m, styles.putWhy)} data-put-why>
          {foot.put.text}
        </p>
      )}
      {foot.put?.kind !== 'button' && foot.putSaid && (
        <p className={cx(text.m, styles.putRefused)} role="alert">
          {foot.putSaid}
        </p>
      )}
    </div>
  );
}

/**
 * OverLine: the one sentence about the looks under the show (FX4b review 1, M1), its count where {n} is, and the
 * count's names a tip away: on hover and on keyboard focus, and in its spoken description.
 */
function OverLine({ text: words, names }: { text: string; names: readonly string[] }) {
  const tipId = useId();
  const [before, after = ''] = words.split('{n}');
  return (
    <p className={cx(text.m, styles.putWhy)} data-over>
      {before}
      {words.includes('{n}') && (
        <span className={styles.overCount} tabIndex={0} aria-describedby={tipId} data-over-count>
          {ON_HOUSE_WORDS.count(names.length)}
          <span id={tipId} role="tooltip" className={styles.overNames}>
            {names.join(', ')}
          </span>
        </span>
      )}
      {after}
    </p>
  );
}

/** gateWords says why Put on cannot be pressed. */
function gateWords(w: PutOnWhy): string {
  switch (w.kind) {
    case 'gone':
      return W.rootGone(w.show);
    case 'new':
      return W.newFirst;
    case 'unsaved':
      return W.saveFirstNamed(joinNames(w.names));
    case 'unsaved-unknown':
      return W.saveFirst;
    case 'moved':
      return W.movedFirst;
    case 'problem':
      return w.text;
  }
}
