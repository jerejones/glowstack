// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Trying on (p-tryon, p-tryon-putting, p-tryon-failed): a look on the
// on-screen house and nowhere else, until "Put on the house".
//
// Three things say it is not on the house: the cool dashed frame around
// the house, the cool label "Trying on · this screen only", and the heading
// "Not on the house yet". Under the house, the sentence, each part a
// control: Put [look] on [place] for [time] at [brightness]. One line says
// what it goes on top of and which part cannot light; when a dimmer at 0%
// would hide it, an amber line just above the button says so, with the one
// press that raises it: what it sets, and which other looks are on those
// dimmers (decision 20: where they are, not what will light). "Hold to see what's
// on now" shows the house's own frames while held.
//
// The rule of this screen: what the sentence shows is exactly what Put on
// does, and what the screen says is on is what the house has confirmed.
//
//   - The sentence shows the server's try-on (mine). A part being changed
//     shows the person's value only while its change is unsettled (the
//     brightness under a thumb); once settled it is the server's again,
//     with the answer under it when the change was refused or not
//     confirmed (phone/edits.ts).
//   - Put on waits while any change is unsettled, so the server's try-on
//     is the sentence shown when it is pressed; from the press until the
//     truth is known the sentence is frozen: every part of it, and
//     leaving, are disabled (phone/putting.ts).
//   - Every answer is settled before the screen acts on it (api/settle.ts):
//     Tonight is entered once the store holds the state the reply names,
//     and a raise or a change is shown done only then.

