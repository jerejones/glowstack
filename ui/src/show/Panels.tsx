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

import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import type { LibraryShow, ShowDraft, ShowDraftAct, ShowDraftCue, Site } from '../api/types.gen.ts';
import { Button } from '../kit/Button.tsx';
import { Choice } from '../kit/Choice.tsx';
import { TextField } from '../kit/TextField.tsx';
import { choose, ROWS, rowOf, type Row } from '../kit/seeThrough.ts';
import { cx } from '../styles/cx.ts';
import text from '../styles/type.module.css';
import { changeAct, changeCue, putShowOn, removeAct, removeCue, saveShow, setShow } from './send.ts';
import { clockText, parseClock } from './timeline.ts';
import { SHOW_WORDS as W } from './words.ts';
import styles from './Panels.module.css';

/** TimeField: a time of the show typed as 1:05.4, set by Enter; it shows the draft's again when that changes. */
function TimeField({ label, value, disabled, onSet }: { label: string; value: number; disabled: string | null; onSet: (t: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setTyped(null);
    setBad(false);
  }, [value]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (typed === null) return;
    const t = parseClock(typed);
    if (t === null) return setBad(true);
    setBad(false);
    if (t !== value) onSet(t);
    else setTyped(null);
  };
  return (
    <form className={styles.time} onSubmit={submit}>
      <TextField label={label} value={typed ?? clockText(value, true)} onChange={setTyped} decimal disabled={disabled} error={bad ? W.badTime : null} />
    </form>
  );
}

function Line({ name, children, id }: { name: string; children: ReactNode; id?: string }) {
  return (
    <div className={styles.line}>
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

export interface CuePanelProps {
  draft: ShowDraft;
  cue: ShowDraftCue;
  site: Site;
  reason: string | null;
  /** The act the cue starts in, for its eyebrow. */
  act: string | null;
  onOpen: (cue: ShowDraftCue) => void;
  onRemoved: () => void;
}

/** The chosen cue's settings. */
export function CuePanel({ draft, cue, site, reason, act, onOpen, onRemoved }: CuePanelProps) {
  const whereId = useId();
  const seeId = useId();
  const change = (c: Omit<Parameters<typeof changeCue>[0], 'draft' | 'cue'>) => void changeCue({ draft: draft.draft, cue: cue.key, ...c });
  const row = rowOf(cue.blend || 'over', cue.opacity || 1, { leavesGaps: null });
  return (
    <>
      <div className={styles.head}>
        <p className={cx(text.cap, styles.eyebrow)}>{act ? W.cueIn(act) : W.cue}</p>
        <h2 className={cx(text.d2, styles.title)} data-panel-title>
          {cue.name}
          {cue.is_show && <span className={cx(text.m, styles.aShow)}> {W.aShow}</span>}
        </h2>
      </div>
      <div className={styles.scroll}>
        <Line name={W.where} id={whereId}>
          <select className={cx(text.m, styles.select)} aria-labelledby={whereId} value={cue.place} disabled={reason !== null} onChange={(e) => change({ place: e.currentTarget.value })}>
            {placeOptions(site).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Line>
        <Line name={W.startsAt}>
          <TimeField label={W.startsAt} value={cue.at} disabled={reason} onSet={(t) => change({ at: t })} />
        </Line>
        <Line name={W.lasts}>
          <TimeField label={W.lasts} value={cue.for > 0 ? cue.for : Math.max(cue.end - cue.at, 0)} disabled={reason} onSet={(t) => change({ for: t })} />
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
              const w = choose(row, cue.opacity || 1, e.currentTarget.value as Row);
              change({ blend: w.blend, opacity: w.opacity });
            }}
          >
            {ROWS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Line>
        <div className={styles.actions}>
          {cue.is_show && (
            <Button tone="gray" size="md" icon="right" onPress={() => onOpen(cue)}>
              {W.openShow(cue.name)}
            </Button>
          )}
          <Button tone="quiet" size="md" icon="x" disabled={reason} onPress={() => void removeCue(draft.draft, cue.key).then((o) => o.kind === 'done' && onRemoved())}>
            {W.takeOut}
          </Button>
        </div>
      </div>
    </>
  );
}

/** The chosen act's settings: its name, its start and length, and Take the act out. */
export function ActPanel({ draft, act, reason, onRemoved }: { draft: ShowDraft; act: ShowDraftAct; reason: string | null; onRemoved: () => void }) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => setName(null), [act.name]);
  return (
    <>
      <div className={styles.head}>
        <p className={cx(text.cap, styles.eyebrow)}>{W.actTitle}</p>
        <h2 className={cx(text.d2, styles.title)} data-panel-title>
          {act.name}
        </h2>
      </div>
      <div className={styles.scroll}>
        <form
          className={styles.block}
          onSubmit={(e) => {
            e.preventDefault();
            if (name !== null && name.trim() && name.trim() !== act.name) void changeAct(draft.draft, act.key, { name: name.trim() });
          }}
        >
          <TextField label={W.actName} showLabel value={name ?? act.name} onChange={setName} disabled={reason} />
        </form>
        <Line name={W.startsAt}>
          <TimeField label={W.startsAt} value={act.at} disabled={reason} onSet={(t) => void changeAct(draft.draft, act.key, { at: t })} />
        </Line>
        <Line name={W.lasts}>
          <TimeField label={W.lasts} value={Math.max(act.end - act.at, 0)} disabled={reason} onSet={(t) => void changeAct(draft.draft, act.key, { for: t })} />
        </Line>
        <div className={styles.actions}>
          <Button tone="quiet" size="md" icon="x" disabled={reason} onPress={() => void removeAct(draft.draft, act.key).then((o) => o.kind === 'done' && onRemoved())}>
            {W.takeActOut}
          </Button>
        </div>
      </div>
    </>
  );
}

