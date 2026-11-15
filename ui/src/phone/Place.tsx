// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A place (p-place; slice P5), and one light. Tap a strip on the house and
// that strip is chosen; tap it again and the choice widens, rung by rung,
// to Everything. The ladder under the house shows every rung, the current
// one filled, so widening is also one tap on a word. Then the place, in
// the order people ask about it:
//
//   1. What is showing here: a core sample of the stack at this spot
//      (phone/place.ts), each look with "Take off here", which takes it
//      off this place only, so what is underneath shows (it cuts at once,
//      as the engine does for part of a place; taking a look off entirely
//      fades).
//   2. Quick light: a length of time (10 minutes is chosen at first), then
//      White or Dark. Two taps from the house: the porch, then White.
//   3. Choose a look for here: Looks, with the place in its title.
//
// Press and hold a light for the same screen on that exact light: titled
// with its strip and number, with a Details row (GET /lights/{pixel}).
// What a strip's light is, is also reachable from the list of places: a
// strip's screen has a "Light" field.
//
// It is drawn as a screen with the tab bar, as p-place draws it; the down
// arrow goes back to Tonight and loses nothing. Widening replaces the
// history entry, so Back always returns to where the place was opened.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { keepPressed, type Keeping } from '../app/keepInView.ts';
import { act } from '../api/client.ts';
import { apiURL, pageAPIBase } from '../api/base.ts';
import type { Light, Site, Strip, Why } from '../api/types.gen.ts';
import { Subject, useSubjectOf } from '../kit/subject.ts';
import { useTopic } from '../api/useTopic.ts';
import { HouseStage } from '../app/HouseStage.tsx';
import { Link } from '../app/Link.tsx';
import { closeTo, navigate } from '../app/router.ts';
import { pathTo } from '../app/routes.ts';
import { Heading, useTitle } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LookRibbon } from '../app/Thumb.tsx';
import { Button } from '../kit/Button.tsx';
import { Choice } from '../kit/Choice.tsx';
import { Icon } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { Ladder } from '../kit/Ladder.tsx';
import { TextField } from '../kit/TextField.tsx';
import type { PickEvent } from '../house/house.ts';
import { WORDS } from '../app/tryWords.ts';
import { aboutPlace, hereWords, lightAt, rungIndex, sample, stripOf, tapped } from './place.ts';
import { CHECKING, useClaim } from '../app/claim.ts';
import { placeLine } from '../app/why.ts';
import { thumbFor, useNow } from './Tonight.tsx';
import { FULL, timeLeft } from '../app/tonight.ts';
import { clock } from '../words.ts';
import { endWords, phoneZone } from '../app/wallEnd.ts';
import { UndoButton } from '../app/UndoButton.tsx';
import { useFitStage } from './useFitStage.ts';
import { usePinnedHeight } from './pinned.ts';
import { useHeld } from '../app/pressHold.ts';
import { kindStrips, placeKinds } from '../app/keyKinds.ts';
import { Failed } from '../app/Failed.tsx';
import { useSite } from '../app/useSite.ts';
import { lightTitle as lightName } from '../app/page.ts';
import styles from './Place.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const SAY = {
  ladder: 'How wide',
  nothing: 'Nothing is on here.',
  takeOffHere: 'Take off here',
  takeOffHereOf: (name: string, place: string) => `Take ${name} off ${place}`,
  quickFor: 'Quick light for', // no comma in the middle of the phrase (FX1b, P41); now the times' spoken name
  forWord: 'For', // the times' word on their own line, in place of a caption row (FX1c, M4)
  moreLooks: (n: number) => `${n} more underneath`,
  fewerLooks: 'Fewer looks',
  white: 'White',
  dark: 'Dark',
  quickOn: (color: string, place: string) => `${color} on ${place}`,
  chooseFor: (place: string) => `Choose a look for ${place}`,
  whyDark: 'Why is this dark?',
  whyPart: 'Why is part of this dark?',
  whyUnknown: "Why isn't this showing?",
  light: 'Light',
  lightOf: (n: number) => `1 to ${n.toLocaleString('en-US')}`,
  showLight: 'Show this light',
  noSuchLight: (n: number) => `This strip's lights are numbered 1 to ${n.toLocaleString('en-US')}.`,
  details: 'Details',
  strip: 'Strip',
  place: 'Place',
  zone: 'Zone',
  controller: 'Controller and output',
  position: 'Where it is',
  positions: { measured: 'Measured', estimated: 'Estimated from the drawing', none: 'Not known' } as const,
  // The light's number on its output; with no output named, its number on the controller.
  output: (c: string, o: number, onOutput: number, i: number) => (o > 0 ? `${c}, output ${o}, light ${onOutput.toLocaleString('en-US')}` : `${c}, light ${(i + 1).toLocaleString('en-US')}`),
  unconfirmed: "We couldn't confirm it. The house shows what is on now.",
  noLightTitle: 'There’s no such light',
  noLight: 'This house has no light with that number, or it couldn’t be read just now.',
  dead: 'This light is out.',
  wholePlace: (strip: string) => `This light is on ${strip}. To light it, or to choose a look for it, open ${strip}.`,
  goTo: (strip: string) => `Open ${strip}`,
};

