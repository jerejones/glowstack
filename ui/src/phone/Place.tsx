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

import { useEffect, useState, type FormEvent } from 'react';
import { act } from '../api/client.ts';
import { apiURL, pageAPIBase } from '../api/base.ts';
import type { Light, Site, Why } from '../api/types.gen.ts';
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
import { WORDS } from './tryWords.ts';
import { aboutPlace, lightAt, lookHere, placeLight, rungIndex, sample, stripOf, tapped, type PlaceLight, type StripMeasure } from './place.ts';
import { thumbFor } from './Tonight.tsx';
import { UndoButton } from './UndoButton.tsx';
import { useSite } from './useSite.ts';
import styles from './Place.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const SAY = {
  ladder: 'How wide',
  nothing: 'Nothing is on here.',
  takeOffHere: 'Take off here',
  takeOffHereOf: (name: string, place: string) => `Take ${name} off ${place}`,
  quickFor: 'Quick light, for',
  white: 'White',
  dark: 'Dark',
  quickOn: (color: string, place: string) => `${color} on ${place}`,
  chooseFor: (place: string) => `Choose a look for ${place}`,
  whyDark: 'Why is this dark?',
  darkHere: (why: string | null) => (why ? `Dark here: ${why}` : 'Dark here.'),
  partDark: (why: string | null) => (why ? `Part of this place is dark: ${why}` : 'Part of this place is dark.'),
  notKnown: 'Whether it is lit is not known yet: nothing has been sent to it since the last change.',
  light: 'Light',
  lightOf: (n: number) => `1 to ${n.toLocaleString('en-US')}`,
  showLight: 'Show this light',
  noSuchLight: (n: number) => `This strip's lights are numbered 1 to ${n.toLocaleString('en-US')}.`,
  lightTitle: (strip: string, n: number) => `${strip} · light ${n.toLocaleString('en-US')}`,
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
  wholePlace: (strip: string) => `White, Dark, Take off here and choosing a look act on a whole place. This light is on ${strip}.`,
  goTo: (strip: string) => `Go to ${strip}`,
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

/** measureStrips names the strips whose measured light a place (or a light's strip) is made of. */
function measureStrips(site: Site, place: string | undefined, light: Light | string | null): string[] {
  if (light && typeof light === 'object') return light.strip >= 0 ? [site.strips?.[light.strip]?.id ?? ''].filter(Boolean) : [];
  if (place === undefined) return [];
  const p = site.places?.find((x) => x.id === place);
  if (p) return [...new Set([...(p.strips ?? []), ...(p.partial ?? [])])].map((i) => site.strips?.[i]?.id ?? '').filter(Boolean);
  const s = site.strips?.find((x) => x.place === place || x.id === place);
  return s ? [s.id] : [];
}

/**
 * usePlaceLight is what WP2's light path measures for a place's strips
 * (GET /why?strip=, a claim with a frame behind it; decision 20), added
 * up (place.ts, placeLight). It is read again when a look, a dimmer or a
 * strip changes, and, while any light is not known yet, once a second for
 * a few seconds. null while it is first read.
 */
function usePlaceLight(ids: readonly string[]): PlaceLight | null {
  const looks = useTopic('house')?.looks ?? [];
  const dimmers = useTopic('dimmers');
  const strips = useTopic('strips');
  const key = JSON.stringify([
    ids,
    looks.map((l) => [l.id, l.brightness, l.place.spans, l.see_through]),
    dimmers && [dimmers.house.level, (dimmers.zones ?? []).map((z) => z.level)],
    (strips?.strips ?? []).map((x) => [x.condition, x.answers]),
  ]);
  const [got, setGot] = useState<{ key: string; light: PlaceLight } | null>(null);
  useEffect(() => {
    if (ids.length === 0) return;
    let alive = true;
    let tries = 0;
    const read = async () => {
      const ms = await Promise.all(
        ids.map(async (id): Promise<StripMeasure | null> => {
          const r = await fetch(apiURL(pageAPIBase(document), `why?strip=${encodeURIComponent(id)}`));
          if (!r.ok) {
            await r.text(); // read, or the request stays open
            return null;
          }
          const w = (await r.json()) as Why & { unknown?: number };
          const block = (w.steps ?? []).find((st) => st.status === 'blocking' && st.step !== 'house');
          // A step that stops its light is a fact (not wired, a dimmer at 0%): with nothing lit, the strip is
          // dark, though no light of it can be measured (an unwired strip's are all unknown).
          const unknown = block && w.lit === 0 ? 0 : (w.unknown ?? 0);
          return { id, lights: w.lights, lit: w.lit, unknown, block: block?.title ?? null };
        }),
      );
      if (!alive) return;
      const known = ms.filter((m): m is StripMeasure => m !== null);
      const light = known.length === ms.length ? placeLight(known) : ({ kind: 'unknown' } as const);
      setGot({ key, light });
      // Not known yet (no frame since the change): read again shortly, a few times.
      if (light.kind === 'unknown' && tries++ < 8) setTimeout(() => alive && void read().catch(() => undefined), 1000);
    };
    void read().catch(() => alive && setGot({ key, light: { kind: 'unknown' } }));
    return () => {
      alive = false;
    };
  }, [key]);
  return got?.light ?? null;
}