import { useEffect, useRef, useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { act, pressAct } from '../api/client.ts';
import { Reasoned } from '../kit/control.tsx';
import { newest, type Pressed } from '../api/commands.ts';
import { useLink } from '../api/connection.ts';
import { useLostTryOn, useMine } from '../api/mine.ts';
import { restColors } from '../api/thumbs.ts';
import type { LookRef, TryOnLook } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { HouseStage } from '../app/HouseStage.tsx';
import { useLights } from '../app/LightsGate.tsx';
import { Link } from '../app/Link.tsx';
import { closeTo, navigate } from '../app/router.ts';
import { pathTo } from '../app/routes.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LookRibbon, useSprite } from '../app/Thumb.tsx';
import { placeLine } from '../app/placeLine.ts';
import { BrightnessStrip } from '../kit/BrightnessStrip.tsx';
import { Button } from '../kit/Button.tsx';
import { ChoiceList } from '../kit/ChoiceList.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { ContextLine, Notice } from '../kit/Notes.tsx';
import { ConfirmDialog, Menu } from '../kit/Overlays.tsx';
import { TextField } from '../kit/TextField.tsx';
import { Token } from '../kit/Settings.tsx';
import { clock } from '../words.ts';
import { WORDS } from './tryWords.ts';
import { clearEdits, partOf, putOnHeld, refuse, track, useEdits } from './edits.ts';
import { addTryOn, changeTryOn, dropTryOn, leave as leaveTryOn, lockedFor, raise, useLock } from './lock.ts';
import { forget, putOn, refusedText, usePutting, useShownTryOn } from './putting.ts';
import { alsoLine, conditionLine, darkLine, overLine, raiseList, raiseWords, TIMES, timeKey, timeSheet, timeWords, tryOnName, UNTIL_KEY, atOf, unlit } from './tryon.ts';
import { useSite } from './useSite.ts';
import { endWords, houseTime, movedWords, phoneZone } from '../app/wallEnd.ts';
import { serverNow } from '../api/serverClock.ts';
import { settingsPart } from './settings/useTryScreen.ts';
import styles from './TryOn.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** placeSet is a try-on's place as one place id. */
const onPlace = (id: string) => ({ targets: [id], except: [] });

// changeTryOn is the lock's (phone/lock.ts); kept here too for the screens that import it from here.
export { changeTryOn } from './lock.ts';

/** useSeed starts the try-on a link asks for (?look= or ?pattern=, ?on=), only when this screen has none (plan decision 8). */
function useSeed(query: Record<string, string>): { error: string | null; starting: boolean } {
  const mine = useMine();
  const lights = useLights();
  // Each link is followed once: a new link arriving while this screen is open is a new request.
  const key = JSON.stringify(query);
  const done = useRef<string | null>(null);
  const [state, setState] = useState<{ error: string | null; starting: boolean }>({ error: null, starting: false });
  const wants = Boolean(query.look || query.pattern || query.edit);
  useEffect(() => {
    if (done.current === key || !wants || mine === undefined || !lights.live) return;
    done.current = key;
    const items = mine.tryon?.looks ?? [];
    // ?edit= is a look on the house, tried on as a change to it (This phone's "Try changes on screen first").
    const what = query.look ? { look: query.look } : query.edit ? { edit: query.edit } : { pattern: query.pattern ?? '' };
    const place = query.on ? { place: onPlace(query.on) } : {};
    // A try-on is open: "Try another look with it" (?add=1) adds a sentence; a look chosen with
    // ?swap= (1 for the first sentence, or a sentence's item) takes the place of that sentence's look,
    // through the lock, which refuses it while Put on is unanswered; any other link leaves the try-on as it is.
    if (items.length > 0) {
      const swap = query.swap;
      if (query.add === '1' || query.edit) addTryOn({ ...what, ...place });
      else if (swap) {
        const target = items.find((i) => i.item === swap) ?? items[0];
        if (target) changeTryOn(partOf('look', target.item), { item: target.item, ...what });
      }
      navigate(pathTo('try'), { replace: true });
      return;
    }
    setState({ error: null, starting: true });
    forget();
    clearEdits();
    void act('tryon.start', { ...what, ...place }).outcome.then((out) => {
      setState({ error: out.kind === 'refused' ? out.text : out.kind === 'done' ? null : WORDS.tryOnNotStarted, starting: false });
      if (out.kind === 'done') navigate(pathTo('try'), { replace: true });
    });
  }, [key, wants, mine, lights.live, query]);
  return { ...state, starting: state.starting || (wants && done.current !== key) };
}

/**
 * The time sheet's rows (a sheet over the try-on, /try/time?item=): 10
 * minutes, 1 hour, until I take it off, and a time of day, the chosen one
 * filled. Choosing one of the first three closes it; the fourth is a time
 * field and the button that sets it.
 */
export function TimeRows({ item }: { item?: string | undefined }) {
  // Every hook first: the try-on can go while the sheet is open (a restart, another tab), and the
  // sheet then draws its other state, never a different number of hooks (WP7 review 1, R2).
  const shown = useShownTryOn();
  const lost = useLostTryOn();
  const lock = useLock();
  const [at, setAt] = useState<string | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  // The house's zone, from the server, so the field says whose clock it is on before any end is set.
  const siteZone = useTopic('server')?.zone || null;
  const sheet = timeSheet(shown?.looks, item, lost.name);
  if (sheet.kind === 'lost') return <p className={cx(text.b, styles.sheetBody)} role="status">{WORDS.tryOnLostNamed(sheet.name)}</p>;
  if (sheet.kind === 'none') return <p className={cx(text.b, styles.sheetBody)}>{WORDS.nothingTriedOn}</p>;
  const { look, chosen } = sheet;
  // The field holds the house's reading of the end, the same it sends back: confirming it unchanged keeps the moment.
  const shownAt = at ?? look.ends?.clock ?? '';
  const elsewhere = look.ends ? houseTime(look.ends, phoneZone()) : siteZone !== null && siteZone !== phoneZone();
  const moved = look.ends ? movedWords(look.ends) : null;
  const setUntil = () => {
    const hhmm = atOf(shownAt);
    if (!hhmm) {
      setWhy(WORDS.chooseATime);
      return;
    }
    setWhy(null);
    // The time the person chose, as they chose it: the server says which moment that is.
    if (changeTryOn(partOf('time', look.item), { item: look.item, lifetime: { at: hhmm } })) closeTo(pathTo('try'));
  };
  return (
    <div className={styles.sheetBody}>
      <ChoiceList
        label={WORDS.forHowLong}
        rows={[...TIMES.map((t) => ({ id: t.key, name: t.label })), { id: UNTIL_KEY, name: WORDS.untilATime, says: chosen === UNTIL_KEY ? endsWords(look) : WORDS.untilATimeSays }]}
        value={chosen}
        changesLights
        disabled={lock}
        onChange={(k) => {
          if (k === UNTIL_KEY) {
            field.current?.focus();
            return;
          }
          const t = TIMES.find((x) => x.key === k);
          if (changeTryOn(partOf('time', look.item), { item: look.item, lifetime: t?.lifetime ?? {} })) closeTo(pathTo('try'));
        }}
      />
      <form
        className={styles.until}
        onSubmit={(e) => {
          e.preventDefault();
          setUntil();
        }}
      >
        <TextField
          label={WORDS.untilTimeField}
          showLabel
          type="time"
          value={shownAt}
          inputRef={field}
          error={why}
          changesLights
          disabled={lock}
          reasonElsewhere
          onChange={(v) => {
            setAt(v);
            setWhy(null);
          }}
        />
        {elsewhere && <p className={cx(text.m, styles.saveWhere)}>{WORDS.houseClock}</p>}
        {moved && <p className={cx(text.m, styles.saveWhere)}>{moved}</p>}
        <Button tone="gray" size="md" block submit changesLights disabled={lock} reasonElsewhere>
          {WORDS.untilThen}
        </Button>
      </form>
    </div>
  );
}

/** endsWords is a sentence's time token: the house's reading of its end when it has one (app/wallEnd.ts), else how long. */
function endsWords(look: TryOnLook): string {
  return look.ends ? `until ${endWords(look.ends, phoneZone(), serverNow())}` : timeWords(look.lifetime, clock);
}

/** Hold to see what's on now: the house's own frames while held, the try-on again on release. */
function HoldButton({ onHold }: { onHold: (held: boolean) => void }) {
  return (
    <AriaButton className={cx(text.m, styles.hold)} onPressStart={() => onHold(true)} onPressEnd={() => onHold(false)}>
      <Icon name="hand" size={18} />
      {WORDS.holdToSee}
    </AriaButton>
  );
}

/** PartLine is the answer under a part of the sentence when its change was not done. */
function PartLine({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p className={cx(text.m, styles.partError)} role="alert">
      {error}
    </p>
  );
}

/** useBrightness is the brightness strip's value and its sender: the person's value while unsettled, the server's after. */
function useBrightness(look: TryOnLook | null): { value: number; set: (v: number) => void } {
  const item = look?.item;
  const [local, setLocal] = useState<number | null>(null);
  const last = useRef<number | null>(null);
  const sender = useRef<((v: number) => void) | null>(null);
  useEffect(() => {
    sender.current = item
      ? newest(
          (v: number): Pressed => {
            const p = pressAct('tryon.change', { item, settings: { brightness: v / 100 } });
            return {
              id: p.id,
              // The next value waits until this one is resolved, a lost answer by the state.
              fire: () => {
                const s = p.fire();
                return { id: s.id, outcome: track(partOf('bright', item), s.outcome) };
              },
            };
          },
          (v) => {
            // The newest value settled, done or not: the strip shows the server's value again.
            if (v === last.current) {
              last.current = null;
              setLocal(null);
            }
          },
        )
      : null;
    setLocal(null);
    last.current = null;
  }, [item]);
  return {
    value: local ?? Math.round((look?.brightness ?? 1) * 100),
    set: (v) => {
      // The common path: anything else unresolved about the try-on, and nothing is sent.
      const why = lockedFor();
      if (why) {
        if (item) refuse(partOf('bright', item), WORDS.notChanged(why));
        return;
      }
      forget();
      last.current = v;
      setLocal(v);
      sender.current?.(v);
    },
  };
}

/**
 * Sentence is one look of the try-on, set large: Put [look] on [place] for
 * [time] at [brightness], each part a control, then what it goes on top of
 * and which part of its place cannot light. With more than one, each is
 * the same block, numbered, with an X that drops it; every block has its
 * menu (save it as a look, or save the changes to the look it came from).
 */
function Sentence({ look, index, count, over, before, version, saveHeld }: { look: TryOnLook; index: number; count: number; over: readonly LookRef[] | null | undefined; before: readonly string[]; version: string; saveHeld: string | null }) {
  const site = useSite();
  const library = useTopic('looks');
  const said = useEdits(); // this sentence's parts: their changes, and the answers that were not done
  const lock = useLock();
  const sprite = useSprite(look.look ? { look: look.look } : { pattern: look.pattern });
  const bright = useBrightness(look);
  const [saving, setSaving] = useState<'new' | 'replace' | null>(null);
  const item = look.item;
  const where = placeLine(look.place, { places: site?.places ?? null });
  const cannotLight = conditionLine(unlit(look.place.spans, site?.strips));
  const colors = sprite ? restColors(sprite, 8) : undefined;
  // A look from the library (not one on the house being changed, not a raw pattern) can take these settings back.
  const saved = !look.edit && look.look ? (library?.looks?.find((l) => l.id === look.look) ?? null) : null;
  const q = index === 0 ? {} : { item };
  const many = count > 1;
  return (
    <section className={styles.block} data-item={item} aria-label={many ? WORDS.sentenceN(index + 1, look.name) : WORDS.theSentence}>
      <div className={styles.blockTop}>
        {many && <span className={cx(text.cap, styles.blockNumber)}>{WORDS.lookN(index + 1, count)}</span>}
        <span className={styles.blockActions}>
          <Menu
            label={WORDS.moreFor(look.name)}
            title={look.name}
            actions={[
              ...(saved ? [{ id: 'replace', label: WORDS.saveChangesTo(saved.name), says: WORDS.saveChangesSays }] : []),
              { id: 'new', label: WORDS.saveAsLook, says: WORDS.saveAsLookSays },
            ].map((a) => (saveHeld ? { ...a, disabled: saveHeld } : a))}
            onAction={(id) => setSaving(id === 'replace' ? 'replace' : 'new')}
          />
          {many && <IconButton icon="x" label={WORDS.dropSentence(look.name)} filled busy={said.busy(`drop:${item}`)} changesLights disabled={lock} reasonElsewhere onPress={() => dropTryOn(item)} />}
        </span>
      </div>
      <div className={styles.sentence} data-held={lock !== null || undefined} data-sentence>
        <div className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sPut}</span>
          <Token
            changesLights
            disabled={lock}
            reasonElsewhere
            onPress={() => navigate(pathTo('looks', {}, index === 0 ? {} : { swap: item }))}
            picture={<LookRibbon of={look.look ? { look: look.look } : look.pattern ? { pattern: look.pattern } : null} width={28} height={28} />}
          >
            <span data-part="look" data-look={look.look}>
              {look.name}
            </span>
          </Token>
          <PartLine error={said.error(partOf('look', item))} />
        </div>
        <div className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sOn}</span>
          <Token changesLights disabled={lock} reasonElsewhere onPress={() => navigate(pathTo('try-place', {}, q))}>
            <span data-part="place" data-place={look.place.targets?.map((t) => t.id).join(',') ?? ''}>
              {where}
            </span>
          </Token>
          <PartLine error={said.error(partOf('place', item))} />
        </div>
        <div className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sFor}</span>
          <Token changesLights disabled={lock} reasonElsewhere onPress={() => navigate(pathTo('try-time', {}, q))}>
            <span data-part="time" data-time={timeKey(look.lifetime) ?? (look.lifetime?.until ? UNTIL_KEY : '')}>
              {endsWords(look)}
            </span>
          </Token>
          <PartLine error={said.error(partOf('time', item))} />
        </div>
        <div className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sAt}</span>
          <span className={styles.strip} data-part="bright" data-value={bright.value}>
            <BrightnessStrip label={WORDS.brightnessOf(look.name)} value={bright.value} colors={colors} changesLights disabled={lock} reasonElsewhere onChange={bright.set} />
          </span>
          <PartLine error={said.error(partOf('bright', item))} />
        </div>
        <div className={cx(text.b, styles.what)}>
          <Icon name="layers" size={22} className={styles.whatIcon} />
          <p className={styles.whatWords}>
            {index === 0 ? overLine(over, where) : WORDS.goesOnTopOfAbove(before, where)}
            {cannotLight && (
              <>
                <br />
                {cannotLight}
              </>
            )}
          </p>
        </div>
        <PartLine error={said.error(`drop:${item}`)} />
        {/* Every other setting of this look, on the settings screens in their cool context: to this try-on only. */}
        <span className={styles.settingsRow}>
          <Button tone="quiet" size="sm" icon="sliders" trail="right" label={WORDS.settingsOf(look.name)} onPress={() => navigate(pathTo('try-more', {}, { item }))}>
            {WORDS.itsSettings}
          </Button>
        </span>
        <PartLine error={said.error(settingsPart(item))} />
      </div>
      {saving && <SaveTryOnDialog look={look} version={version} held={saveHeld} replace={saving === 'replace' ? saved : null} onDone={() => setSaving(null)} />}
    </section>
  );
}

