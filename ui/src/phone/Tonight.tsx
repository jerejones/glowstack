// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tonight, the phone's home screen: what is the house wearing?
//
// The house has its space to itself, with the key one line beneath it.
// Then what is on, read top down as a short paragraph: each look a card
// (its name, where it is, the time it has left and its brightness), the
// cards joined by the words "on top of". Beyond three looks the newest two
// stay whole and the rest fold to one line each, under "on top of N more";
// nothing is cut off and a long place wraps. With nothing on, the screen
// says the house is dark and offers the favorites. The favorites (or, with
// none, the first looks) sit at the end in thumb reach; tapping one starts
// a try-on, which changes no lights. Undo stays until the next change.
//
// Everything here is read from the topics (house, dimmers, looks, server)
// and follows them live, whoever made the change. While the topics have
// not come, the screen is its own shape in gray.

import { lazy, Suspense, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { lazyRetry } from '../app/lazyRetry.ts';
import { useLink } from '../api/connection.ts';
import { act, useUndo } from '../api/client.ts';
import type { HouseLook, LibraryLook } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { LazyHouse as HouseStage } from '../app/LazyHouse.tsx';
import { Link } from '../app/Link.tsx';
import { navigate } from '../app/router.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LookRibbon, LookThumb } from '../app/Thumb.tsx';
import { placeLine } from '../app/placeLine.ts';
import { Button } from '../kit/Button.tsx';
import { Card, collapseMs } from '../kit/Card.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Tag } from '../kit/Notes.tsx';
import type { ThumbOf } from '../api/thumbs.ts';
import { pathTo } from '../app/routes.ts';
import { clock, WORDS } from '../words.ts';
import { useSite } from './useSite.ts';
import { cardForm, favoritesRow, fold, onTheHouse, percent, timeLeft } from './tonight.ts';
import { tagText } from './others.ts';
import { useMark } from './useOthers.ts';
import { held, track, useHeld } from '../app/inflight.ts';
import { vars } from '../styles/vars.ts';
import styles from './Tonight.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

// The dialog Undo asks with loads only when it is needed: Tonight is the first load.
// A card's strip and menu load after the first paint; meanwhile the card shows its still picture.
const CardStrip = lazyRetry(() => import('./CardControls.tsx').then((m) => ({ default: m.CardStrip })));
const CardMenu = lazyRetry(() => import('./CardControls.tsx').then((m) => ({ default: m.CardMenu })));
const ConfirmDialog = lazyRetry(() => import('../kit/Overlays.tsx').then((m) => ({ default: m.ConfirmDialog })));

/** useNow is the time of day, again every 15 s: enough for "9 min left". */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** thumbFor is the picture of a look on the house: its saved look's thumbnail when it has one. */
export function thumbFor(l: Pick<HouseLook, 'look'>, library: readonly LibraryLook[] | null | undefined): ThumbOf | null {
  const saved = l.look ? library?.find((x) => x.id === l.look) : undefined;
  if (saved) return { url: saved.thumb };
  return l.look ? { look: l.look } : null;
}

/** The look's brightness as a still picture: its dots, lit up to the level. The card's strip (CardControls) takes its place once loaded. */
function Level({ of, value, off }: { of: ThumbOf | null; value: number; off: boolean }) {
  return (
    <p className={cx(styles.bright)}>
      <span className={cx(styles.level)} aria-hidden="true">
        <Icon name="sun" size={18} className={cx(styles.sun)} />
        <span className={cx(styles.trough)}>
          <span className={cx(styles.fill)} style={vars({ '--at': String(Math.max(0, Math.min(1, value))) })}>
            <LookRibbon of={of} width={400} height={20} round off={off} />
          </span>
        </span>
      </span>
      <span className={cx(text.h, styles.pct)} role="img" aria-label={`Brightness ${percent(value)}`}>
        {percent(value)}
      </span>
    </p>
  );
}

/** The card's "more" button while its menu loads: the same button, not yet working. */
function MoreLoading({ name }: { name: string }) {
  return <IconButton icon="more" label={`More for ${name}`} filled disabled="Loading…" />;
}

/** What a card needs from Tonight to act on its look. */
interface Acts {
  takeOff: (id: string) => void;
  /** Taking it off was refused or not confirmed: the words, at the card. */
  errors: ReadonlyMap<string, string>;
}

/** The swipe that takes a look off: leftward, from anywhere on the card but its controls and the screen's left edge (Safari's Back). */
function useSwipe(onAway: () => void) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ id: number; x: number; y: number; on: boolean } | null>(null);
  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse' || e.clientX < EDGE_PX) return;
      if ((e.target as Element).closest('[data-track], button, a, input, [role="button"]')) return;
      start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const s = start.current;
      if (!s || s.id !== e.pointerId) return;
      const x = e.clientX - s.x;
      if (!s.on) {
        if (Math.abs(e.clientY - s.y) > 10) {
          start.current = null; // a scroll
          return;
        }
        if (x > -12) return;
        s.on = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      setDx(Math.min(0, x));
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      const s = start.current;
      start.current = null;
      if (!s?.on) return;
      const w = e.currentTarget.getBoundingClientRect().width;
      setDx(0);
      if (e.clientX - s.x < -w * SWIPE_SHARE) onAway();
    },
    onPointerCancel: () => {
      start.current = null;
      setDx(0);
    },
  };
  return { dx, handlers };
}

