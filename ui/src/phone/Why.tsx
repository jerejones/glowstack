// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Why is it dark? (p-why; slice P8): the light path for a look on the
// house or for a strip, from GET /why. The house at the top outlines the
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
import { press } from '../api/client.ts';
import { randomID } from '../api/commands.ts';
import { settled } from '../api/settle.ts';
import { store } from '../api/store.ts';
import type { WhyStep } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { HouseStage } from '../app/HouseStage.tsx';
import { Link } from '../app/Link.tsx';
import { closeTo } from '../app/router.ts';
import { Heading, useTitle } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { Button } from '../kit/Button.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { WORDS } from '../words.ts';
import { CHECKING, useClaim } from './claim.ts';
import { flowTo, placeStrips, STRIP_STATE, whyHeading } from './why.ts';
import { pathTo } from '../app/routes.ts';
import { LOOK_GONE, whyTitle } from '../app/page.ts';
import { useSite } from '../app/useSite.ts';
import styles from './Why.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const ICONS: Record<WhyStep['step'], IconName> = {
  look: 'looks',
  dimmers: 'sun',
  power: 'bolt',
  controllers: 'chip',
  strips: 'strip',
  house: 'moon',
};

const SAY = {
  fine: 'Fine',
  notChecked: 'Not checked yet',
  notApplicable: "Doesn't apply",
  goneWhy: 'It ended or was taken off, so there is nothing to explain. Tonight shows what is on now.',
  failed: "The light path couldn't be read. It will be read again when the house changes.",
  unconfirmed: "We couldn't confirm the dimmer went up. The path shows what is set now.",
  steps: 'The light path, from the look to the house',
  itsStrips: 'Its strips',
};

function Step({ step, at, first }: { step: WhyStep; at: number; first: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The last step says what came of the others; only a step the light stops at is amber.
  const blocking = step.status === 'blocking' && step.step !== 'house';
  // The warm line flows down to the first break; below it, the path is dashed.
  const lit = first < 0 || at < first;
  const fix = blocking ? step.fix : null;
  // The press sends exactly the raises shown, as dimmer.set, one undo step:
  // each command carries its whole meaning (the zone and the level shown),
  // so nothing that changes after the press can change what it does
  // (decision 19, item 4).
  const raise = () => {
    const raises = fix?.raises ?? [];
    if (raises.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    const group = randomID();
    const presses = raises.map((r) => press('dimmer.set', { zone: r.zone, level: r.to }, { group }));
    const outs = presses.map((p) => settled(store, p.fire()).outcome);
    void Promise.all(outs).then((all) => {
      setBusy(false);
      const bad = all.find((out) => out.kind !== 'done');
      if (bad?.kind === 'refused') setError(bad.fix ? `${bad.text} ${bad.fix}` : bad.text);
      else if (bad) setError(SAY.unconfirmed);
    });
  };
  return (
    <li className={cx(styles.step, blocking && styles.blocking, lit && styles.lit, at === first && styles.break)} data-step={step.step} data-status={step.status}>
      <span className={cx(styles.node)} aria-hidden="true">
        <Icon name={ICONS[step.step]} size={22} />
      </span>
      <div className={cx(styles.words)}>
        <div className={cx(styles.head)}>
          <h2 className={cx(text.h, styles.stepTitle)}>{step.title}</h2>
          {step.status === 'fine' && (
            <span className={cx(text.m, styles.fine)}>
              <Icon name="check" size={18} />
              {SAY.fine}
            </span>
          )}
          {/* Not measured yet is its own state, with its own mark: never a tick (FX1, D4). */}
          {step.status === 'not_checked' && (
            <span className={cx(text.m, styles.na)} data-mark="not-checked">
              <Icon name="clock" size={18} />
              {SAY.notChecked}
            </span>
          )}
          {step.status === 'not_applicable' && <span className={cx(text.m, styles.na)}>{SAY.notApplicable}</span>}
        </div>
        {step.text && <p className={cx(text.b, styles.text)}>{step.text}</p>}
        {fix &&
          ((fix.raises ?? []).length > 0 ? (
            <div className={cx(styles.fix)}>
              <Button tone="warn" size="md" icon="sun" changesLights busy={busy} error={error} onPress={raise}>
                {fix.text}
              </Button>
              {fix.also && <p className={cx(text.b, styles.also)}>{fix.also}</p>}
            </div>
          ) : (
            <p className={cx(text.b, styles.text)}>{fix.text}</p>
          ))}
      </div>
    </li>
  );
}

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
  useTitle(got.kind === 'ok' ? whyHeading(got.why.name, got.why.shows) : got.kind === 'gone' ? LOOK_GONE : null);
  const close = (
    <div className={cx(styles.top)}>
      <IconButton icon="down" label={WORDS.close} filled onPress={() => closeTo('')} />
    </div>
  );
  if (got.kind === 'gone' || got.kind === 'failed') {
    return (
      <div className={cx(styles.screen)}>
        {close}
        <div className={cx(styles.body)}>
          <Heading className={cx(text.d2, styles.title)}>{got.kind === 'gone' ? LOOK_GONE : WORDS.whyTitle}</Heading>
          <p className={cx(text.b, styles.sub)}>{got.kind === 'gone' ? SAY.goneWhy : SAY.failed}</p>
          {got.kind === 'gone' && (
            <Link to="" className={cx(text.b, styles.back)}>
              {WORDS.goTo('phone')}
            </Link>
          )}
        </div>
      </div>
    );
  }
  // Only an answer for the house as it is now is shown (claim.ts): between a change and its answer the
  // screen says it is checking, and draws no path.
  const w = got.kind === 'ok' ? got.why : null;
  const steps = w?.steps ?? [];
  const outline: [number, number][] = (w?.dark_strips ?? []).flatMap((id) => {
    const s = site?.strips?.find((x) => x.id === id);
    return s ? [[s.first, s.last] as [number, number]] : [];
  });
  const placeDoc = place !== undefined ? site?.places?.find((p) => p.id === place) : undefined;
  const strips = w && placeDoc ? placeStrips((placeDoc.strips ?? []).flatMap((i) => (site?.strips?.[i] ? [site.strips[i]] : [])), w) : null;
  // The light flows down the path only on a measured answer (why.ts).
  const flow = w ? flowTo(w, steps.length) : 0;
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
          <Heading className={cx(text.d2, styles.title)}>{whyHeading(w.name, w.shows)}</Heading>
          <p className={cx(text.b, styles.sub)} data-claim={w.shows} data-version={w.version}>
            {w.says}
          </p>
          <ol className={cx(styles.path)} aria-label={SAY.steps} data-first={w.first} data-shows={w.shows}>
            {steps.map((s, i) => (
              <Step key={s.step} step={s} at={i} first={flow} />
            ))}
          </ol>
          {/* A place is answered for: its strips counted by state, each named (FX1, D18). */}
          {strips && (
            <section className={cx(styles.strips)} aria-label={SAY.itsStrips} data-place-strips>
              <h2 className={cx(text.h, styles.stepTitle)}>{strips.line}</h2>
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
                    <span className={cx(text.m, styles.na)}>{STRIP_STATE[r.state]}</span>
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