/**
 * SaveTryOnDialog keeps a sentence's look in Looks: as a new look (a name,
 * and where it will appear), or over the look it came from (its name kept,
 * and what that does). It changes no lights; a look on the house keeps its
 * own settings (the build's decision 17).
 */
function SaveTryOnDialog({ look, version, held, replace, onDone }: { look: TryOnLook; version: string; held: string | null; replace: { id: string; name: string } | null; onDone: () => void }) {
  const [name, setName] = useState(replace ? replace.name : look.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = () => {
    const n = name.trim();
    if (!n) {
      setError(WORDS.needName);
      return;
    }
    setBusy(true);
    setError(null);
    if (held) return; // what it would save is still changing (the button says so)
    // It names the try-on as shown (decision 19): one changed since is refused, and nothing is saved.
    void act('looks.save', replace ? { item: look.item, replace: replace.id, name: n, expect: version } : { item: look.item, name: n, expect: version }).outcome.then((out) => {
      setBusy(false);
      if (out.kind === 'done') onDone();
      else setError(out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : out.text) : out.kind === 'restarted' ? WORDS.restartedPending : WORDS.saveUnconfirmed);
    });
  };
  return (
    <ConfirmDialog open title={replace ? WORDS.saveChangesTo(replace.name) : WORDS.saveAsLook} confirm={WORDS.save} sends busy={busy} held={held} error={replace ? error : null} onConfirm={save} onCancel={onDone}>
      <TextField label={WORDS.lookName} showLabel value={name} onChange={setName} error={replace ? null : error} />
      <p className={cx(text.m, styles.saveWhere)}>{replace ? WORDS.saveChangesWhere(replace.name) : WORDS.saveWhere}</p>
    </ConfirmDialog>
  );
}

