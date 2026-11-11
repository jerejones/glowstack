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
// press that raises it (and what else that lights). "Hold to see what's
// on now" shows the house's own frames while held.
//
// Every control here but the last two changes only this screen's try-on
// (the tryon.* commands); "Put on the house" (and its menu: on top, or
// taking everything else off) and the raise change the lights. All of
// them send commands, so all wait for a live link.
//
// Putting on: the button says "Putting on…" and the sentence is held. Done,
// the screen goes to Tonight in this entry's place, so Back does not come
// back to a try-on that is gone, and Tonight's Undo takes it back. With
// no answer in 5 s the screen cannot know whether it went on (P3b): the red
// line says "We couldn't confirm {look} went on. Checking…" and the button
// waits, so nothing is sent twice. Once the server has answered a ping sent
// after that, the state is the truth: if the try-on is gone it went on, and
// the screen goes on as if nothing happened; if it is still here, the line
// says it did not go on and the button becomes "Try again", which sends the
// same command id once more (a command that did take effect answers that
// with its first reply). After a restart there is no "Try again".

import { useEffect, useRef, useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { heardSince, press, send } from '../api/client.ts';
import { newest, type Outcome } from '../api/commands.ts';
import { useLink } from '../api/connection.ts';
import { useLostTryOn, useMine } from '../api/mine.ts';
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
import { restColors } from '../api/thumbs.ts';
import { placeLine } from '../app/placeLine.ts';
import { BrightnessStrip } from '../kit/BrightnessStrip.tsx';
import { Button } from '../kit/Button.tsx';
import { ChoiceList } from '../kit/ChoiceList.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { ContextLine, Notice } from '../kit/Notes.tsx';
import { Menu } from '../kit/Overlays.tsx';
import { Token } from '../kit/Settings.tsx';
import { Sheet } from '../kit/Sheet.tsx';
import { clock, WORDS } from '../words.ts';
import { alsoLine, darkLine, overLine, raiseWords, TIMES, timeKey, timeWords, unwired, unwiredLine } from './tryon.ts';
import { useSite } from './useSite.ts';
import styles from './TryOn.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** Where putting on is. */
type Putting =
  | { kind: 'idle' }
  | { kind: 'putting'; id: string; only: boolean; name: string }
  | { kind: 'checking'; id: string; only: boolean; name: string; since: number }
  | { kind: 'notOn'; id: string; only: boolean; name: string }
  | { kind: 'refused'; text: string }
  | { kind: 'restarted' };

/** placeSet is a try-on's place as one place id. */
const onPlace = (id: string) => ({ targets: [id], except: [] });

/** useSeed starts the try-on a link asks for (?look= or ?pattern=, ?on=), only when this screen has none (plan decision 8). */
function useSeed(query: Record<string, string>): { error: string | null; starting: boolean } {
  const mine = useMine();
  const lights = useLights();
  const done = useRef(false);
  const [state, setState] = useState<{ error: string | null; starting: boolean }>({ error: null, starting: false });
  const wants = Boolean(query['look'] || query['pattern']);
  useEffect(() => {
    if (done.current || !wants || mine === undefined || !lights.live) return;
    done.current = true;
    const item = mine.tryon?.looks?.[0];
    const what = query['look'] ? { look: query['look'] } : { pattern: query['pattern'] ?? '' };
    const place = query['on'] ? { place: onPlace(query['on']) } : {};
    // A try-on is open: a look chosen with ?swap=1 (the look in the sentence) takes its place; any other link leaves it.
    if (item) {
      if (query['swap'] === '1') void send('tryon.change', { item: item.item, ...what });
      navigate(pathTo('try'), { replace: true });
      return;
    }
    setState({ error: null, starting: true });
    void send('tryon.start', { ...what, ...place }).outcome.then((out) => {
      setState({ error: out.kind === 'refused' ? out.text : out.kind === 'done' ? null : WORDS.tryOnNotStarted, starting: false });
      if (out.kind === 'done') navigate(pathTo('try'), { replace: true });
    });
  }, [wants, mine, lights.live, query]);
  return { ...state, starting: state.starting || (wants && !done.current) };
}

/** The time sheet: three rows, the chosen one filled. */
function TimeSheet({ look, onClose }: { look: TryOnLook; onClose: () => void }) {
  return (
    <Sheet title={WORDS.forHowLong} onClose={onClose}>
      <div className={styles.sheetBody}>
        <ChoiceList
          label={WORDS.forHowLong}
          rows={TIMES.map((t) => ({ id: t.key, name: t.label }))}
          value={timeKey(look.lifetime) ?? ''}
          changesLights
          onChange={(k) => {
            const t = TIMES.find((x) => x.key === k);
            void send('tryon.change', { item: look.item, lifetime: t?.lifetime ?? {} });
            onClose();
          }}
        />
      </div>
    </Sheet>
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

export function TryOnScreen({ query }: { query: Record<string, string> }) {
  const mine = useMine();
  const site = useSite();
  const server = useTopic('server');
  const link = useLink();
  const lostTryOn = useLostTryOn();
  const seed = useSeed(query);
  const [held, setHeld] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [put, setPut] = useState<Putting>({ kind: 'idle' });
  const [raise, setRaise] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [bright, setBright] = useState<number | null>(null);
  const tryon = mine?.tryon ?? null;
  const look = tryon?.looks?.[0] ?? null;
  const item = look?.item;
  const sprite = useSprite(look ? (look.look ? { look: look.look } : { pattern: look.pattern }) : null);

  // Brightness while dragged: at most one change in flight, the newest sent when it answers (plan 3.2, "Order").
  const sendBright = useRef<((v: number) => void) | null>(null);
  useEffect(() => {
    sendBright.current = item
      ? newest((v: number) => press('tryon.change', { item, settings: { brightness: v } }))
      : null;
  }, [item]);
  // The shown value follows the server once nothing is being dragged.
  useEffect(() => setBright(null), [look?.brightness]);

  // While checking: once the server has answered a ping sent after the
  // command gave up, the try-on's presence is the truth.
  useEffect(() => {
    if (put.kind !== 'checking') return;
    const t = setInterval(() => {
      if (link.kind !== 'open' || !heardSince(put.since)) return;
      setPut({ kind: 'notOn', id: put.id, only: put.only, name: put.name });
    }, 250);
    return () => clearInterval(t);
  }, [put, link.kind]);

  // The try-on gone while putting it on, or while checking: it went on.
  useEffect(() => {
    if ((put.kind === 'putting' || put.kind === 'checking' || put.kind === 'notOn') && mine !== undefined && !tryon) {
      navigate('', { replace: true });
    }
  }, [put.kind, mine, tryon]);

  const putOn = (only: boolean, id?: string) => {
    if (!look) return;
    const sent = send('tryon.put_on', only ? { only: true } : {}, id ? { id } : {});
    setPut({ kind: 'putting', id: sent.id, only, name: look.name });
    void sent.outcome.then((out: Outcome) => {
      if (out.kind === 'done') navigate('', { replace: true });
      else if (out.kind === 'refused') setPut({ kind: 'refused', text: out.fix ? `${out.text} ${out.fix}` : out.text });
      else if (out.kind === 'unconfirmed') setPut({ kind: 'checking', id: sent.id, only, name: look.name, since: Date.now() });
      else setPut({ kind: 'restarted' });
    });
  };

  const leave = () => {
    // The X drops the try-on: it is a task left, not a sheet closed.
    if (tryon) void send('tryon.clear', {});
    closeTo(pathTo('looks'));
  };

  const top = (
    <div className={styles.top}>
      <IconButton icon="x" label={WORDS.leaveTryOn} filled onPress={leave} />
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
  const holding = put.kind === 'putting' || put.kind === 'checking';
  const practice = server?.practice ?? false;
  const notWired = unwiredLine(unwired(look.place.spans, site?.strips));
  const value = bright ?? Math.round(look.brightness * 100);
  const colors = sprite ? restColors(sprite, 8) : undefined;

  let main;
  if (put.kind === 'checking') main = { words: WORDS.checking, busy: true };
  else if (put.kind === 'putting') main = { words: WORDS.puttingOn, busy: true };
  else if (put.kind === 'notOn') main = { words: WORDS.tryAgain, busy: false };
  else main = { words: practice ? WORDS.putOnPractice : WORDS.putOnHouse, busy: false };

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

      <div className={styles.sentence} data-held={holding || undefined}>
        <p className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sPut}</span>
          <Token changesLights onPress={() => navigate(pathTo('looks'))} picture={<LookRibbon of={look.look ? { look: look.look } : look.pattern ? { pattern: look.pattern } : null} width={28} height={28} />}>
            {look.name}
          </Token>
        </p>
        <p className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sOn}</span>
          <Token changesLights onPress={() => navigate(pathTo('try-place'))}>
            {where}
          </Token>
        </p>
        <p className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sFor}</span>
          <Token changesLights onPress={() => setTimeOpen(true)}>
            {timeWords(look.lifetime, clock)}
          </Token>
        </p>
        <div className={styles.part}>
          <span className={cx(text.d2, styles.word)}>{WORDS.sAt}</span>
          <span className={styles.strip}>
            <BrightnessStrip
              label={WORDS.brightnessOf(look.name)}
              value={value}
              colors={colors}
              changesLights
              onChange={(v) => {
                setBright(v);
                sendBright.current?.(v / 100);
              }}
            />
          </span>
        </div>
        <div className={cx(text.b, styles.what)}>
          <Icon name="layers" size={22} className={styles.whatIcon} />
          <p className={styles.whatWords}>
            {overLine(tryon.over, where)}
            {notWired && (
              <>
                <br />
                {notWired}
              </>
            )}
          </p>
        </div>
      </div>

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
            {put.text}
          </Notice>
        )}
        {dark.length > 0 && (
          <div className={styles.dark}>
            <Notice
              tone="warn"
              icon="dimmer"
              action={
                <Button
                  tone="warn"
                  size="sm"
                  busy={raise.busy}
                  error={raise.error}
                  changesLights
                  onPress={() => {
                    setRaise({ busy: true, error: null });
                    void send('dimmer.raise', { tryon: true }).outcome.then((out) =>
                      setRaise({ busy: false, error: out.kind === 'refused' ? out.text : out.kind === 'unconfirmed' ? WORDS.raiseUnconfirmed : null }),
                    );
                  }}
                >
                  {raiseWords(dark)}
                </Button>
              }
            >
              {darkLine(dark)} {alsoLine(tryon.also)}
            </Notice>
          </div>
        )}
        <div className={styles.buttons}>
          <span className={styles.main}>
            <Button tone="primary" icon={main.busy ? undefined : 'arrowup'} busy={main.busy} block changesLights onPress={() => putOn(put.kind === 'notOn' ? put.only : false, put.kind === 'notOn' ? put.id : undefined)}>
              {main.words}
            </Button>
          </span>
          <Menu
            label={WORDS.moreWaysToPutOn}
            actions={[
              { id: 'top', label: WORDS.putOnTop, says: WORDS.putOnTopSays },
              { id: 'only', label: WORDS.putOnOnly, says: WORDS.putOnOnlySays },
            ].map((a) => (main.busy || link.kind !== 'open' ? { ...a, disabled: main.busy ? WORDS.waitForIt : WORDS.reconnecting } : a))}
            onAction={(id) => putOn(id === 'only')}
          />
        </div>
      </div>
      {timeOpen && <TimeSheet look={look} onClose={() => setTimeOpen(false)} />}
    </div>
  );
}