type For = '10 min' | '1 h' | 'until';
const FOR_OPTIONS: { id: For; label: string }[] = [
  { id: '10 min', label: '10 minutes' },
  { id: '1 h', label: '1 hour' },
  { id: 'until', label: 'Until I take it off' },
];

/** The time Quick light was last given, for the rest of the visit: 10 minutes at first. */
let lastFor: For = '10 min';

const words = (out: { kind: string; text?: string; fix?: string }) =>
  out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : (out.text ?? '')) : out.kind === 'unconfirmed' ? SAY.unconfirmed : WORDS.restartedPending;

/** useLight reads one light from the server; null while it loads, or the words when it can't. */
function useLight(pixel: number | null, gen: number | undefined): Light | string | null {
  const [got, setGot] = useState<Light | string | null>(null);
  useEffect(() => {
    setGot(null); // a place, or another light: nothing of the last light stays
    if (pixel === null) return;
    let alive = true;
    fetch(apiURL(pageAPIBase(document), `lights/${pixel}`))
      .then(async (r) => {
        if (!r.ok) throw new Error(await r.text()); // read, or the request stays open
        return (await r.json()) as Light;
      })
      .then(
        (l) => alive && setGot(l),
        () => alive && setGot(SAY.noLight),
      );
    return () => {
      alive = false;
    };
  }, [pixel, gen]);
  return pixel === null ? null : got;
}

/**
 * claimQuery is what the light path is asked about for a place's screen:
 * one light, the place's lights exactly (part of a strip included), or a
 * strip (WP4 review 2, R1). null while a light's details are on their way.
 */
function claimQuery(site: Site, place: string | undefined, pixel: number | null, light: Light | string | null): string | null {
  if (pixel !== null) return light && typeof light === 'object' ? `light=${pixel}` : null;
  if (place === undefined) return null;
  if (site.places?.some((x) => x.id === place)) return `place=${encodeURIComponent(place)}`;
  const s = site.strips?.find((x) => x.place === place || x.id === place);
  return s ? `strip=${encodeURIComponent(s.id)}` : null;
}

/** nameOf is a place's (or a strip's) name. */
function nameOf(site: Site, id: string): string {
  return site.places?.find((p) => p.id === id)?.name ?? site.strips?.find((s) => s.place === id || s.id === id)?.name ?? id;
}

/** PlaceScreen is a place by its id (strip names the strip it was reached from), or one light by its global id. */
/**
 * The least height a place's picture gives up to (FX1c, PT3, PT19, PT31): 72 px, not Tonight's 120, so White and Dark
 * stay on its first screen with Undo and Redo both showing; the ladder and the title name the place.
 */