/** nameOf is a place's (or a strip's) name. */
function nameOf(site: Site, id: string): string {
  return site.places?.find((p) => p.id === id)?.name ?? site.strips?.find((s) => s.place === id || s.id === id)?.name ?? id;
}

/** PlaceScreen is a place by its id (strip names the strip it was reached from), or one light by its global id. */
export function PlaceScreen({ place: asked, strip: stripHint, pixel = null }: { place?: string; strip?: string | undefined; pixel?: number | null }) {
  const site = useSite();
  const house = useTopic('house');
  const library = useTopic('looks');
  const gen = useTopic('server')?.gen;
  const light = useLight(pixel, gen);
  const [quickFor, setQuickFor] = useState<For>(lastFor);
  const [quick, setQuick] = useState<{ busy: 'white' | 'dark' | null; error: string | null }>({ busy: null, error: null });
  const [offs, setOffs] = useState<{ busy: string | null; errors: Record<string, string> }>({ busy: null, errors: {} });
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string | null>(null);
  // One light's screen is named after its strip and number once known.
  const lightTitle = (() => {
    if (!site || typeof light !== 'object' || light === null || light.strip < 0) return null;
    const s = site.strips?.[light.strip];
    return s ? SAY.lightTitle(s.name, light.number) : null;
  })();
  useTitle(typeof light === 'string' ? SAY.noLightTitle : lightTitle);

  const measured = usePlaceLight(site ? measureStrips(site, asked, pixel === null ? null : light) : []);
  if (!site) return <Shape kind="list" />;
  // A light's details are on their way: the house stays (it was just pressed), the rest is its shape in gray.
  if (pixel !== null && light === null) {
    return (
      <div className={cx(styles.screen)}>
        <div className={cx(styles.top)}>
          <IconButton icon="down" label={WORDS.close} filled onPress={() => closeTo('')} />
          <UndoButton />
        </div>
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
  const title = lightInfo && lightStrip ? SAY.lightTitle(lightStrip.name, lightInfo.number) : name;
  const zoneName = (id: string) => site.zones?.find((z) => z.id === id)?.name ?? null;
  const zoneOfPlace = placeDoc?.zone ?? (isStrip ? strip?.zone : undefined);
  const isZone = site.zones?.some((z) => z.place === place) ?? false;
  const stripNames = placeDoc ? (placeDoc.strips ?? []).map((i) => site.strips?.[i]?.name ?? '').filter(Boolean) : [];
  const about = lightInfo ? null : aboutPlace({ lights: placeDoc?.lights ?? strip?.lights ?? 0, strips: isStrip ? [] : stripNames, zone: !isZone && zoneOfPlace ? zoneName(zoneOfPlace) : null });
  const rows = sample(spans, house?.looks);
  const rung = strip ? rungIndex(strip, place) : -1;
  // Dark, or part dark, as measured: the reason, and the strip whose light path explains it.
  const dark = measured && (measured.kind === 'dark' || measured.kind === 'part') ? measured : null;

  const go = (to: string) => navigate(to, { replace: true });
  const onPick = (e: PickEvent) => {
    if (e.hold) {
      go(pathTo('light', { pixel: String(e.pixel) }));
      return;
    }
    const t = tapped(site.strips ?? [], e.strip, { strip: strip?.id ?? null, place: lightInfo ? null : place });
    if (t) go(pathTo('place', { place: t.place }, { strip: t.strip }));
  };

  const takeOffHere = (look: string) => {
    setOffs((o) => ({ busy: look, errors: { ...o.errors, [look]: '' } }));
    const sent = act('look.take_off', { look, place });
    void sent.outcome.then((out) => {
      setOffs((o) => ({ busy: null, errors: { ...o.errors, [look]: out.kind === 'done' ? '' : words(out) } }));
    });
  };

  const quickLight = (color: 'white' | 'dark') => {
    if (quick.busy) return;
    setQuick({ busy: color, error: null });
    const sent = act('quick_light', { place, color, ...(quickFor === 'until' ? {} : { for: quickFor }) });
    void sent.outcome.then((out) => {
      setQuick({ busy: null, error: out.kind === 'done' ? null : words(out) });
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

  return (
    <div className={cx(styles.screen)}>
      <div className={cx(styles.top)}>
        <IconButton icon="down" label={WORDS.close} filled onPress={() => closeTo('')} />
        <UndoButton />
      </div>
      <HouseStage shell="phone" chosen={spans.length > 0 ? spans : null} onPick={onPick} />
      {strip && rung >= 0 && !lightInfo && (
        <div className={cx(styles.ladder)}>
          <Ladder
            label={SAY.ladder}
            rungs={(strip.ladder ?? []).map((r) => ({ id: r.place, label: r.name }))}
            value={(strip.ladder ?? [])[rung]?.place ?? place}
            onChange={(id) => go(pathTo('place', { place: id }, { strip: strip.id }))}
          />
        </div>
      )}
      <div className={cx(styles.body)}>
        <Heading className={cx(text.d2, styles.title)}>{title}</Heading>
        {about && <p className={cx(text.b, styles.about)}>{about}</p>}

        <ul className={cx(styles.sample)} aria-label={WORDS.showingHere}>
          {rows.length === 0 && <li className={cx(text.b, styles.about)}>{SAY.nothing}</li>}
          {rows.map((r, i) => (
            <li key={r.id} className={cx(styles.sampleRow, i > 0 && styles.under)}>
              <LookRibbon of={thumbFor({ look: r.look }, library?.looks)} width={i === 0 ? 44 : 36} height={i === 0 ? 30 : 24} />
              <span className={cx(styles.sampleWords)}>
                <span className={cx(text.b, styles.sampleName)}>{r.name}</span>
                <span className={cx(text.m, styles.sampleHere)}>{lookHere(r, i === 0, measured?.kind ?? null)}</span>
                {offs.errors[r.id] && (
                  <span className={cx(text.m, styles.error)} role="alert">
                    {offs.errors[r.id]}
                  </span>
                )}
              </span>
              {r.here !== 'hidden' && !lightInfo && (
                <Button tone="quiet" size="sm" changesLights busy={offs.busy === r.id} label={SAY.takeOffHereOf(r.name, name)} onPress={() => takeOffHere(r.id)}>
                  {SAY.takeOffHere}
                </Button>
              )}
            </li>
          ))}
        </ul>
        {dark && (
          <>
            <p className={cx(text.b, styles.darkLine)}>{dark.kind === 'dark' ? SAY.darkHere(dark.why) : SAY.partDark(dark.why)}</p>
            <Link to={pathTo('why-strip', { strip: dark.strip })} className={cx(text.b, styles.why)}>
              <Icon name="alert" size={18} />
              {SAY.whyDark}
            </Link>
          </>
        )}
        {measured?.kind === 'unknown' && <p className={cx(text.b, styles.about)}>{SAY.notKnown}</p>}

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
        <h2 className={cx(text.cap, styles.cap)}>{SAY.quickFor}</h2>
        <Choice
          label={SAY.quickFor}
          options={FOR_OPTIONS}
          value={quickFor}
          onChange={(v) => {
            lastFor = v;
            setQuickFor(v);
          }}
        />
        <div className={cx(styles.quick)}>
          <Button tone="gray" size="lg" changesLights busy={quick.busy === 'white'} label={SAY.quickOn(SAY.white, name)} onPress={() => quickLight('white')}>
            <span className={cx(styles.swatch, styles.white)} aria-hidden="true" />
            {SAY.white}
          </Button>
          <Button tone="gray" size="lg" changesLights busy={quick.busy === 'dark'} label={SAY.quickOn(SAY.dark, name)} onPress={() => quickLight('dark')}>
            <span className={cx(styles.swatch, styles.black)} aria-hidden="true" />
            {SAY.dark}
          </Button>
        </div>
        {quick.error && (
          <p className={cx(text.m, styles.error)} role="alert">
            {quick.error}
          </p>
        )}
        <Button tone="primary" size="lg" block icon="looks" onPress={() => navigate(pathTo('looks', {}, { for: place }))}>
          {SAY.chooseFor(name)}
        </Button>
          </>
        )}
      </div>
    </div>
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
