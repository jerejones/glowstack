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
// The button raises a dimmer (dimmer.raise) or the step explains what a
// person has to do; it is never a power command. The path is read again
// whenever the house, the dimmers, the strips or power change, so after
// the fix it turns warm without a reload.

import { useEffect, useState } from 'react';
import { press } from '../api/client.ts';
import { randomID } from '../api/commands.ts';
import { settled } from '../api/settle.ts';
import { store } from '../api/store.ts';
import { track, useHeld } from '../app/inflight.ts';
import { apiURL, pageAPIBase } from '../api/base.ts';
import type { Why, WhyStep } from '../api/types.gen.ts';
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
import { useSite } from './useSite.ts';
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
  title: (name: string) => `Why is ${name} dark?`,
  litSub: "It isn't: the light gets through every step.",
  lookSub: "It's on the house, but the light stops at one step.",
  lookSubMany: (n: number) => `It's on the house, but the light stops at ${n} steps.`,
  stripSub: 'The light stops at one step.',
  stripSubMany: (n: number) => `The light stops at ${n} steps.`,
  fine: 'Fine',
  notApplicable: "Doesn't apply",
  gone: 'That look is no longer on',
  goneWhy: 'It ended or was taken off, so there is nothing to explain. Tonight shows what is on now.',
  failed: "The light path couldn't be read. It will be read again when the house changes.",
  unconfirmed: "We couldn't confirm the dimmer went up. The path shows what is set now.",
  steps: 'The light path, from the look to the house',
};

type Got = { kind: 'loading' } | { kind: 'ok'; why: Why } | { kind: 'gone' } | { kind: 'failed' };

/** useWhy reads the light path, and again whenever what it depends on changes. */
function useWhy(query: string, gone: boolean, wait: boolean): Got {
  // The path is read again when a look, a dimmer or a strip changes, which
  // is what a fix changes, not on every message: the power step is a
  // sample (delivered brightness, published twice a second), and reading it
  // again on every sample would move the steps under the reader.
  const houseTopic = useTopic('house');
  const looks = houseTopic?.looks ?? [];
  const dimmers = useTopic('dimmers');
  const strips = useTopic('strips');
  const key = JSON.stringify([
    looks.map((l) => [l.id, l.brightness, l.place.spans, l.see_through]),
    dimmers && [dimmers.house.level, (dimmers.zones ?? []).map((z) => z.level)],
    (strips?.strips ?? []).map((x) => [x.condition, x.answers]),
  ]);
  const [got, setGot] = useState<Got>({ kind: 'loading' });
  useEffect(() => {
    // A look the house topic no longer has is gone: nothing to ask.
    if (gone) {
      setGot({ kind: 'gone' });
      return;
    }
    // It waits for the first state (a look's, to know whether the look is on), so it is read once on arrival.
    if (wait || !houseTopic || !dimmers || !strips) return;
    let alive = true;
    fetch(apiURL(pageAPIBase(document), `why?${query}`))
      .then(async (r) => {
        // A refusal's body is read too, or the request stays open.
        if (r.status === 404) {
          await r.text();
          return { kind: 'gone' } as const;
        }
        if (!r.ok) throw new Error(String(await r.text()));
        return { kind: 'ok', why: (await r.json()) as Why } as const;
      })
      .then(
        (g) => alive && setGot((was) => (JSON.stringify(was) === JSON.stringify(g) ? was : g)),
        () => alive && setGot((was) => (was.kind === 'ok' ? was : { kind: 'failed' })),
      );
    return () => {
      alive = false;
    };
  }, [query, key, gone, wait]);
  return got;
}

function Step({ step, at, first }: { step: WhyStep; at: number; first: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The last step says what came of the others; only a step the light stops at is amber.
  const blocking = step.status === 'blocking' && step.step !== 'house';
  // The warm line flows down to the first break; below it, the path is dashed.
  const lit = first < 0 || at < first;
  const fix = blocking ? step.fix : null;
  const waiting = useHeld();
  // The press sends exactly the raises shown, as dimmer.set, one undo step:
  // built at the press from this answer, so nothing that changes after can
  // change what it does (WP3 review 2, R3).
  const raise = () => {
    const raises = fix?.raises ?? [];
    if (raises.length === 0 || waiting) return;
    setBusy(true);
    setError(null);
    const group = randomID();
    const presses = raises.map((r) => press('dimmer.set', { zone: r.zone, level: r.to }, { group }));
    const outs = presses.map((p) => settled(store, p.fire()).outcome);
    for (const o of outs) track(o, 'why');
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
          {step.status === 'not_applicable' && <span className={cx(text.m, styles.na)}>{SAY.notApplicable}</span>}
        </div>
        {step.text && <p className={cx(text.b, styles.text)}>{step.text}</p>}
        {fix &&
          ((fix.raises ?? []).length > 0 ? (
            <div className={cx(styles.fix)}>
              <Button tone="warn" size="md" icon="sun" changesLights disabled={!busy && waiting ? WORDS.waitForIt : null} busy={busy} error={error} onPress={raise}>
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

export function WhyScreen({ look, strip }: { look?: string | undefined; strip?: string | undefined }) {
  const query = look !== undefined ? `look=${encodeURIComponent(look)}` : `strip=${encodeURIComponent(strip ?? '')}`;
  const house = useTopic('house');
  const gone = look !== undefined && house !== undefined && !(house.looks ?? []).some((l) => l.id === look);
  const got = useWhy(query, gone, look !== undefined && house === undefined);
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
  useTitle(got.kind === 'ok' ? SAY.title(got.why.name) : got.kind === 'gone' ? SAY.gone : null);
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
          <Heading className={cx(text.d2, styles.title)}>{got.kind === 'gone' ? SAY.gone : WORDS.whyTitle}</Heading>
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
  const w = got.kind === 'ok' ? got.why : null;
  const steps = w?.steps ?? [];
  const blocking = steps.filter((s) => s.status === 'blocking' && s.step !== 'house').length;
  const outline: [number, number][] = (w?.dark_strips ?? []).flatMap((id) => {
    const s = site?.strips?.find((x) => x.id === id);
    return s ? [[s.first, s.last] as [number, number]] : [];
  });
  const sub = !w ? '' : w.first < 0 ? SAY.litSub : w.kind === 'look' ? (blocking > 1 ? SAY.lookSubMany(blocking) : SAY.lookSub) : blocking > 1 ? SAY.stripSubMany(blocking) : SAY.stripSub;
  // The house is drawn from the start, so nothing under it moves when the path arrives.
  return (
    <div className={cx(styles.screen)}>
      {close}
      <HouseStage shell="phone" keyLine={false} chosen={outline.length > 0 ? outline : null} />
      {!w ? (
        <div aria-busy="true">
          <Shape kind="list" />
        </div>
      ) : (
        <div className={cx(styles.body)} aria-busy={fonts ? undefined : true}>
          <Heading className={cx(text.d2, styles.title)}>{SAY.title(w.name)}</Heading>
          <p className={cx(text.b, styles.sub)}>{sub}</p>
          <ol className={cx(styles.path)} aria-label={SAY.steps} data-first={w.first}>
            {steps.map((s, i) => (
              <Step key={s.step} step={s} at={i} first={w.first} />
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