const PLACE_FLOOR = 72;

export function PlaceScreen({ place: asked, strip: stripHint, pixel = null }: { place?: string; strip?: string | undefined; pixel?: number | null }) {
  const site = useSite();
  const house = useTopic('house');
  // The looks on the house as they were when a press began, until the lift (FX1c, review 2, R2-M2; app/pressHold.ts).
  const heldLooks = useHeld(house?.looks);
  const library = useTopic('looks');
  const stripStates = useTopic('strips');
  const now = useNow();
  const gen = useTopic('server')?.gen;
  const light = useLight(pixel, gen);
  // One light's screen is named after its strip and number once known.
  const lightTitle = (() => {
    if (!site || typeof light !== 'object' || light === null || light.strip < 0) return null;
    const s = site.strips?.[light.strip];
    return s ? lightName(s.name, light.number) : null;
  })();
  useTitle(typeof light === 'string' ? SAY.noLightTitle : lightTitle);

  // What the place gives is the server's claim for the house as it is now (claim.ts), never worked out here.
  // As it was when a press began, until the lift (FX1c, review 2, R2-M2; app/pressHold.ts): a claim's words change the
  // looks' rows and the place's line, so their heights.
  const claim = useHeld(useClaim(site ? claimQuery(site, asked, pixel, light) : null));
  // What must be whole above the tab bar as the sheet opens (FX1c, PT3), marked data-fit-end by PlaceActions: White
  // and Dark with a look on the place, "Choose a look" with none; one light's screen marks neither, and its picture
  // keeps its height. The picture's floor here is lower than Tonight's (PLACE_FLOOR).
  // Where even the floor leaves the newest look's name or its Take off here (or, with nothing on, Choose a look) short
  // of whole above the dock and a failure showing, the picture and its key line are not drawn (FX1c, review 2, R2-M1).
  const { ref: fitRef, height: stageHeight, drop } = useFitStage('[data-fit-end]', PLACE_FLOOR, '[data-quick-dock]', { drop: true, cover: '[data-fail-dock="screen"]' });
  if (!site) return <Shape kind="list" site />;
  // A light's details are on their way: the house stays (it was just pressed), the rest is its shape in gray.
  if (pixel !== null && light === null) {
    return (
      <div className={cx(styles.screen)}>
        <div className={cx(styles.top)}>
          <IconButton icon="down" label={WORDS.close} filled onPress={() => closeTo('')} />
        </div>
        <UndoButton layout="row" />
        {/* The anchor in the same place as the screen's own (below), so the house keeps its place among the children
            and stays mounted as the light's details arrive. */}
        <div data-fit-anchor />
        <HouseStage shell="phone" chosen={[[pixel, pixel]]} />
        <div aria-busy="true">
          <Shape kind="list" />
        </div>
      </div>
    );
  }
  if (typeof light === 'string') {
    return (
      <div className={cx(styles.screen)}>
        <div className={cx(styles.top)}>
          <IconButton icon="down" label={WORDS.close} filled onPress={() => closeTo('')} />
        </div>
        <div className={cx(styles.body)}>
          <Heading className={cx(text.d2, styles.title)}>{SAY.noLightTitle}</Heading>
          <p className={cx(text.b, styles.about)}>{light}</p>
        </div>
      </div>
    );
  }
  const lightInfo = typeof light === 'object' && light !== null ? light : null;
  const lightStrip = lightInfo && lightInfo.strip >= 0 ? (site.strips?.[lightInfo.strip] ?? null) : null;
  // The place the screen is about: the one asked for, or a light's strip.
  const place = asked ?? lightStrip?.place ?? '';
  const strip = lightStrip ?? stripOf(site, place, stripHint);
  const placeDoc = site.places?.find((p) => p.id === place);
  const isStrip = !placeDoc && strip !== null && (strip.place === place || strip.id === place);
  const spans: [number, number][] = lightInfo ? [[lightInfo.pixel, lightInfo.pixel]] : (placeDoc?.spans ?? (strip && isStrip ? [[strip.first, strip.last]] : [])).map(([a, b]) => [a, b]);
  const name = nameOf(site, place);
  const title = lightInfo && lightStrip ? lightName(lightStrip.name, lightInfo.number) : name;
  const zoneName = (id: string) => site.zones?.find((z) => z.id === id)?.name ?? null;
  const zoneOfPlace = placeDoc?.zone ?? (isStrip ? strip?.zone : undefined);
  const isZone = site.zones?.some((z) => z.place === place) ?? false;
  const stripNames = placeDoc ? (placeDoc.strips ?? []).map((i) => site.strips?.[i]?.name ?? '').filter(Boolean) : [];
  const about = lightInfo ? null : aboutPlace({ lights: placeDoc?.lights ?? strip?.lights ?? 0, strips: isStrip ? [] : stripNames, zone: !isZone && zoneOfPlace ? zoneName(zoneOfPlace) : null, name });
  // Which looks are on the place, in what order and how each is underneath: from the looks as they were when a press
  // began, until the lift (R2-M2; heldLooks). What each says of its time stays live (left).
  const rows = sample(spans, heldLooks);
  // The key lists only the kinds of mark this place's own strips draw (FX1c, M4): a light's strip, a strip's own, a
  // place's strips.
  const ownStrips = lightInfo ? (lightInfo.strip >= 0 ? [lightInfo.strip] : []) : placeDoc ? (placeDoc.strips ?? []) : strip ? [site.strips?.indexOf(strip) ?? -1].filter((i) => i >= 0) : [];
  const keyKinds = placeKinds(kindStrips(site.strips ?? [], stripStates?.strips, ownStrips));
  const left = (id: string) => {
    const l = house?.looks?.find((x) => x.id === id);
    return l ? timeLeft(l.until, now, (ms) => (l.ends ? endWords(l.ends, phoneZone(), now) : clock(ms))) : null;
  };
  const rung = strip ? rungIndex(strip, place) : -1;
  // Each look's line is its own claim over exactly these lights; the place's line is the claim over all of
  // them, with the first step that stops its light and a dark strip whose light path explains it.
  const why = claim.kind === 'ok' ? claim.why : null;
  const lookClaim = (id: string) => (why?.looks ?? []).find((l) => l.id === id) ?? null;
  const line = placeLine(claim);

  const go = (to: string) => navigate(to, { replace: true });
  const onPick = (e: PickEvent) => {
    if (e.hold) {
      go(pathTo('light', { pixel: String(e.pixel) }));
      return;
    }
    const t = tapped(site.strips ?? [], e.strip, { strip: strip?.id ?? null, place: lightInfo ? null : place });
    if (t) go(pathTo('place', { place: t.place }, { strip: t.strip }));
  };

  return (
    <div className={cx(styles.screen)} ref={fitRef}>
      <div className={cx(styles.top)}>
        <IconButton icon="down" label={WORDS.close} filled onPress={() => closeTo('')} />
      </div>
      {/* Undo's own row under the top bar, never beside Close (FX1b, P29). */}
      <UndoButton layout="row" />
      {/* The picture gives up height to a floor, so the place's own actions are on its first screen (FX1c, PT3). */}
      {/* Where the picture starts: the fit's anchor, drawn whether the picture is or not (useFitStage, drop). */}
      <div data-fit-anchor />
      {!drop && <HouseStage shell="phone" stageHeight={stageHeight} keyKinds={keyKinds} chosen={spans.length > 0 ? spans : null} onPick={onPick} place={{ press: (id) => go(pathTo('place', { place: id })) }} />}
      {/* The place's actions are its subject's (decision 31's addendum, item 1): another place is another instance of
          them, with its own presses and lines, while the house's picture above stays (P5). */}
      <Subject kind="place" id={place}>
        <PlaceActions {...{ site, strip, rung, lightInfo, title, about, rows, lookClaim, why, line, isStrip, name, go, library, left }} />
      </Subject>
    </div>
  );
}

