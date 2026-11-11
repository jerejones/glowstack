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
import type { TryOnLook } from '../api/types.gen.ts';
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
import { Menu } from '../kit/Overlays.tsx';
import { Token } from '../kit/Settings.tsx';
import { clock } from '../words.ts';
import { WORDS } from './tryWords.ts';
import { clearEdits, refuse, track, useEdits } from './edits.ts';
import { changeTryOn, leave as leaveTryOn, lockedFor, raise, useLock } from './lock.ts';
import { forget, putOn, refusedText, usePutting, useShownTryOn } from './putting.ts';
import { alsoLine, conditionLine, darkLine, overLine, raiseList, raiseWords, TIMES, timeKey, timeWords, unlit } from './tryon.ts';
import { useSite } from './useSite.ts';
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
  const wants = Boolean(query['look'] || query['pattern']);
  useEffect(() => {
    if (done.current === key || !wants || mine === undefined || !lights.live) return;
    done.current = key;
    const item = mine.tryon?.looks?.[0];
    const what = query['look'] ? { look: query['look'] } : { pattern: query['pattern'] ?? '' };
    const place = query['on'] ? { place: onPlace(query['on']) } : {};
    // A try-on is open: a look chosen with ?swap=1 (the look in the sentence) takes its place, through
    // the lock, which refuses it while anything is unresolved; any other link leaves the try-on as it is.
    if (item) {
      if (query['swap'] === '1') changeTryOn('look', { item: item.item, ...what });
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

/** The time sheet's rows (a sheet over the try-on, /try/time): three, the chosen one filled. Choosing closes it. */
export function TimeRows() {
  const look = useShownTryOn()?.looks?.[0] ?? null;
  const lock = useLock();
  if (!look) return <p className={cx(text.b, styles.sheetBody)}>{WORDS.nothingTriedOn}</p>;
  return (
    <div className={styles.sheetBody}>
      <ChoiceList
        label={WORDS.forHowLong}
        rows={TIMES.map((t) => ({ id: t.key, name: t.label }))}
        value={timeKey(look.lifetime) ?? ''}
        changesLights
        disabled={lock}
        onChange={(k) => {
          const t = TIMES.find((x) => x.key === k);
          changeTryOn('time', { item: look.item, lifetime: t?.lifetime ?? {} });
          closeTo(pathTo('try'));
        }}
      />
    </div>
  );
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
                return { id: s.id, outcome: track('bright', s.outcome) };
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
      const why = lockedFor('bright');
      if (why) {
        refuse('bright', WORDS.notChanged(why));
        return;
      }
      forget();
      last.current = v;
      setLocal(v);
      sender.current?.(v);
    },
  };
}

export function TryOnScreen({ query }: { query: Record<string, string> }) {
  const mine = useMine();
  const site = useSite();
  const server = useTopic('server');
  const link = useLink();
  const lostTryOn = useLostTryOn();
  const seed = useSeed(query);
  const put = usePutting();
  const edits = useEdits();
  const [held, setHeld] = useState(false);
  // The sentence's try-on: the server's, or, from the press of Put on until its answer, the one pressed.
  const tryon = useShownTryOn() ?? null;
  const look = tryon?.looks?.[0] ?? null;
  const sprite = useSprite(look ? (look.look ? { look: look.look } : { pattern: look.pattern }) : null);
  const bright = useBrightness(look);
  const lock = useLock();
  const brightLock = useLock('bright');
  const still = lock !== null;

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

  if (!tryon || !look) {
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

  const places = site?.places ?? null;
  const where = placeLine(look.place, { places });
  const dark = tryon.dark ?? [];
  const practice = server?.practice ?? false;
  const cannotLight = conditionLine(unlit(look.place.spans, site?.strips));
  const colors = sprite ? restColors(sprite, 8) : undefined;

  // Put on: the warm button, or Try again; it waits for every change to the sentence to settle.
  let main;
  if (put.kind === 'checking') main = { words: WORDS.checking, busy: true };
  else if (put.kind === 'putting') main = { words: WORDS.puttingOn, busy: true };
  else if (put.kind === 'notOn') main = { words: WORDS.tryAgain, busy: false };
  else main = { words: practice ? WORDS.putOnPractice : WORDS.putOnHouse, busy: false };
  const wait = !main.busy && (edits.pending || lock) ? (lock ?? WORDS.waitForChange) : null;

  return (
    <div className={styles.screen}>
      {top}
      <div className={styles.frame} data-held={held || undefined}>
        <div className={styles.label}>{held ? <p className={cx(text.m, styles.nowLabel)}>{WORDS.whatsOnNow}</p> : <ContextLine cool />}</div>
        {tryon.too_many && <p className={cx(text.m, styles.tooMany)}>{tryon.too_many}</p>}
        <HouseStage shell="phone" show={held ? 'house' : 'mine'} className={cx(styles.house)} />
        <div className={styles.holdRow}>
          <HoldButton onHold={setHeld} />
        </div>
      </div>

      {/* One line says why the sentence cannot be changed now, for every part of it (each part is described by it). */}
      <Reasoned reason={lock} block className={cx(styles.lockWrap)}>
        {() => (
      <div className={styles.sentence} data-held={still || undefined} data-sentence>
        <div className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sPut}</span>
          <Token
            changesLights
            disabled={lock}
            reasonElsewhere
            onPress={() => navigate(pathTo('looks'))}
            picture={<LookRibbon of={look.look ? { look: look.look } : look.pattern ? { pattern: look.pattern } : null} width={28} height={28} />}
          >
            <span data-part="look" data-look={look.look}>
              {look.name}
            </span>
          </Token>
          <PartLine error={edits.error('look')} />
        </div>
        <div className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sOn}</span>
          <Token changesLights disabled={lock} reasonElsewhere onPress={() => navigate(pathTo('try-place'))}>
            <span data-part="place" data-place={look.place.targets?.map((t) => t.id).join(',') ?? ''}>
              {where}
            </span>
          </Token>
          <PartLine error={edits.error('place')} />
        </div>
        <div className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sFor}</span>
          <Token changesLights disabled={lock} reasonElsewhere onPress={() => navigate(pathTo('try-time'))}>
            <span data-part="time" data-time={timeKey(look.lifetime) ?? ''}>
              {timeWords(look.lifetime, clock)}
            </span>
          </Token>
          <PartLine error={edits.error('time')} />
        </div>
        <div className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sAt}</span>
          <span className={styles.strip} data-part="bright" data-value={bright.value}>
            <BrightnessStrip label={WORDS.brightnessOf(look.name)} value={bright.value} colors={colors} changesLights disabled={brightLock} reasonElsewhere onChange={bright.set} />
          </span>
          <PartLine error={edits.error('bright')} />
        </div>
        <div className={cx(text.b, styles.what)}>
          <Icon name="layers" size={22} className={styles.whatIcon} />
          <p className={styles.whatWords}>
            {overLine(tryon.over, where)}
            {cannotLight && (
              <>
                <br />
                {cannotLight}
              </>
            )}
          </p>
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
              onPress={() => (put.kind === 'notOn' ? putOn(put.held, put.only, put.id) : putOn(tryon, false))}
            >
              {main.words}
            </Button>
          </span>
          <Menu
            label={WORDS.moreWaysToPutOn}
            actions={[
              { id: 'top', label: WORDS.putOnTop, says: WORDS.putOnTopSays },
              { id: 'only', label: WORDS.putOnOnly, says: WORDS.putOnOnlySays },
            ].map((a) => (main.busy ? { ...a, disabled: WORDS.waitForIt } : wait ? { ...a, disabled: wait } : link.kind !== 'open' ? { ...a, disabled: WORDS.reconnecting } : a))}
            onAction={(id) => putOn(tryon, id === 'only')}
          />
        </div>
      </div>
    </div>
  );
}