/** How far a card is swiped before it is taken off: a share of its width. */
const SWIPE_SHARE = 0.4;
/** A touch this close to the screen's left edge is the browser's Back, not a swipe. */
const EDGE_PX = 24;

function Swipeable({ name, onAway, pulse, children }: { name: string; onAway: () => void; pulse: boolean; children: ReactNode }) {
  const { dx, handlers } = useSwipe(onAway);
  return (
    <div className={cx(styles.swipe)} data-swiping={dx < 0 || undefined} data-pulse={pulse || undefined} {...handlers}>
      {dx < 0 && (
        <span className={cx(text.m, styles.swipeOff)} aria-hidden="true">
          Take off {name}
        </span>
      )}
      <div className={cx(styles.swipeBody)} style={vars({ '--dx': `${dx}px` })}>
        {children}
      </div>
    </div>
  );
}

function LookCard({ look, of, place, now, stale, acts, leaving }: { look: HouseLook; of: ThumbOf | null; place: string; now: number; stale: boolean; acts: Acts; leaving: boolean }) {
  const left = timeLeft(look.until, now, clock);
  const form = cardForm(look);
  const mark = useMark('look', look.id);
  const takeOff = () => acts.takeOff(look.id);
  const error = acts.errors.get(look.id);
  return (
    <Swipeable name={look.name} onAway={takeOff} pulse={mark.pulse}>
      {/* With the amber line in place of its place, the card's own name still says where it is. */}
      <Card className={cx(styles.card)} pulse={mark.pulse} leaving={leaving} label={form.kind === 'amber' ? `${look.name} on ${place}` : undefined}>
        <div className={cx(styles.top)}>
          <p className={cx(styles.title)}>
            <span className={cx(text.h, styles.name)}>{look.name}</span>{' '}
            {form.kind !== 'amber' && <span className={cx(text.b, styles.on)}>on {place}</span>}
            {left && (
              <>
                {' '}
                <Tag>{left}</Tag>
              </>
            )}
            {look.see_through.mode !== 'off' && (
              <>
                {' '}
                <Tag tone="cool">See-through</Tag>
              </>
            )}
          </p>
          <Suspense fallback={<MoreLoading name={look.name} />}>
            <CardMenu look={look} onTakeOff={takeOff} />
          </Suspense>
        </div>
        {mark.tag && (
          <p className={cx(styles.tagLine)}>
            <Tag>{tagText({ label: mark.tag })}</Tag>
          </p>
        )}
        {form.kind === 'amber' && (
          <Link to={pathTo('why-look', { look: look.id })} className={cx(text.b, styles.amber)}>
            <Icon name="alert" size={18} />
            {WORDS.notShowing(form.text)}
          </Link>
        )}
        <Suspense fallback={<Level of={of} value={look.brightness} off={stale} />}>
          <CardStrip look={look} of={of} />
        </Suspense>
        {error && (
          <p className={cx(text.m, styles.error)} role="alert">
            {error}
          </p>
        )}
      </Card>
    </Swipeable>
  );
}