export function TryOnScreen({ query }: { query: Record<string, string> }) {
  const mine = useMine();
  const server = useTopic('server');
  const link = useLink();
  const lostTryOn = useLostTryOn();
  const seed = useSeed(query);
  const put = usePutting();
  const edits = useEdits();
  const [held, setHeld] = useState(false);
  // The sentences' try-on: the server's, or, from the press of Put on until its answer, the one pressed.
  const tryon = useShownTryOn() ?? null;
  const looks = tryon?.looks ?? [];
  const lock = useLock();

  const leave = () => {
    // The X drops the try-on: it is a task left, not a sheet closed. It leaves once the server has dropped it.
    if (!tryon) closeTo(pathTo('looks'));
    else leaveTryOn(() => closeTo(pathTo('looks')));
  };

  const top = (
    <div className={styles.top}>
      <IconButton icon="x" label={WORDS.leaveTryOn} filled disabled={lock} reasonElsewhere onPress={leave} />
      <Heading className={cx(text.cap, styles.heading)}>{WORDS.notOnYet}</Heading>
      <span className={styles.topEnd} />
    </div>
  );

  if (mine === undefined || (!tryon && seed.starting && !seed.error)) {
    return (
      <div className={styles.screen}>
        {top}
        <Shape kind="task" />
      </div>
    );
  }

  if (!tryon || looks.length === 0) {
    const lost = put.kind === 'restarted' || lostTryOn.name !== null;
    return (
      <div className={styles.screen}>
        {top}
        <div className={styles.nothing}>
          {seed.error ? <Notice tone="bad">{seed.error}</Notice> : lost ? <Notice tone="bad">{put.kind === 'restarted' ? WORDS.restartedPending : WORDS.tryOnLostNamed(lostTryOn.name ?? '')}</Notice> : null}
          <h2 className={cx(text.d2, styles.nothingTitle)}>{WORDS.nothingTriedOn}</h2>
          <p className={cx(text.b, styles.nothingLine)}>{WORDS.nothingTriedOnWhy}</p>
          <Link to={pathTo('looks')} className={cx(text.b, styles.seeAll)}>
            <Icon name="looks" />
            {WORDS.seeAllLooks}
          </Link>
        </div>
      </div>
    );
  }

  const dark = tryon.dark ?? [];
  const practice = server?.practice ?? false;
  const many = looks.length > 1;
  const full = looks.length >= MAX_TRY_ON;

  // Put on: the warm button, or Try again; it waits for every change to the sentences to settle. It puts every sentence on, as one step.
  let main;
  if (put.kind === 'checking') main = { words: WORDS.checking, busy: true };
  else if (put.kind === 'putting') main = { words: WORDS.puttingOn, busy: true };
  else if (put.kind === 'notOn') main = { words: WORDS.tryAgain, busy: false };
  else main = { words: practice ? (many ? WORDS.putAllOnPractice(looks.length) : WORDS.putOnPractice) : many ? WORDS.putAllOn(looks.length) : WORDS.putOnHouse, busy: false };
  const wait = putOnHeld(main.busy, edits, lock);
  // Saving a sentence follows Put on's rule: not while any change to the try-on is unanswered, or Put on is.
  const saveHeld = putOnHeld(main.busy, edits, lock) ?? (main.busy ? WORDS.waitForIt : null);

  return (
    <div className={styles.screen} data-sentences={looks.length}>
      {top}
      {/* Three or more sentences scroll under the house: it stays in view above them. */}
      <div className={cx(styles.frame, looks.length >= 3 && styles.pinned)} data-held={held || undefined}>
        <div className={styles.label}>{held ? <p className={cx(text.m, styles.nowLabel)}>{WORDS.whatsOnNow}</p> : <ContextLine cool />}</div>
        {tryon.too_many && <p className={cx(text.m, styles.tooMany)}>{tryon.too_many}</p>}
        <HouseStage shell="phone" show={held ? 'house' : 'mine'} className={cx(styles.house)} />
        <div className={styles.holdRow}>
          <HoldButton onHold={setHeld} />
        </div>
      </div>

      {/* One line says why the sentences cannot be changed now, for every part of them (each part is described by it). */}
      <Reasoned reason={lock} block className={cx(styles.lockWrap)}>
        {() => (
          <div className={styles.blocks} data-blocks>
            {looks.map((l, i) => (
              <Sentence key={l.item} look={l} index={i} count={looks.length} over={tryon.over} before={looks.slice(0, i).map((x) => x.name)} version={tryon.version} saveHeld={saveHeld} />
            ))}
            <div className={styles.another}>
              <Button tone="quiet" size="md" icon="plus" block changesLights disabled={lock ?? (full ? WORDS.tryOnFull(MAX_TRY_ON) : null)} busy={edits.busy('add')} error={edits.error('add')} onPress={() => navigate(pathTo('looks', {}, { add: '1' }))}>
                {WORDS.tryAnother}
              </Button>
            </div>
          </div>
        )}
      </Reasoned>

      <div className={styles.end}>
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
            {refusedText(put, mine?.tryon)}
          </Notice>
        )}
        {put.kind === 'restarted' && (
          <Notice tone="bad" live>
            {WORDS.restartedPending}
          </Notice>
        )}
        <PartLine error={edits.error('leave')} />
        {/* The amber line: why it won't show, then the raise on its own row, then (for more than one dimmer) what it sets, one per line. Nothing sits beside the words, so nothing covers them at any width. */}
        {dark.length > 0 && (
          <div className={styles.dark} data-dark>
            <p className={cx(text.b, styles.darkWords)}>
              <Icon name="dimmer" className={cx(styles.darkIcon)} />
              <span>
                {darkLine(dark)} {alsoLine(dark, tryon.also)}
              </span>
            </p>
            <Button
              tone="warn"
              size="sm"
              block
              busy={edits.busy('raise')}
              error={edits.error('raise')}
              changesLights
              disabled={edits.busy('raise') ? null : lock}
              reasonElsewhere
              {...(raiseList(dark).length > 0 ? { label: `${raiseWords(dark)}: ${raiseList(dark).join(', ')}` } : {})}
              onPress={() => raise(dark)}
            >
              {raiseWords(dark)}
            </Button>
            {raiseList(dark).length > 0 && (
              <ul className={cx(text.m, styles.raiseList)} aria-hidden="true">
                {raiseList(dark).map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className={styles.buttons}>
          <span className={styles.main}>
            <Button
              tone="primary"
              icon={main.busy ? undefined : 'arrowup'}
              busy={main.busy}
              block
              changesLights
              disabled={wait}
              reasonElsewhere
              {...(many && !main.busy && put.kind !== 'notOn' ? { label: WORDS.putAllOnNamed(tryOnName(looks), looks.map((l) => l.name)) } : {})}
              onPress={() => (put.kind === 'notOn' ? putOn(put.held, put.only, put.id) : putOn(tryon, false))}
            >
              {main.words}
            </Button>
          </span>
          <Menu
            label={WORDS.moreWaysToPutOn}
            actions={[
              { id: 'top', label: many ? WORDS.putAllOnTop : WORDS.putOnTop, says: WORDS.putOnTopSays },
              { id: 'only', label: many ? WORDS.putAllOnOnly : WORDS.putOnOnly, says: WORDS.putOnOnlySays },
            ].map((a) => (main.busy ? { ...a, disabled: WORDS.waitForIt } : wait ? { ...a, disabled: wait } : link.kind !== 'open' ? { ...a, disabled: WORDS.reconnecting } : a))}
            onAction={(id) => putOn(tryon, id === 'only')}
          />
        </div>
      </div>
    </div>
  );
}

/** The most looks one try-on holds (the server's limit). */
const MAX_TRY_ON = 12;