/** What a place's screen acts with, for the place open here: its quick lights, Take off here, its light field. */
function PlaceActions({ site, strip, rung, lightInfo, title, about, rows, lookClaim, why, line, isStrip, name, go, library, left }: {
  site: Site;
  strip: Strip | null;
  rung: number;
  lightInfo: Light | null;
  title: string;
  about: string | null;
  rows: ReturnType<typeof sample>;
  lookClaim: (id: string) => { shows: string; text: string } | null;
  why: { version?: string } | null;
  line: ReturnType<typeof placeLine>;
  isStrip: boolean;
  name: string;
  go: (to: string) => void;
  library: ReturnType<typeof useTopic<'looks'>>;
  /** When a look on the house ends, in Tonight's words, or null (FX1, D12). */
  left: (id: string) => string | null;
}) {
  const { id: place } = useSubjectOf(['place'], 'PlaceActions');
  const [quickFor, setQuickFor] = useState<For>(lastFor);
  const [quick, setQuick] = useState<{ busy: 'white' | 'dark' | null; error: string | null }>({ busy: null, error: null });
  // A take-off that did not take, said by the place, not by its row: a row whose look another hand took off leaves
  // the screen with the answer still to say (FX1c, review 2, R2-M2).
  const [offError, setOffError] = useState<string | null>(null);
  // The looks past the newest two, open in place (FX1c, M4).
  const [more, setMore] = useState(false);
  // The dock's height, what the screen's dock for a failure stands on (pinned.ts).
  const dockRef = useRef<HTMLDivElement>(null);
  usePinnedHeight(dockRef, '--pinned-h');
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string | null>(null);

  // The control a quick light was pressed on stays in view when the look it put on lengthens the list above it
  // (FX1b, P40), from its press until the screen has settled, and never once the person has taken over: a touch, a
  // key, or a scroll of their own, at any moment from the press on (R2-S1). app/keepInView.ts.
  const keeping = useRef<Keeping | null>(null);
  // The quick lights' own buttons: a touch press does not focus a button, so the one pressed is known by its ref.
  const whiteButton = useRef<HTMLButtonElement>(null);
  const darkButton = useRef<HTMLButtonElement>(null);
  // The row has arrived (the list lengthened): keep the pressed control in view while the screen settles.
  useEffect(() => {
    keeping.current?.arrive();
  }, [rows.length]);
  useEffect(() => () => keeping.current?.end(), []);

  const quickLight = (color: 'white' | 'dark') => {
    if (quick.busy) return;
    const button = color === 'white' ? whiteButton.current : darkButton.current;
    keeping.current?.end();
    keeping.current = button ? keepPressed(button) : null;
    const mine = keeping.current;
    setQuick({ busy: color, error: null });
    const sent = act('quick_light', { place, color, ...(quickFor === 'until' ? {} : { for: quickFor }) });
    void sent.outcome.then((out) => {
      setQuick({ busy: null, error: out.kind === 'done' ? null : words(out) });
      // Refused, or not known to be done: nothing will arrive to keep it for. Done: the row has its time to arrive,
      // and with none (it put on nothing new here) the keeping ends.
      if (out.kind === 'done') mine?.done();
      else mine?.end();
    });
  };

  const openLight = (e: FormEvent) => {
    e.preventDefault();
    if (!strip) return;
    const n = Number(typed.trim());
    const px = lightAt(strip, n);
    if (px === null) {
      setTypedError(SAY.noSuchLight(strip.lights));
      return;
    }
    setTypedError(null);
    navigate(pathTo('light', { pixel: String(px) }));
  };

  // The place's own line: the server's sentence, with the first step that stops its light (why.ts, placeLine). On a
  // place it comes after "Choose a look", the last thing above the dock (FX1c, M4): its words arrive with the claim,
  // so nothing whose place is promised stands under them. It holds two lines' room from the first frame, so its
  // words' arrival does not change its box, and the fit takes it whole as one part (data-fit-unit).
  const lineHere = (
    <div className={cx(styles.lineHeld, styles.pushed)} data-fit-unit data-fit-push>
      {line.kind === 'checking' ? (
          <p className={cx(text.b, styles.about)} data-claim="checking">
            {CHECKING}
          </p>
        ) : (
          line.kind !== 'none' && (
            <p className={cx(text.b, line.warn ? styles.darkLine : styles.about)} data-claim={line.kind} data-version={line.version} data-warn={line.warn || undefined}>
              {line.says}
              {line.why && (
                // The place's own light path, answering for the place asked about (FX1, D18); a strip's or a light's,
                // the strip's. The sentence's own end, not a row of its own, so the place's actions stay on its first
                // screen (FX1c, PT3).
                <>
                  {' '}
                  <Link to={!isStrip && !lightInfo ? pathTo('why-place', { place }) : pathTo('why-strip', { strip: line.why.strip })} className={cx(styles.why)}>
                    <Icon name="alert" size={18} />
                    {line.why.asks === 'unknown' ? SAY.whyUnknown : line.kind === 'part' ? SAY.whyPart : SAY.whyDark}
                  </Link>
                </>
              )}
            </p>
          )
        )}
    </div>
  );

  return (
    <div className={cx(styles.actions)} data-place-actions>
      {strip && rung >= 0 && !lightInfo && (
        <div className={cx(styles.ladder)}>
          <Ladder
            showChosen
            label={SAY.ladder}
            rungs={(strip.ladder ?? []).map((r) => ({ id: r.place, label: r.name }))}
            value={(strip.ladder ?? [])[rung]?.place ?? place}
            onChange={(id) => go(pathTo('place', { place: id }, { strip: strip.id }))}
          />
        </div>
      )}
      <div className={cx(styles.body)} data-fit-parts>
        {/* What the place is, beside its name where the line has room (FX1c, PT3: the actions on the first screen). */}
        <div className={cx(styles.named)}>
          <Heading className={cx(text.d2, styles.title)}>{title}</Heading>
          {about && <p className={cx(text.b, styles.aboutBeside)}>{about}</p>}
        </div>

        {/* How many looks are on the place (data-looks), folded or not. */}
        <ul className={cx(styles.sample)} aria-label={WORDS.showingHere} data-looks={rows.length}>
          {rows.length === 0 && <li className={cx(text.b, styles.about)}>{SAY.nothing}</li>}
          {(rows.length > FULL && !more ? rows.slice(0, FULL) : rows).map((r, i) => {
            // The newest two whole, each with its Take off here (FX1b, P43); with three or more, the rest behind one
            // row that opens in place, each then with its own (FX1c, M4, the council's arrangement).
            return (
            <li key={r.id} className={cx(styles.sampleRow, i > 0 && styles.under)} data-look={r.id} data-fit-end={i === Math.min(rows.length, FULL) - 1 || undefined}>
              <LookRibbon of={thumbFor({ look: r.look }, library?.looks)} width={i === 0 ? 44 : 36} height={i === 0 ? 30 : 24} />
              <span className={cx(styles.sampleWords)}>
                <span className={cx(text.b, styles.sampleName)} data-fit-keep={i === 0 || undefined}>
                  {r.name}
                  {/* When it ends, as Tonight's card says it (FX1, D12): a quick light for ten minutes says so where it was pressed. */}
                  {left(r.id) && <span className={cx(text.m, styles.sampleLeft)} data-left>{` · ${left(r.id)}`}</span>}
                </span>
                {(() => {
                  // With the place's line said under its one look, the row says nothing more (FX1c, PT3, PT6): its
                  // claim stays on the row, unshown. While it checks, the row holds the lines its words will take
                  // (FX1c, M4), so it keeps its height when the claim arrives: none for the one look, whose place's
                  // line says it ("Checking…" is said there), one for each under it.
                  const claimed = lookClaim(r.id);
                  // The one look's row is quiet while the place's line checks too: that line says "Checking…" for it.
                  const words = claimed ? hereWords(i, r.here, claimed, rows.length === 1 && line.kind !== 'none') : rows.length === 1 ? '' : CHECKING;
                  // The one look's row holds its words' line even while the place's line speaks for it (FX1c, M4): the
                  // claim moves words between the two, never the row's height.
                  const held = !words && rows.length === 1;
                  return (
                    <span className={cx(text.m, styles.sampleHere, held && styles.heldLine)} hidden={!words && !held} aria-hidden={held || undefined} data-claim={claimed?.shows ?? 'checking'} data-version={claimed ? why?.version : undefined}>
                      {held ? '\u00a0' : words}
                    </span>
                  );
                })()}
              </span>
              {/* Every look on the place can be taken off it here, underneath ones too (FX1b, P43). */}
              {!lightInfo && (
                // Each look's Take off here is that look's, in this place (both subjects open: the place, then the look).
                <span className={cx(styles.takeOff)} data-fit-keep={i === 0 || undefined}>
                  <Subject kind="look" id={r.id}>
                    <TakeOffHere lookName={r.name} placeName={name} onAnswer={setOffError} />
                  </Subject>
                </span>
              )}
            </li>
            );
          })}
          {rows.length > FULL && (
            // The rest, one row that opens in place (FX1c, M4): a departure, while folded, from Take off here on every
            // row (P43); each is one press away.
            <li className={cx(styles.moreRow)} data-more-looks>
              <Button tone="quiet" size="md" icon={more ? 'up' : 'down'} onPress={() => setMore((m) => !m)}>
                {more ? SAY.fewerLooks : SAY.moreLooks(rows.length - FULL)}
              </Button>
            </li>
          )}
        </ul>
        <Failed className={styles.error}>{offError}</Failed>
        {lightInfo && lineHere}

        {lightInfo && <Details light={lightInfo} site={site} />}

        {isStrip && strip && !lightInfo && (
          <form className={cx(styles.lightField)} onSubmit={openLight}>
            <TextField label={`${SAY.light}, ${SAY.lightOf(strip.lights)}`} value={typed} onChange={setTyped} numeric placeholder={SAY.lightOf(strip.lights)} icon="search" error={typedError} />
            <Button tone="gray" size="sm" submit>
              {SAY.showLight}
            </Button>
          </form>
        )}

        {lightInfo ? (
          // One light: nothing here changes more than it, so the actions are its strip's, one explicit step away
          // (WP4 review 1, M4): what a screen acts on is what its heading names.
          <div className={cx(styles.toStrip)}>
            <p className={cx(text.b, styles.about)}>{SAY.wholePlace(name)}</p>
            <Link to={pathTo('place', { place })} className={cx(text.b, styles.goStrip)}>
              {SAY.goTo(name)}
              <Icon name="right" size={18} />
            </Link>
          </div>
        ) : (
          <>
        <div className={cx(styles.pushed)} data-choose data-fit-end={rows.length === 0 || undefined} data-fit-keep={rows.length === 0 || undefined} data-fit-push={rows.length > 0 || undefined}>
          <Button tone="primary" size="lg" block icon="looks" onPress={() => navigate(pathTo('looks', {}, { for: place }))}>
            {SAY.chooseFor(name)}
          </Button>
        </div>
        {/* A quick light that did not take: said where failures go, the screen's dock, which stands above this dock
            (Failed.module.css); never in the dock, which keeps its height. */}
        <Failed className={styles.error}>{quick.error}</Failed>
        {lineHere}
        {/* The quick light, docked above the tab bar (FX1c, M4, the council's arrangement): pinned to the sheet's foot as
            Tonight's favorites are, on the sheet's ground, so what scrolls above can never move it; the same height in
            every state of one text size. Its times with the word "For" on their line (no caption row), then White and
            Dark. A departure from the design, which has it in the flow under the looks; in the design's picture (one
            short look, no Redo, no key) it sits where the design drew it. */}
        <div ref={dockRef} className={cx(styles.dock)} data-quick-dock>
          <div className={cx(styles.forLine)}>
            <span className={cx(text.b, styles.forWord)} aria-hidden="true">
              {SAY.forWord}
            </span>
            <Choice
              label={SAY.quickFor}
              options={FOR_OPTIONS}
              value={quickFor}
              onChange={(v) => {
                lastFor = v;
                setQuickFor(v);
              }}
            />
          </div>
          <div className={cx(styles.quick)} data-quick>
            <Button tone="gray" size="lg" changesLights busy={quick.busy === 'white'} label={SAY.quickOn(SAY.white, name)} buttonRef={whiteButton} onPress={() => quickLight('white')}>
              <span className={cx(styles.swatch, styles.white)} aria-hidden="true" />
              {SAY.white}
            </Button>
            <Button tone="gray" size="lg" changesLights busy={quick.busy === 'dark'} label={SAY.quickOn(SAY.dark, name)} buttonRef={darkButton} onPress={() => quickLight('dark')}>
              <span className={cx(styles.swatch, styles.black)} aria-hidden="true" />
              {SAY.dark}
            </Button>
          </div>
        </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Take off here: the look open here, taken off the place open around it; what did not take is said by the place (onAnswer). */
function TakeOffHere({ lookName, placeName, onAnswer }: { lookName: string; placeName: string; onAnswer: (error: string | null) => void }) {
  const { id: look } = useSubjectOf(['look'], 'TakeOffHere');
  const { id: place } = useSubjectOf(['place'], 'TakeOffHere');
  const [busy, setBusy] = useState(false);
  const takeOffHere = () => {
    setBusy(true);
    onAnswer(null);
    const sent = act('look.take_off', { look, place });
    void sent.outcome.then((out) => {
      setBusy(false);
      onAnswer(out.kind === 'done' ? null : words(out));
    });
  };
  return (
    <Button tone="quiet" size="sm" changesLights busy={busy} label={SAY.takeOffHereOf(lookName, placeName)} onPress={takeOffHere}>
      {SAY.takeOffHere}
    </Button>
  );
}

function Details({ light, site }: { light: Light; site: Site }) {
  const strip = light.strip >= 0 ? site.strips?.[light.strip] : undefined;
  const ctl = site.controllers?.find((c) => c.id === light.controller);
  const rows: [string, string][] = [
    [SAY.strip, strip ? `${strip.name}, light ${light.number.toLocaleString('en-US')} of ${light.of.toLocaleString('en-US')}` : '—'],
    [SAY.place, light.place ? nameOf(site, light.place) : 'Everything'],
    [SAY.zone, site.zones?.find((z) => z.id === light.zone)?.name ?? '—'],
    [SAY.controller, SAY.output(ctl?.name ?? light.controller, light.output, light.output_light, light.index)],
    [SAY.position, SAY.positions[light.position]],
  ];
  return (
    <section className={cx(styles.details)} aria-labelledby="light-details">
      <h2 id="light-details" className={cx(text.cap, styles.cap)}>
        {SAY.details}
      </h2>
      {light.dead && <p className={cx(text.b, styles.about)}>{SAY.dead}</p>}
      <dl className={cx(styles.dl)}>
        {rows.map(([k, v]) => (
          <div key={k} className={cx(styles.dlRow)}>
            <dt className={cx(text.m, styles.dt)}>{k}</dt>
            <dd className={cx(text.b, styles.dd)}>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