type End = 'loop' | 'hold' | 'stop';

/** The show's own settings, with nothing chosen: its name, what it does at its end, its speed, and Save. */
export function ShowPanel({ draft, reason }: { draft: ShowDraft; reason: string | null }) {
  const [name, setName] = useState<string | null>(null);
  const [asNew, setAsNew] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setName(null), [draft.name]);
  const end: End = draft.loop ? 'loop' : draft.hold ? 'hold' : 'stop';
  const save = (n?: string) => {
    setBusy(true);
    void saveShow(draft.version, n).then((o) => {
      setBusy(false);
      if (o.kind === 'done') setAsNew('');
    });
  };
  const fresh = draft.source === 'new';
  const status = fresh ? W.notSaved : draft.gone ? W.gone : draft.moved ? W.changedElsewhere : draft.changed ? W.notSaved : W.saved;
  return (
    <>
      <div className={styles.head}>
        <p className={cx(text.cap, styles.eyebrow)}>{W.showTitle}</p>
        <h2 className={cx(text.d2, styles.title)} data-panel-title>
          {draft.name}
        </h2>
        <p className={cx(text.m, styles.status)} data-saved={!draft.changed || undefined}>
          {status}
        </p>
      </div>
      <div className={styles.scroll}>
        <form
          className={styles.block}
          onSubmit={(e) => {
            e.preventDefault();
            if (name !== null && name.trim() && name.trim() !== draft.name) void setShow({ draft: draft.draft, name: name.trim() });
          }}
        >
          <TextField label={W.name} showLabel value={name ?? draft.name} onChange={setName} disabled={reason} />
        </form>
        <div className={styles.block}>
          <p className={cx(text.m, styles.blockName)} aria-hidden="true">
            {W.loopsAtEnd}
          </p>
          <Choice<End>
            label={W.loopsAtEnd}
            options={[
              { id: 'loop', label: W.endLoop },
              { id: 'hold', label: W.endHold },
              { id: 'stop', label: W.endStop },
            ]}
            equal
            value={end}
            disabled={reason}
            onChange={(v) => void setShow({ draft: draft.draft, loop: v === 'loop', hold: v === 'hold' })}
          />
        </div>
        <div className={styles.block}>
          <p className={cx(text.m, styles.blockName)} aria-hidden="true">
            {W.showSpeed}
          </p>
          <Choice<string>
            label={W.showSpeed}
            options={['0.5', '1', '2'].map((s) => ({ id: s, label: W.speedShort(Number(s)) }))}
            equal
            value={String(draft.speed)}
            disabled={reason}
            onChange={(v) => void setShow({ draft: draft.draft, speed: Number(v) })}
          />
        </div>
        <div className={styles.actions}>
          {!fresh && !draft.gone && (
            <Button tone="gray" size="md" icon="save" busy={busy} reasonElsewhere disabled={reason ?? (draft.changed ? null : W.saved)} onPress={() => save()}>
              {W.save}
            </Button>
          )}
          <form
            className={styles.saveNew}
            onSubmit={(e) => {
              e.preventDefault();
              if (asNew.trim()) save(asNew.trim());
            }}
          >
            <TextField label={W.newName} showLabel value={asNew} onChange={setAsNew} disabled={reason} />
            <Button tone="gray" size="md" icon="plus" busy={busy} reasonElsewhere disabled={reason ?? (asNew.trim() ? null : W.newName)} onPress={() => asNew.trim() && save(asNew.trim())}>
              {W.saveNew}
            </Button>
          </form>
        </div>
      </div>
    </>
  );
}

/**
 * Foot: "Put the show on the house", the one warm button, the only control
 * in the editor whose press reaches the house. It puts on the saved show
 * the editor was opened for (outer, inside a show inside a show, with the
 * line that says so), naming the version shown (decision 19). A show with
 * changes not saved puts on what is saved; so the button waits for Save,
 * and says why.
 */
export function Foot({ draft, outer, live }: { draft: ShowDraft; outer: LibraryShow | null; live: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = outer ?? (draft.saved && draft.show ? { id: draft.show, version: draft.saved.version, name: draft.saved.name } : null);
  const why = live ?? (draft.source === 'new' ? W.newFirst : !outer && draft.changed ? W.saveFirst : target ? null : W.newFirst);
  return (
    <div className={styles.foot} data-put-show>
      {outer && <p className={cx(text.m, styles.putsOn)}>{W.putsOn(outer.name)}</p>}
      <Button
        tone="primary"
        icon="arrowup"
        block
        busy={busy}
        changesLights
        disabled={why}
        error={error}
        onPress={() => {
          if (!target) return;
          setBusy(true);
          setError(null);
          void putShowOn(target.id, target.version).then((o) => {
            setBusy(false);
            if (o.kind !== 'done') setError(o.kind === 'refused' ? (o.fix ? `${o.text} ${o.fix}` : o.text) : W.notConfirmed);
          });
        }}
      >
        {W.putOn}
      </Button>
    </div>
  );
}