/** A look in one line: folded under "on top of N more", or one that cannot show (not wired yet, hidden under newer looks). */
function LookLine({ look, of, place, now, stale, acts, leaving }: { look: HouseLook; of: ThumbOf | null; place: string; now: number; stale: boolean; acts: Acts; leaving: boolean }) {
  const waiting = useHeld();
  const left = timeLeft(look.until, now, clock);
  const form = cardForm(look);
  const mark = useMark('look', look.id);
  const takeOff = () => acts.takeOff(look.id);
  const error = acts.errors.get(look.id);
  return (
    <Swipeable name={look.name} onAway={takeOff} pulse={mark.pulse}>
      <div className={cx(styles.line, form.kind === 'unwired' && styles.unwired, mark.pulse && styles.linePulse, leaving && styles.lineLeaving)}>
        <LookRibbon of={of} width={28} height={20} round={false} off={stale || form.kind === 'unwired'} />
        <p className={cx(text.b, styles.lineWords)}>
          <span className={cx(styles.lineName)}>{look.name}</span> on {place}
          {form.kind === 'unwired' && ` · ${WORDS.notWiredYet}`}
          {form.kind === 'hidden' && ` · ${form.text}`}
          {form.kind === 'amber' && <span className={cx(styles.amberWords)}> · {WORDS.notShowing(form.text)}</span>}
          {left && ` · ${left}`}
          {mark.tag && (
            <>
              {' '}
              <Tag>{tagText({ label: mark.tag })}</Tag>
            </>
          )}
        </p>
        {form.kind === 'unwired' || form.kind === 'amber' ? (
          <Link to={pathTo('why-look', { look: look.id })} className={cx(text.b, styles.lineAct)} aria-label={WORDS.whyDark(look.name)}>
            {WORDS.why}
          </Link>
        ) : form.kind === 'hidden' ? (
          <Button tone="quiet" size="sm" changesLights disabled={waiting ? WORDS.waitForIt : null} onPress={takeOff}>
            {WORDS.takeOff}
          </Button>
        ) : (
          <span className={cx(text.b, styles.linePct)} role="img" aria-label={`Brightness ${percent(look.brightness)}`}>
            {percent(look.brightness)}
          </span>
        )}
        <Suspense fallback={<MoreLoading name={look.name} />}>
          <CardMenu look={look} onTakeOff={takeOff} />
        </Suspense>
      </div>
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
    </Swipeable>
  );
}

/** Over is the words between two cards: the stack's order, said in place. */
function Over({ more }: { more?: number }) {
  return <p className={cx(text.m, styles.over)}>{more ? `on top of ${more} more` : 'on top of'}</p>;
}

/**
 * The dimmers' level, beside the heading: the whole house's, amber when a
 * dimmer is at 0%. It opens nothing yet: the dimmers sheet is P4b's, so
 * until then it is words, not a button that leads to an unbuilt screen.
 */
function DimmersButton() {
  const dimmers = useTopic('dimmers');
  const mark = useMark('dimmer', '');
  const house = dimmers?.house.level ?? 1;
  const anyOff = house === 0 || (dimmers?.zones ?? []).some((z) => z.level === 0);
  return (
    <span className={cx(mark.pulse && styles.pillPulse)} data-pulse={mark.pulse || undefined}>
      <Button tone="pill" size="sm" icon="sun" trail="right" warn={anyOff} onPress={() => navigate(pathTo('dimmers'))}>
        {WORDS.dimmersPill(percent(house))}
      </Button>
    </span>
  );
}

