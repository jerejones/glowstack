// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Why is it dark? (p-why; slice P8): the light path for a look on the
// house or for a strip, from GET /why, on the phone. Its steps are
// app/WhyPath.tsx's, which the studio's panel draws too. The house at the top outlines the
// strips in question. The path is the same six steps every time: the
// look, the dimmers, power, controllers, strips, the house. Light is drawn
// flowing down it as a warm line, once, to the first step that blocks it;
// that step is amber and carries the one button that fixes it, with a line
// saying what else that button affects. Steps below the break are still
// checked, and each says so.
//
// The button sets the dimmers it shows (dimmer.set) or the step explains
// what a person has to do; it is never a power command. Every claim on the
// screen about light is the server's for the house as it is now
// (claim.ts): read again whenever the house changes or a measurement adds
// to what is known, and "Checking…" in between. So after the fix it says
// it is checking until a measurement of the house after the fix arrives,
// then says what that measurement says, without a reload.

import { useEffect, useState } from 'react';
import { useTopic } from '../api/useTopic.ts';
import { HouseStage } from '../app/HouseStage.tsx';
import { Link } from '../app/Link.tsx';
import { closeTo } from '../app/router.ts';
import { Heading, useTitle } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { Button } from '../kit/Button.tsx';
import { WORDS } from '../words.ts';
import { CHECKING, useClaim } from '../app/claim.ts';
import { outlineOf, WhyPath } from '../app/WhyPath.tsx';
import { placeStrips, STRIP_STATE, whyHeading } from '../app/why.ts';
import { pathTo } from '../app/routes.ts';
import { Gone } from './settings/Frame.tsx';
import { LOOK_GONE, whyTitle } from '../app/page.ts';
import { useSite } from '../app/useSite.ts';
import styles from './Why.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const SAY = {
  itsStrips: 'Its strips',
  /** Leads from the opening sentence to the step that stops the light (FX1c, section 2). */
  toBreak: (title: string) => `See where it stops: ${title}`,
  failed: "The light path couldn't be read. It will be read again when the house changes.",
};

export function WhyScreen({ look, strip, place }: { look?: string | undefined; strip?: string | undefined; place?: string | undefined }) {
  const query = look !== undefined ? `look=${encodeURIComponent(look)}` : place !== undefined ? `place=${encodeURIComponent(place)}` : `strip=${encodeURIComponent(strip ?? '')}`;
  const house = useTopic('house');
  // A look the house topic no longer has is gone: nothing to ask.
  const gone = look !== undefined && house !== undefined && !(house.looks ?? []).some((l) => l.id === look);
  const claim = useClaim(gone ? null : query);
  const got = gone ? ({ kind: 'gone' } as const) : claim;
  const site = useSite();
  // Its words are set in the display face, which may still be on its way: until the fonts are in, the path says it is loading.
  const [fonts, setFonts] = useState(false);
  useEffect(() => {
    if (fonts || got.kind !== 'ok') return;
    let alive = true;
    // A frame after the path is drawn its faces have been asked for; then wait for them.
    requestAnimationFrame(() => void document.fonts.ready.then(() => alive && setFonts(true)));
    return () => {
      alive = false;
    };
  }, [fonts, got.kind]);
  useTitle(got.kind === 'ok' ? whyHeading(got.why.name, got.why) : got.kind === 'gone' ? LOOK_GONE : null);
  const close = (
    <div className={cx(styles.top)}>
      <IconButton icon="down" label={WORDS.close} filled onPress={() => closeTo('')} />
    </div>
  );
  // A look no longer on is said by the one screen every look's screen uses for it (FX1, D23).
  if (got.kind === 'gone') return <Gone />;
  if (got.kind === 'failed') {
    return (
      <div className={cx(styles.screen)}>
        {close}
        <div className={cx(styles.body)}>
          <Heading className={cx(text.d2, styles.title)}>{WORDS.whyTitle}</Heading>
          <p className={cx(text.b, styles.sub)}>{SAY.failed}</p>
        </div>
      </div>
    );
  }
  // Only an answer for the house as it is now is shown (claim.ts): between a change and its answer the
  // screen says it is checking, and draws no path.
  const w = got.kind === 'ok' ? got.why : null;
  const outline = outlineOf(w, site?.strips);
  const placeDoc = place !== undefined ? site?.places?.find((p) => p.id === place) : undefined;
  const strips = w && placeDoc ? placeStrips((placeDoc.strips ?? []).flatMap((i) => (site?.strips?.[i] ? [site.strips[i]] : [])), w) : null;
  // The house is drawn from the start, so nothing under it moves when the path arrives.
  return (
    <div className={cx(styles.screen)}>
      {close}
      <HouseStage shell="phone" keyLine={false} chosen={outline.length > 0 ? outline : null} />
      {!w ? (
        <div className={cx(styles.body)} aria-busy="true">
          <p className={cx(text.b, styles.sub)} data-claim="checking">
            {CHECKING}
          </p>
          <Shape kind="list" />
        </div>
      ) : (
        <div className={cx(styles.body)} aria-busy={fonts ? undefined : true}>
          <Heading className={cx(text.d2, styles.title)}>{whyHeading(w.name, w)}</Heading>
          <p className={cx(text.b, styles.sub)} data-claim={w.shows} data-version={w.version}>
            {w.says}
          </p>
          {/* The step that stops the light is where the eye lands (FX1c, section 2): the sentence leads to it by a tap,
              the path keeping its six steps in the design's order above and below it. */}
          {w.first >= 0 && w.steps?.[w.first] && (
            <Button tone="quiet" size="sm" icon="down" className={cx(styles.toBreak)} onPress={() => document.querySelector('[data-break]')?.scrollIntoView({ block: 'center' })}>
              {SAY.toBreak(w.steps[w.first]!.title)}
            </Button>
          )}
          <WhyPath why={w} />
          {/* A place is answered for: its strips counted by state, each named (FX1, D18). */}
          {strips && (
            <section className={cx(styles.strips)} aria-label={SAY.itsStrips} data-place-strips>
              <h2 className={cx(text.h, styles.stripsTitle)}>{strips.line}</h2>
              <ul className={cx(styles.stripList)}>
                {strips.rows.map((r) => (
                  <li key={r.id} className={cx(styles.stripRow)} data-state={r.state}>
                    {r.state === 'lit' ? (
                      <span className={cx(text.b)}>{r.name}</span>
                    ) : (
                      <Link to={pathTo('why-strip', { strip: r.id })} className={cx(text.b, styles.stripLink)}>
                        {r.name}
                      </Link>
                    )}
                    <span className={cx(text.m, styles.stripState)}>{STRIP_STATE[r.state]}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