/** UndoButton takes back this screen's newest change; it asks first when someone else changed it since. */
export function UndoButton() {
  const undo = useUndo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ text: string; fix: string } | null>(null);
  if (!undo.text && !undo.restarted) return null;
  const go = (confirm: boolean) => {
    setBusy(true);
    setError(null);
    setAsk(null);
    // Settled: the button is busy until the state shows what the undo did.
    void act('undo', {}, confirm ? { confirm: true } : {}).outcome.then((out) => {
      setBusy(false);
      if (out.kind === 'refused' && out.code === 'needs_confirm') setAsk({ text: out.text, fix: out.fix ?? WORDS.undoAnyway });
      else if (out.kind === 'refused' && out.code !== 'nothing_to_undo') setError(out.fix ? `${out.text} ${out.fix}` : out.text);
      else if (out.kind === 'unconfirmed') setError(WORDS.undoUnconfirmed);
    });
  };
  return (
    <div className={cx(styles.undo)}>
      <Button
        tone="quiet"
        size="sm"
        icon="undo"
        busy={busy}
        error={error}
        changesLights
        disabled={undo.text ? null : WORDS.restartedUndo}
        onPress={() => go(false)}
      >
        {undo.text ? WORDS.undoWhat(undo.text) : WORDS.nothingToUndo}
      </Button>
      {ask && (
        <Suspense fallback={null}>
          <ConfirmDialog
        open={ask !== null}
        title={WORDS.undoAskTitle}
        confirm={ask?.fix ?? WORDS.undoAnyway}
        onConfirm={() => go(true)}
        onCancel={() => setAsk(null)}
      >
        {ask?.text}
          </ConfirmDialog>
        </Suspense>
      )}
    </div>
  );
}

function Favorites({ looks, onHouse }: { looks: readonly LibraryLook[] | null | undefined; onHouse: boolean }) {
  const row = favoritesRow(looks);
  const tryOn = (l: LibraryLook) => pathTo('try', {}, { look: l.id });
  if (!onHouse) {
    // Nothing on: the favorites large, then every look.
    return (
      <section className={cx(styles.dark)} aria-labelledby="tonight-favs">
        <h2 id="tonight-favs" className={cx(text.cap, styles.cap)}>
          {row.title}
        </h2>
        <ul className={cx(styles.tiles)}>
          {row.looks.slice(0, 3).map((l) => (
            <li key={l.id}>
              <Link to={tryOn(l)} className={cx(styles.tile)}>
                <span className={cx(styles.tileThumb)}>
                  <LookThumb of={{ url: l.thumb }} />
                </span>
                <span className={cx(text.b, styles.tileName)}>{l.name}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Link to={pathTo('looks')} className={cx(text.b, styles.seeAll)}>
          <Icon name="looks" size={22} />
          {WORDS.seeAllLooks}
        </Link>
      </section>
    );
  }
  return (
    <section className={cx(styles.favs)} aria-label={row.title}>
      <div className={styles.favRow} role="group" aria-label={row.title}>
        <Link to={pathTo('looks')} className={cx(text.m, styles.fv, styles.fvAll)}>
          <Icon name="plus" size={18} />
          {WORDS.putOnChip}
        </Link>
        {row.looks.map((l) => (
          <Link key={l.id} to={tryOn(l)} className={cx(text.m, styles.fv)} aria-label={WORDS.tryOnLook(l.name)}>
            <LookRibbon of={{ url: l.thumb }} width={32} height={32} />
            {l.name}
          </Link>
        ))}
      </div>
    </section>
  );
}

/** A look being taken off here, kept on screen while its card collapses. */
interface Leaving {
  look: HouseLook;
  index: number;
}

/** withLeaving puts back, where they were, the looks whose cards are still collapsing. */
function withLeaving(looks: readonly HouseLook[], leaving: ReadonlyMap<string, Leaving>): HouseLook[] {
  const out = [...looks];
  for (const [id, l] of leaving) if (!out.some((x) => x.id === id)) out.splice(Math.min(l.index, out.length), 0, l.look);
  return out;
}

/**
 * useTakeOff takes a look off from its card: the card collapses at once,
 * and stays collapsed until the house no longer has it; a refusal (or no
 * answer) brings it back with the words at the card.
 */
function useTakeOff(looks: readonly HouseLook[] | null) {
  const [leaving, setLeaving] = useState<ReadonlyMap<string, Leaving>>(new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const looksRef = useRef(looks);
  looksRef.current = looks;
  const drop = (id: string) =>
    setLeaving((m) => {
      const n = new Map(m);
      n.delete(id);
      return n;
    });
  const takeOff = (id: string) => {
    // Built from the card pressed, and not while something else from here is unanswered.
    if (held()) return;
    const all = looksRef.current ?? [];
    const index = all.findIndex((l) => l.id === id);
    const look = all[index];
    if (!look) return;
    setErrors((m) => {
      const n = new Map(m);
      n.delete(id);
      return n;
    });
    setLeaving((m) => new Map(m).set(id, { look, index }));
    const at = Date.now();
    const sent = act('look.take_off', { look: id });
    track(sent.outcome, `off:${id}`);
    void sent.outcome.then((out) => {
      if (out.kind === 'done') {
        setTimeout(() => drop(id), Math.max(0, collapseMs() - (Date.now() - at)));
        return;
      }
      drop(id);
      const words = out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : out.text) : out.kind === 'unconfirmed' ? WORDS.takeOffUnconfirmed : WORDS.restartedPending;
      setErrors((m) => new Map(m).set(id, words));
    });
  };
  return { leaving, errors, takeOff };
}

export function Tonight() {
  const house = useTopic('house');
  const library = useTopic('looks');
  const link = useLink();
  const site = useSite();
  const now = useNow();
  const stale = link.kind === 'lost';
  const looks = house?.looks ?? null;
  const places = site?.places ?? null;
  const where = (l: HouseLook) => placeLine(l.place, { places });
  const { leaving, errors, takeOff } = useTakeOff(looks);

  let body;
  if (!house) {
    body = <Shape kind="tonight" picture={<></>} />;
  } else if (!looks || looks.length === 0) {
    body = (
      <div className={cx(styles.empty)}>
        <h2 className={cx(text.d2, styles.darkTitle)}>{WORDS.houseDark}</h2>
        <p className={cx(text.b, styles.darkLine)}>{WORDS.nothingOn}</p>
      </div>
    );
  } else {
    const { full, folded } = fold(withLeaving(looks, leaving));
    const acts: Acts = { takeOff, errors };
    const one = (l: HouseLook, line: boolean) => {
      const props = { look: l, of: thumbFor(l, library?.looks), place: where(l), now, stale, acts, leaving: leaving.has(l.id) };
      const k = cardForm(l).kind;
      return line || k === 'unwired' || k === 'hidden' ? <LookLine {...props} /> : <LookCard {...props} />;
    };
    body = (
      <section className={cx(styles.stack)} aria-labelledby="tonight-on">
        <div className={cx(styles.between)}>
          <h2 id="tonight-on" className={cx(text.cap, styles.cap)}>
            {onTheHouse(looks.length)}
          </h2>
          <DimmersButton />
        </div>
        <ol className={cx(styles.cards)} aria-label={WORDS.topFirst}>
          {full.map((l, i) => (
            <li key={l.id} data-look={l.id}>
              {i > 0 && <Over />}
              {one(l, false)}
            </li>
          ))}
          {folded.map((l, i) => (
            <li key={l.id} data-look={l.id}>
              {i === 0 && <Over more={folded.length} />}
              {one(l, true)}
            </li>
          ))}
        </ol>
      </section>
    );
  }

  return (
    <div className={cx(styles.screen)}>
      <header className={cx(styles.head)}>
        <Heading className={text.d1}>{WORDS.tonight}</Heading>
        <UndoButton />
      </header>
      <HouseStage
        shell="phone"
        onPick={(e) => {
          if (e.hold) {
            navigate(pathTo('light', { pixel: String(e.pixel) }));
            return;
          }
          // The ladder's rule loads with the place's screen, which this opens.
          if (!site) return;
          void import('./place.ts').then(({ tapped }) => {
            const t = tapped(site.strips ?? [], e.strip, { strip: null, place: null });
            if (t) navigate(pathTo('place', { place: t.place }, { strip: t.strip }));
          });
        }}
        end={
          <Button tone="quiet" size="sm" icon="places" onPress={() => navigate(pathTo('house-places'))}>
            {WORDS.places}
          </Button>
        }
      />
      {body}
      {house && <Favorites looks={library?.looks} onHouse={(looks?.length ?? 0) > 0} />}
    </div>
  );
}
